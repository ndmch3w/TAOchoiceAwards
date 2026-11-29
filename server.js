'use strict';
/*
 * TAOChoice Awards — máy chủ bình chọn.
 * Không cần cài thêm thư viện: chỉ dùng Node.js (>= 22.13) có sẵn SQLite.
 * Chạy:  node server.js   →  http://localhost:3000
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const SEED_FILE = path.join(ROOT, 'seed', 'nominees.json');
const ADMIN_PASSWORD_FILE = path.join(DATA_DIR, 'admin-password.txt');

const SESSION_COOKIE = 'tc_session';
const SESSION_DAYS = 30;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// Sau khi bình chọn một hạng mục, phải chờ bấy nhiêu giờ mới được bầu thêm 1 phiếu ở hạng mục đó.
const VOTE_COOLDOWN_HOURS = Number(process.env.VOTE_COOLDOWN_HOURS) > 0 ? Number(process.env.VOTE_COOLDOWN_HOURS) : 4;
const VOTE_COOLDOWN_MS = VOTE_COOLDOWN_HOURS * 3600 * 1000;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ------------------------------------------------------------------ DB */

const db = new DatabaseSync(path.join(DATA_DIR, 'taochoice.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS nominees (
    id INTEGER PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image TEXT,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const now = () => new Date().toISOString();

// Mỗi dòng là 1 phiếu: một tài khoản có thể có nhiều phiếu trong cùng hạng mục (cách nhau tối thiểu VOTE_COOLDOWN_HOURS).
const VOTES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS votes (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    nominee_id INTEGER NOT NULL REFERENCES nominees(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS votes_nominee ON votes(nominee_id);
  CREATE INDEX IF NOT EXISTS votes_user_category ON votes(user_id, category_id, created_at);
`;
{
  // Bản đầu tiên lưu "mỗi tài khoản 1 lựa chọn mỗi hạng mục"; chuyển các lựa chọn đó thành phiếu.
  const columns = db.prepare('PRAGMA table_info(votes)').all().map((c) => c.name);
  if (columns.length > 0 && !columns.includes('id')) {
    transaction(() => {
      db.exec('DROP INDEX IF EXISTS votes_nominee; ALTER TABLE votes RENAME TO votes_v1;');
      db.exec(VOTES_SCHEMA);
      db.exec(`
        INSERT INTO votes(user_id, category_id, nominee_id, created_at)
          SELECT user_id, category_id, nominee_id, updated_at FROM votes_v1;
        DROP TABLE votes_v1;`);
    });
    console.log('✓ Đã chuyển dữ liệu phiếu bầu sang định dạng mới (nhiều phiếu mỗi hạng mục).');
  } else {
    db.exec(VOTES_SCHEMA);
  }
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}
const isVotingOpen = () => getSetting('voting_open', '1') === '1';

/* ------------------------------------------------------------ passwords */

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}
// Dùng để tốn thời gian như nhau khi tài khoản không tồn tại (tránh dò tên tài khoản).
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

function generatePassword(length = 8) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'; // bỏ các ký tự dễ nhầm: i l o 0 1
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

/* ------------------------------------------------------------- bootstrap */

function seedIfEmpty() {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM categories').get();
  if (n > 0) return;
  if (!fs.existsSync(SEED_FILE)) {
    console.warn('! Không tìm thấy seed/nominees.json — cơ sở dữ liệu chưa có hạng mục nào.');
    return;
  }
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  transaction(() => {
    const insCat = db.prepare('INSERT INTO categories(slug, name, description, position) VALUES(?, ?, ?, ?)');
    const insNom = db.prepare('INSERT INTO nominees(category_id, name, description, position) VALUES(?, ?, ?, ?)');
    seed.categories.forEach((cat, ci) => {
      const catId = Number(insCat.run(cat.slug, cat.name, cat.description || '', ci + 1).lastInsertRowid);
      cat.nominees.forEach((nom, ni) => insNom.run(catId, nom.name, nom.description || '', ni + 1));
    });
  });
  const total = seed.categories.reduce((sum, c) => sum + c.nominees.length, 0);
  console.log(`✓ Đã nạp ${seed.categories.length} hạng mục, ${total} đề cử từ seed/nominees.json`);
}

function ensureAdmin() {
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get();
  if (n > 0) return;
  const password = process.env.ADMIN_PASSWORD || generatePassword(12);
  db.prepare("INSERT INTO users(username, display_name, password_hash, role, created_at) VALUES('admin', 'Quản trị viên', ?, 'admin', ?)")
    .run(hashPassword(password), now());
  if (!process.env.ADMIN_PASSWORD) {
    fs.writeFileSync(
      ADMIN_PASSWORD_FILE,
      `Tài khoản quản trị TAOChoice Awards\r\nTên đăng nhập: admin\r\nMật khẩu: ${password}\r\n\r\nHãy đăng nhập tại /admin và đổi mật khẩu (tệp này sẽ tự xoá sau khi đổi).\r\n`,
      'utf8',
    );
    console.log('');
    console.log('  ┌─ TÀI KHOẢN QUẢN TRỊ (tạo lần đầu) ──────────────');
    console.log('  │  Tên đăng nhập: admin');
    console.log(`  │  Mật khẩu:      ${password}`);
    console.log('  │  (cũng được lưu ở data/admin-password.txt)');
    console.log('  └─────────────────────────────────────────────────');
  }
}

seedIfEmpty();
ensureAdmin();
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

/* ---------------------------------------------------------------- HTTP */

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; " +
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

function sendJson(res, status, body, extraHeaders) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '');
    if (!type.toLowerCase().startsWith('application/json')) {
      req.resume();
      return reject(new HttpError(415, 'Yêu cầu phải ở định dạng JSON.'));
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Dữ liệu gửi lên quá lớn.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const body = text ? JSON.parse(text) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
        resolve(body);
      } catch {
        reject(new HttpError(400, 'Dữ liệu JSON không hợp lệ.'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'Không đọc được yêu cầu.')));
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const forwarded = req.headers['true-client-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0];
    if (forwarded && String(forwarded).trim()) return String(forwarded).trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isSecure(req) {
  return process.env.COOKIE_SECURE === '1' || req.headers['x-forwarded-proto'] === 'https';
}

/* ------------------------------------------------------------- sessions */

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function sessionCookie(req, token, maxAgeSeconds) {
  const parts = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (isSecure(req)) parts.push('Secure');
  return parts.join('; ');
}

function createSession(req, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_DAYS * 86400 * 1000;
  db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES(?, ?, ?)').run(sha256(token), userId, expires);
  return sessionCookie(req, token, SESSION_DAYS * 86400);
}

function currentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.role, s.token_hash
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now());
  if (!row) return null;
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role, tokenHash: row.token_hash };
}

const publicUser = (user) =>
  user ? { id: user.id, username: user.username, displayName: user.displayName, role: user.role } : null;

/* -------------------------------------------------------- login limiter */

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const loginFailures = new Map();

function failureCount(key) {
  const entry = loginFailures.get(key);
  if (!entry || Date.now() - entry.start > LOGIN_WINDOW_MS) return 0;
  return entry.count;
}
function recordFailure(key) {
  const entry = loginFailures.get(key);
  if (!entry || Date.now() - entry.start > LOGIN_WINDOW_MS) loginFailures.set(key, { start: Date.now(), count: 1 });
  else entry.count += 1;
}
setInterval(() => {
  for (const [key, entry] of loginFailures) if (Date.now() - entry.start > LOGIN_WINDOW_MS) loginFailures.delete(key);
}, 60 * 1000).unref();

/* ----------------------------------------------------------- validation */

function cleanText(value, max, label, { required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw new HttpError(400, `${label} không hợp lệ.`);
  const text = value.replace(/\r\n/g, '\n').trim();
  if (required && !text) throw new HttpError(400, `${label} không được để trống.`);
  if (text.length > max) throw new HttpError(400, `${label} tối đa ${max} ký tự.`);
  return text;
}

function cleanUsername(value) {
  const username = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9._-]{1,31}$/.test(username)) {
    throw new HttpError(400, 'Tên đăng nhập gồm 2–32 ký tự: chữ không dấu, số, dấu chấm, gạch ngang, gạch dưới.');
  }
  return username;
}

function cleanPassword(value, label = 'Mật khẩu') {
  if (typeof value !== 'string' || value.length < 6 || value.length > 128) {
    throw new HttpError(400, `${label} phải từ 6 đến 128 ký tự.`);
  }
  return value;
}

function toId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Mã không hợp lệ.');
  return id;
}

/* --------------------------------------------------------------- images */

function detectImageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 6 && ['GIF87a', 'GIF89a'].includes(buf.subarray(0, 6).toString('latin1'))) return 'gif';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

function saveImage(dataUrl) {
  if (typeof dataUrl !== 'string') throw new HttpError(400, 'Thiếu dữ liệu ảnh.');
  const match = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) throw new HttpError(400, 'Ảnh không hợp lệ.');
  const buf = Buffer.from(match[1], 'base64');
  if (buf.length === 0) throw new HttpError(400, 'Ảnh không hợp lệ.');
  if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'Ảnh quá lớn (tối đa 5 MB).');
  const ext = detectImageType(buf);
  if (!ext) throw new HttpError(400, 'Chỉ nhận ảnh JPG, PNG, WEBP hoặc GIF.');
  const filename = `${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buf);
  return filename;
}

function removeImage(filename) {
  if (!filename || !/^[0-9a-f]{24}\.(jpg|png|gif|webp)$/.test(filename)) return;
  fs.rm(path.join(UPLOAD_DIR, filename), { force: true }, () => {});
}

const imageUrl = (filename) => (filename ? `/uploads/${filename}` : null);

/* ----------------------------------------------------------------- data */

function loadCategories() {
  const cats = db.prepare('SELECT id, slug, name, description FROM categories ORDER BY position, id').all();
  const noms = db.prepare('SELECT id, category_id, name, description, image FROM nominees ORDER BY position, id').all();
  const byCat = new Map(cats.map((c) => [c.id, { id: c.id, slug: c.slug, name: c.name, description: c.description, nominees: [] }]));
  for (const n of noms) {
    const cat = byCat.get(n.category_id);
    if (cat) cat.nominees.push({ id: n.id, name: n.name, description: n.description, image: imageUrl(n.image) });
  }
  return [...byCat.values()];
}

function getNominee(id) {
  const nominee = db.prepare('SELECT id, category_id, name, description, image FROM nominees WHERE id = ?').get(id);
  if (!nominee) throw new HttpError(404, 'Không tìm thấy đề cử.');
  return nominee;
}

/** Phiếu của một tài khoản, gom theo hạng mục: tổng phiếu, phiếu cho từng đề cử, lần bầu gần nhất và lúc được bầu tiếp. */
function voteStatus(userId) {
  const rows = db.prepare(`
    SELECT category_id, nominee_id, COUNT(*) AS n, MAX(created_at) AS last
    FROM votes WHERE user_id = ? GROUP BY category_id, nominee_id`).all(userId);
  const out = {};
  for (const row of rows) {
    const status = out[row.category_id] || (out[row.category_id] = { total: 0, byNominee: {}, lastNomineeId: null, lastVoteAt: null, nextVoteAt: null });
    status.total += row.n;
    status.byNominee[row.nominee_id] = row.n;
    if (!status.lastVoteAt || row.last > status.lastVoteAt) {
      status.lastVoteAt = row.last;
      status.lastNomineeId = row.nominee_id;
    }
  }
  for (const status of Object.values(out)) {
    status.nextVoteAt = new Date(Date.parse(status.lastVoteAt) + VOTE_COOLDOWN_MS).toISOString();
  }
  return out;
}

function formatWait(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes} phút`;
  return minutes % 60 === 0 ? `${hours} giờ` : `${hours} giờ ${minutes % 60} phút`;
}

function getUserRow(id) {
  const user = db.prepare('SELECT id, username, display_name, role FROM users WHERE id = ?').get(id);
  if (!user) throw new HttpError(404, 'Không tìm thấy tài khoản.');
  return user;
}

function createUser({ username, displayName, password, role }) {
  const exists = db.prepare('SELECT 1 FROM users WHERE username = ?').get(username);
  if (exists) throw new HttpError(409, `Tên đăng nhập "${username}" đã tồn tại.`);
  const info = db.prepare('INSERT INTO users(username, display_name, password_hash, role, created_at) VALUES(?, ?, ?, ?, ?)')
    .run(username, displayName, hashPassword(password), role, now());
  return Number(info.lastInsertRowid);
}

/* --------------------------------------------------------------- routes */

const routes = [];
function route(method, pattern, options, handler) {
  const keys = [];
  const regex = new RegExp('^' + pattern.replace(/:([a-z]+)/gi, (_, key) => { keys.push(key); return '(\\d+)'; }) + '$');
  routes.push({ method, regex, keys, handler, auth: options.auth || null, limit: options.limit || 64 * 1024 });
}

// --- công khai / người dùng

route('GET', '/api/state', {}, ({ user }) => ({
  user: publicUser(user),
  votingOpen: isVotingOpen(),
  cooldownHours: VOTE_COOLDOWN_HOURS,
  serverTime: now(),
  categories: loadCategories(),
  myVotes: user ? voteStatus(user.id) : {},
}));

route('POST', '/api/login', {}, ({ req, body }) => {
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) throw new HttpError(400, 'Nhập tên đăng nhập và mật khẩu.');
  const ip = clientIp(req);
  const pairKey = `${ip}|${username}`;
  if (failureCount(pairKey) >= 8 || failureCount(ip) >= 60) {
    throw new HttpError(429, 'Bạn thử sai quá nhiều lần. Vui lòng đợi khoảng 10 phút rồi thử lại.');
  }
  const row = db.prepare('SELECT id, username, display_name, role, password_hash FROM users WHERE username = ?').get(username);
  const ok = verifyPassword(password.slice(0, 128), row ? row.password_hash : DUMMY_HASH) && Boolean(row);
  if (!ok) {
    recordFailure(pairKey);
    recordFailure(ip);
    throw new HttpError(401, 'Sai tên đăng nhập hoặc mật khẩu.');
  }
  loginFailures.delete(pairKey);
  return {
    headers: { 'Set-Cookie': createSession(req, row.id) },
    body: { user: { id: row.id, username: row.username, displayName: row.display_name, role: row.role } },
  };
});

route('POST', '/api/logout', {}, ({ req, user }) => {
  if (user) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(user.tokenHash);
  return { headers: { 'Set-Cookie': sessionCookie(req, '', 0) }, body: { ok: true } };
});

route('POST', '/api/password', { auth: 'user' }, ({ user, body }) => {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
  if (typeof body.current !== 'string' || !verifyPassword(body.current.slice(0, 128), row.password_hash)) {
    throw new HttpError(400, 'Mật khẩu hiện tại không đúng.');
  }
  const next = cleanPassword(body.next, 'Mật khẩu mới');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, user.tokenHash);
  if (user.username === 'admin') fs.rm(ADMIN_PASSWORD_FILE, { force: true }, () => {});
  return { ok: true };
});

route('POST', '/api/vote', { auth: 'user' }, ({ user, body }) => {
  if (user.role !== 'user') throw new HttpError(403, 'Tài khoản quản trị không tham gia bình chọn.');
  if (!isVotingOpen()) throw new HttpError(403, 'Cổng bình chọn đã đóng.');
  const categoryId = toId(body.categoryId);
  const nominee = getNominee(toId(body.nomineeId));
  if (nominee.category_id !== categoryId) throw new HttpError(400, 'Đề cử không thuộc hạng mục này.');
  // Kiểm tra thời gian chờ và ghi phiếu chạy liền nhau (đồng bộ) nên không thể bầu lọt 2 phiếu cùng lúc.
  const { last } = db.prepare('SELECT MAX(created_at) AS last FROM votes WHERE user_id = ? AND category_id = ?').get(user.id, categoryId);
  if (last) {
    const wait = Date.parse(last) + VOTE_COOLDOWN_MS - Date.now();
    if (wait > 0) throw new HttpError(429, `Bạn vừa bình chọn hạng mục này. Có thể bình chọn tiếp sau ${formatWait(wait)}.`);
  }
  db.prepare('INSERT INTO votes(user_id, category_id, nominee_id, created_at) VALUES(?, ?, ?, ?)')
    .run(user.id, categoryId, nominee.id, now());
  return { categoryId, nomineeId: nominee.id, status: voteStatus(user.id)[categoryId], serverTime: now() };
});

// --- quản trị

route('GET', '/api/admin/results', { auth: 'admin' }, () => {
  const counts = new Map(
    db.prepare('SELECT nominee_id, COUNT(*) AS votes FROM votes GROUP BY nominee_id').all().map((r) => [r.nominee_id, r.votes]),
  );
  const categories = loadCategories().map((cat) => {
    const nominees = cat.nominees.map((n) => ({ id: n.id, name: n.name, image: n.image, votes: counts.get(n.id) || 0 }));
    return { id: cat.id, slug: cat.slug, name: cat.name, totalVotes: nominees.reduce((s, n) => s + n.votes, 0), nominees };
  });
  const voters = db.prepare(`
    SELECT u.id, u.username, u.display_name AS displayName,
           COUNT(v.id) AS votes, COUNT(DISTINCT v.category_id) AS voted, MAX(v.created_at) AS lastVote
    FROM users u LEFT JOIN votes v ON v.user_id = u.id
    WHERE u.role = 'user' GROUP BY u.id ORDER BY u.username`).all();
  return {
    votingOpen: isVotingOpen(),
    cooldownHours: VOTE_COOLDOWN_HOURS,
    categories,
    voters,
    totals: {
      accounts: voters.length,
      participated: voters.filter((v) => v.votes > 0).length,
      votes: categories.reduce((s, c) => s + c.totalVotes, 0),
    },
    generatedAt: now(),
  };
});

route('GET', '/api/admin/users', { auth: 'admin' }, () => ({
  users: db.prepare(`
    SELECT u.id, u.username, u.display_name AS displayName, u.role, u.created_at AS createdAt, COUNT(v.id) AS votes
    FROM users u LEFT JOIN votes v ON v.user_id = u.id
    GROUP BY u.id ORDER BY u.role = 'admin' DESC, u.username`).all(),
}));

route('POST', '/api/admin/users', { auth: 'admin' }, ({ body }) => {
  const username = cleanUsername(body.username);
  const displayName = cleanText(body.displayName, 80, 'Tên hiển thị');
  const role = body.role === 'admin' ? 'admin' : 'user';
  const password = body.password ? cleanPassword(body.password) : generatePassword(role === 'admin' ? 12 : 8);
  createUser({ username, displayName, password, role });
  return { created: [{ username, displayName, password, role }] };
});

route('POST', '/api/admin/users/bulk', { auth: 'admin', limit: 256 * 1024 }, ({ body }) => {
  if (!Array.isArray(body.users) || body.users.length === 0) throw new HttpError(400, 'Danh sách tài khoản trống.');
  if (body.users.length > 300) throw new HttpError(400, 'Mỗi lần tạo tối đa 300 tài khoản.');
  const created = [];
  const skipped = [];
  for (const item of body.users) {
    const raw = item && typeof item.username === 'string' ? item.username.trim() : '';
    try {
      const username = cleanUsername(raw);
      const displayName = cleanText(item.displayName, 80, 'Tên hiển thị');
      const password = generatePassword(8);
      createUser({ username, displayName, password, role: 'user' });
      created.push({ username, displayName, password, role: 'user' });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      skipped.push({ username: raw.slice(0, 64), reason: err.message });
    }
  }
  return { created, skipped };
});

route('POST', '/api/admin/users/:id/password', { auth: 'admin' }, ({ params, body }) => {
  const target = getUserRow(params.id);
  const password = body.password ? cleanPassword(body.password) : generatePassword(target.role === 'admin' ? 12 : 8);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), target.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
  return { created: [{ username: target.username, displayName: target.display_name, password, role: target.role }] };
});

route('DELETE', '/api/admin/users/:id', { auth: 'admin' }, ({ user, params }) => {
  const target = getUserRow(params.id);
  if (target.id === user.id) throw new HttpError(400, 'Không thể xoá chính tài khoản đang đăng nhập.');
  db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  return { ok: true };
});

route('PUT', '/api/admin/categories/:id', { auth: 'admin' }, ({ params, body }) => {
  const name = cleanText(body.name, 120, 'Tên hạng mục', { required: true });
  const description = cleanText(body.description, 2000, 'Mô tả');
  const info = db.prepare('UPDATE categories SET name = ?, description = ? WHERE id = ?').run(name, description, params.id);
  if (info.changes === 0) throw new HttpError(404, 'Không tìm thấy hạng mục.');
  return { ok: true };
});

route('POST', '/api/admin/nominees', { auth: 'admin' }, ({ body }) => {
  const categoryId = toId(body.categoryId);
  if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) throw new HttpError(404, 'Không tìm thấy hạng mục.');
  const name = cleanText(body.name, 200, 'Tên đề cử', { required: true });
  const description = cleanText(body.description, 2000, 'Mô tả');
  const { pos } = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS pos FROM nominees WHERE category_id = ?').get(categoryId);
  const info = db.prepare('INSERT INTO nominees(category_id, name, description, position) VALUES(?, ?, ?, ?)')
    .run(categoryId, name, description, pos);
  return { id: Number(info.lastInsertRowid) };
});

route('PUT', '/api/admin/nominees/:id', { auth: 'admin' }, ({ params, body }) => {
  getNominee(params.id);
  const name = cleanText(body.name, 200, 'Tên đề cử', { required: true });
  const description = cleanText(body.description, 2000, 'Mô tả');
  db.prepare('UPDATE nominees SET name = ?, description = ? WHERE id = ?').run(name, description, params.id);
  return { ok: true };
});

route('POST', '/api/admin/nominees/:id/image', { auth: 'admin', limit: 8 * 1024 * 1024 }, ({ params, body }) => {
  const nominee = getNominee(params.id);
  const filename = saveImage(body.dataUrl);
  db.prepare('UPDATE nominees SET image = ? WHERE id = ?').run(filename, nominee.id);
  removeImage(nominee.image);
  return { image: imageUrl(filename) };
});

route('DELETE', '/api/admin/nominees/:id/image', { auth: 'admin' }, ({ params }) => {
  const nominee = getNominee(params.id);
  db.prepare('UPDATE nominees SET image = NULL WHERE id = ?').run(nominee.id);
  removeImage(nominee.image);
  return { image: null };
});

route('DELETE', '/api/admin/nominees/:id', { auth: 'admin' }, ({ params }) => {
  const nominee = getNominee(params.id);
  db.prepare('DELETE FROM nominees WHERE id = ?').run(nominee.id);
  removeImage(nominee.image);
  return { ok: true };
});

route('PUT', '/api/admin/settings', { auth: 'admin' }, ({ body }) => {
  if (typeof body.votingOpen !== 'boolean') throw new HttpError(400, 'Giá trị không hợp lệ.');
  setSetting('voting_open', body.votingOpen ? '1' : '0');
  return { votingOpen: isVotingOpen() };
});

route('POST', '/api/admin/votes/reset', { auth: 'admin' }, ({ body }) => {
  if (body.confirm !== 'XOA') throw new HttpError(400, 'Thiếu xác nhận.');
  const info = db.prepare('DELETE FROM votes').run();
  return { deleted: Number(info.changes) };
});

async function handleApi(req, res, pathname) {
  const candidates = routes.map((r) => ({ r, m: r.regex.exec(pathname) })).filter((x) => x.m);
  if (candidates.length === 0) throw new HttpError(404, 'Không tìm thấy.');
  const match = candidates.find((x) => x.r.method === req.method);
  if (!match) throw new HttpError(405, 'Phương thức không được hỗ trợ.');
  const { r, m } = match;

  // Chặn yêu cầu ghi dữ liệu đến từ trang web khác (CSRF).
  if (req.method !== 'GET') {
    const site = req.headers['sec-fetch-site'];
    if (site && !['same-origin', 'same-site', 'none'].includes(site)) throw new HttpError(403, 'Yêu cầu bị từ chối.');
  }

  const user = currentUser(req);
  if (r.auth && !user) throw new HttpError(401, 'Bạn cần đăng nhập.');
  if (r.auth === 'admin' && user.role !== 'admin') throw new HttpError(403, 'Chỉ quản trị viên mới dùng được chức năng này.');

  const params = {};
  r.keys.forEach((key, i) => { params[key] = toId(m[i + 1]); });
  const body = req.method === 'GET' ? {} : await readJson(req, r.limit);

  const result = r.handler({ req, user, params, body });
  if (result && result.headers && result.body) sendJson(res, 200, result.body, result.headers);
  else sendJson(res, 200, result);
}

/* --------------------------------------------------------------- static */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function serveFile(req, res, baseDir, relativePath, cacheControl) {
  const filePath = path.resolve(baseDir, '.' + path.sep + relativePath);
  if (filePath !== baseDir && !filePath.startsWith(baseDir + path.sep)) return false;
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const type = MIME[path.extname(filePath).toLowerCase()];
  if (!type) return false;
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': cacheControl, ETag: etag };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else fs.createReadStream(filePath).pipe(res);
  return true;
}

function handleStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Phương thức không được hỗ trợ.');
  if (pathname.includes('\0')) throw new HttpError(400, 'Đường dẫn không hợp lệ.');
  if (pathname.startsWith('/uploads/')) {
    const name = pathname.slice('/uploads/'.length);
    if (/^[0-9a-f]{24}\.(jpg|png|gif|webp)$/.test(name) && serveFile(req, res, UPLOAD_DIR, name, 'public, max-age=31536000, immutable')) return;
    throw new HttpError(404, 'Không tìm thấy.');
  }
  let relative = pathname;
  if (relative === '/') relative = '/index.html';
  else if (relative === '/admin' || relative === '/admin/') relative = '/admin.html';
  if (serveFile(req, res, PUBLIC_DIR, relative.slice(1), 'no-cache')) return;
  throw new HttpError(404, 'Không tìm thấy.');
}

/* --------------------------------------------------------------- server */

const server = http.createServer(async (req, res) => {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.startsWith('/api/')) await handleApi(req, res, pathname);
    else handleStatic(req, res, pathname);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : err instanceof URIError ? 400 : 500;
    if (status === 500) console.error(`[${now()}] ${req.method} ${req.url}\n`, err);
    if (res.headersSent) return res.end();
    const message = status === 500 ? 'Máy chủ gặp lỗi. Vui lòng thử lại.' : err.message || 'Yêu cầu không hợp lệ.';
    if (pathname.startsWith('/api/')) sendJson(res, status, { error: message });
    else {
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(message);
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log(`  TAOChoice Awards đang chạy:  http://localhost:${PORT}`);
  console.log(`  Trang quản trị:              http://localhost:${PORT}/admin`);
  console.log('  (Nhấn Ctrl+C để dừng)');
  console.log('');
});

process.on('SIGINT', () => {
  server.close();
  db.close();
  process.exit(0);
});
