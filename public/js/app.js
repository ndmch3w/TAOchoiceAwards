'use strict';
/* Trang bình chọn TAOChoice Awards. */

const state = { user: null, votingOpen: true, cooldownHours: 4, roundRules: { up: 4, down: 1 }, categories: [], myVotes: {} };
let clockOffset = 0;      // giờ máy chủ trừ giờ máy người dùng, để đếm ngược không lệch
let pendingVote = null;   // phiếu đang chờ người dùng đăng nhập: { categoryId, nomineeId, value }
let openDetail = null;    // đề cử đang mở trong cửa sổ chi tiết
let passwordDone = null;  // hàm gọi khi cửa sổ đổi mật khẩu đóng lại
const PROMPTED_KEY = 'tc_pw_prompted'; // đã mời đổi mật khẩu mặc định trong phiên trình duyệt này

/*
 * Thứ tự hiển thị đề cử: xáo ngẫu nhiên để không đề cử nào được lợi vì đứng đầu.
 * Mỗi lần tải trang có một "hạt giống" mới nên thứ tự đổi sau mỗi lần F5,
 * nhưng giữ nguyên trong lúc đang xem (bấm bình chọn, đổi hạng mục) để nút không nhảy chỗ.
 */
const SHUFFLE_SEED = String(Math.floor(Math.random() * 2 ** 31));
function shuffleKey(id) {
  let hash = 2166136261; // FNV-1a
  for (const ch of `${SHUFFLE_SEED}:${id}`) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return hash >>> 0;
}
const displayOrder = (cat) => [...cat.nominees].sort((a, b) => shuffleKey(a.id) - shuffleKey(b.id));

const view = $('#view');
const loginDialog = $('#loginDialog');
const passwordDialog = $('#passwordDialog');
const nomineeDialog = $('#nomineeDialog');

const serverNow = () => Date.now() + clockOffset;
const totalNominees = () => state.categories.reduce((sum, c) => sum + c.nominees.length, 0);
const canVote = () => state.user && state.user.role === 'user' && state.votingOpen;

/* Phiếu của tôi trong một hạng mục: { total, byNominee: { id: { up, down } }, round } hoặc null. */
const voteInfo = (cat) => state.myVotes[cat.id] || null;
/* Lượt đang mở ở hạng mục: { startAt, endsAt, up: [id], down: [id] } hoặc null khi lượt trước đã hết. */
const roundOf = (cat) => {
  const info = voteInfo(cat);
  return info && info.round && Date.parse(info.round.endsAt) > serverNow() ? info.round : null;
};
const waitMs = (cat) => {
  const round = roundOf(cat);
  return round ? Math.max(0, Date.parse(round.endsAt) - serverNow()) : 0;
};
const upLeft = (cat) => state.roundRules.up - (roundOf(cat) ? roundOf(cat).up.length : 0);
const downLeft = (cat) => state.roundRules.down - (roundOf(cat) ? roundOf(cat).down.length : 0);
/* Phiếu của tôi cho một đề cử trong lượt này: 1 (đã "TAO chọn"), -1 (đã "TAO không chọn") hoặc 0. */
const myStance = (cat, nominee) => {
  const round = roundOf(cat);
  if (!round) return 0;
  return round.up.includes(nominee.id) ? 1 : round.down.includes(nominee.id) ? -1 : 0;
};
/* Lượt này còn bầu được phiếu nào ở hạng mục không (hạng mục ít đề cử có thể hết sớm). */
const canStillVote = (cat) => (upLeft(cat) > 0 || downLeft(cat) > 0) && cat.nominees.some((n) => myStance(cat, n) === 0);
const roundDone = (cat) => Boolean(roundOf(cat)) && !canStillVote(cat);
const myCount = (cat, nominee) => {
  const info = voteInfo(cat);
  return (info && info.byNominee[nominee.id]) || { up: 0, down: 0 };
};
const myTotalVotes = () => Object.values(state.myVotes).reduce((sum, info) => sum + info.total, 0);
const startedCount = () => state.categories.filter(roundOf).length;
const voteLabel = (value) => (value > 0 ? 'TAO chọn' : 'TAO không chọn');
/* "tối đa 3 đề cử “TAO chọn” và 1 đề cử “TAO không chọn”" theo cấu hình máy chủ. */
const quotaText = () => {
  const { up, down } = state.roundRules;
  return `“TAO chọn” tối đa ${up} đề cử${down > 0 ? ` và “TAO không chọn” ${down} đề cử` : ''}`;
};
/* "còn 2 phiếu chọn, 1 phiếu không chọn" trong lượt hiện tại. */
const leftText = (cat) => {
  const parts = [`${upLeft(cat)} phiếu “TAO chọn”`];
  if (state.roundRules.down > 0) parts.push(`${downLeft(cat)} phiếu “TAO không chọn”`);
  return `còn ${parts.join(', ')}`;
};

function shortWait(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  if (minutes < 60) return `${minutes} phút`;
  if (minutes % 60 === 0) return `${minutes / 60} giờ`;
  return `${Math.floor(minutes / 60)}g ${pad2(minutes % 60)}p`;
}

/** Chữ đếm ngược đến hết lượt, tự cập nhật (xem setInterval ở cuối tệp). */
function countdown(cat) {
  return h('span', { class: 'countdown', dataset: { until: String(Date.parse(roundOf(cat).endsAt)) } }, shortWait(waitMs(cat)));
}

async function loadState() {
  const data = await api('GET', '/api/state');
  Object.assign(state, data);
  clockOffset = Date.parse(data.serverTime) - Date.now();
}

/* ------------------------------------------------------------ tài khoản */

function renderUserArea() {
  const area = $('#userArea');
  if (!state.user) {
    area.replaceChildren(h('button', { class: 'btn btn-small', type: 'button', onclick: () => showLogin() }, 'Đăng nhập'));
    return;
  }
  const name = state.user.displayName || state.user.username;
  const menu = h('details', { class: 'user-menu' },
    h('summary', { class: 'btn btn-small' },
      h('span', { class: 'user-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'user-name' }, name)),
    h('div', { class: 'user-menu-list' },
      h('p', { class: 'user-menu-id' }, `@${state.user.username}`),
      state.user.role === 'admin' && h('a', { href: '/admin' }, 'Trang quản trị'),
      h('button', { type: 'button', onclick: () => { menu.open = false; showPasswordDialog({ firstTime: state.user.mustChangePassword }); } },
        'Đổi mật khẩu', state.user.mustChangePassword && h('span', { class: 'menu-flag' }, 'nên đổi')),
      h('button', { type: 'button', onclick: logout }, 'Đăng xuất')));
  area.replaceChildren(menu);
}

document.addEventListener('click', (event) => {
  const menu = $('.user-menu[open]');
  if (menu && !menu.contains(event.target)) menu.open = false;
});

function showLogin() {
  $('#loginError').hidden = true;
  openDialog(loginDialog);
  $('#loginForm').elements.username.focus();
}

$('#loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#loginError');
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  error.hidden = true;
  try {
    const password = form.elements.password.value;
    await api('POST', '/api/login', { username: form.elements.username.value, password });
    await loadState();
    form.reset();
    loginDialog.close();
    render({ keepScroll: true });
    // Tài khoản còn dùng mật khẩu do ban tổ chức cấp: mời đổi trước (có thể bấm "Để sau").
    if (state.user.mustChangePassword) {
      sessionStorage.setItem(PROMPTED_KEY, '1');
      await showPasswordDialog({ firstTime: true, current: password });
    }
    const vote = pendingVote;
    pendingVote = null;
    if (vote && state.user.role === 'user') await castVote(vote.categoryId, vote.nomineeId, vote.value);
    else toast(`Xin chào ${state.user.displayName || state.user.username}!`, 'ok');
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
});

async function logout() {
  try {
    await api('POST', '/api/logout');
  } catch { /* vẫn coi như đã đăng xuất ở phía trình duyệt */ }
  state.user = null;
  state.myVotes = {};
  render({ keepScroll: true });
  toast('Đã đăng xuất.');
}

/**
 * Mở cửa sổ đổi mật khẩu; trả về Promise xong khi cửa sổ đóng (đã đổi hoặc bấm "Để sau").
 * firstTime: lời mời đổi mật khẩu mặc định. current: mật khẩu vừa dùng để đăng nhập, khỏi bắt nhập lại.
 */
function showPasswordDialog({ firstTime = false, current = null } = {}) {
  const form = $('#passwordForm');
  form.reset();
  $('#passwordError').hidden = true;
  $('#passwordTitle').textContent = firstTime ? 'Đặt mật khẩu của bạn' : 'Đổi mật khẩu';
  $('#passwordHint').hidden = !firstTime;
  $('#passwordLater').hidden = !firstTime;
  $('#passwordCurrentField').hidden = current !== null;
  form.elements.current.required = current === null;
  form.elements.current.value = current || '';
  openDialog(passwordDialog);
  (current === null ? form.elements.current : form.elements.next).focus();
  return new Promise((resolve) => { passwordDone = resolve; });
}

passwordDialog.addEventListener('close', () => {
  $('#passwordForm').reset(); // không giữ mật khẩu trong DOM
  const done = passwordDone;
  passwordDone = null;
  if (done) done();
});
$('#passwordLater').addEventListener('click', () => passwordDialog.close());

$('#passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#passwordError');
  error.hidden = true;
  if (form.elements.next.value !== form.elements.confirm.value) {
    error.textContent = 'Hai lần nhập mật khẩu mới không khớp.';
    error.hidden = false;
    return;
  }
  try {
    await api('POST', '/api/password', { current: form.elements.current.value, next: form.elements.next.value });
    if (state.user) state.user.mustChangePassword = false;
    passwordDialog.close();
    renderUserArea();
    toast('Đã đổi mật khẩu.', 'ok');
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
  }
});

for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}
nomineeDialog.addEventListener('close', () => { openDetail = null; });

/* ------------------------------------------------------------ bình chọn */

/** Lý do chưa bầu được phiếu `value` cho đề cử này trong lượt hiện tại, hoặc null nếu bầu được. */
function voteBlocker(cat, nominee, value) {
  const stance = myStance(cat, nominee);
  if (stance === value) return `Lượt này bạn đã “${voteLabel(value)}” đề cử này rồi.`;
  if (stance !== 0) return `Bạn đã “${voteLabel(stance)}” đề cử này trong lượt này nên không thể “${voteLabel(value)}”.`;
  const left = value > 0 ? upLeft(cat) : downLeft(cat);
  if (left <= 0) return `Lượt này bạn đã dùng hết ${value > 0 ? state.roundRules.up : state.roundRules.down} phiếu “${voteLabel(value)}” ở hạng mục này. Lượt mới sau ${shortWait(waitMs(cat))}.`;
  return null;
}

async function castVote(categoryId, nomineeId, value) {
  const cat = state.categories.find((c) => c.id === categoryId);
  const nominee = cat && cat.nominees.find((n) => n.id === nomineeId);
  if (!nominee || (value !== 1 && value !== -1)) return;
  if (!state.user) {
    pendingVote = { categoryId, nomineeId, value };
    if (nomineeDialog.open) nomineeDialog.close();
    showLogin();
    return;
  }
  if (state.user.role !== 'user') return toast('Tài khoản quản trị không tham gia bình chọn.', 'warn');
  if (!state.votingOpen) return toast('Cổng bình chọn đã đóng.', 'warn');
  const blocker = voteBlocker(cat, nominee, value);
  if (blocker) return toast(blocker, 'warn');

  try {
    const result = await api('POST', '/api/vote', { categoryId, nomineeId, value });
    state.myVotes[categoryId] = result.status;
    clockOffset = Date.parse(result.serverTime) - Date.now();
    render({ keepScroll: true });
    const tail = roundDone(cat)
      ? `Xong lượt này ở hạng mục; lượt mới sau ${shortWait(waitMs(cat))}.`
      : `Lượt này ${leftText(cat)}.`;
    toast(`Đã “${voteLabel(value)}” ${nominee.name}. ${tail}`, 'ok');
  } catch (err) {
    if (err.status === 401) {
      state.user = null;
      state.myVotes = {};
      pendingVote = { categoryId, nomineeId, value };
      render({ keepScroll: true });
      showLogin();
      return;
    }
    // 403: cổng vừa đóng; 409/429: lượt này đã bầu khác đi (ví dụ ở thiết bị khác) → lấy lại trạng thái mới nhất.
    if (err.status === 403 || err.status === 409 || err.status === 429) {
      await loadState().then(() => render({ keepScroll: true })).catch(() => {});
    }
    toast(err.message, 'error');
  }
}

/** Hai nút "TAO chọn" / "TAO không chọn" cho một đề cử. */
function voteButtons(cat, nominee) {
  const closed = !state.votingOpen;
  const stance = myStance(cat, nominee);
  const button = (value) => {
    const picked = stance === value;
    const blocked = stance !== 0 && !picked;
    const exhausted = stance === 0 && (value > 0 ? upLeft(cat) : downLeft(cat)) <= 0;
    const icon = (glyph) => h('span', { class: 'vote-icon', 'aria-hidden': 'true' }, glyph);
    let content;
    if (picked) content = [icon('✓'), value > 0 ? 'Đã chọn' : 'Đã không chọn'];
    else if (closed) content = ['Đã đóng'];
    else if (exhausted) content = ['Chờ ', countdown(cat)];
    else content = [icon(value > 0 ? '♥' : '✕'), voteLabel(value)];
    return h('button', {
      type: 'button',
      class: `vote-btn ${value > 0 ? 'vote-up' : 'vote-down'}${picked ? ' is-picked' : ''}`,
      disabled: closed || picked || blocked || exhausted,
      title: blocked ? voteBlocker(cat, nominee, value) : null,
      onclick: () => castVote(cat.id, nominee.id, value),
    }, content);
  };
  return h('div', { class: 'vote-row' }, button(1), state.roundRules.down > 0 && button(-1));
}

/** Nhãn "Bạn: ♥ 2 · ✕ 1" — phiếu của tôi cho đề cử qua mọi lượt. */
function myCountBadge(cat, nominee) {
  const { up, down } = myCount(cat, nominee);
  if (!up && !down) return null;
  const parts = [];
  if (up) parts.push(`♥ ${up}`);
  if (down) parts.push(`✕ ${down}`);
  return h('span', { class: 'my-count', title: `Bạn đã “TAO chọn” ${up} lần, “TAO không chọn” ${down} lần` }, `Bạn: ${parts.join(' · ')}`);
}

function showNominee(cat, nominee) {
  openDetail = { cat, nominee };
  $('#nomineeDetail').replaceChildren(
    h('button', { type: 'button', class: 'dialog-close', 'aria-label': 'Đóng', onclick: () => nomineeDialog.close() }, '×'),
    h('div', { class: 'nominee-detail-media' }, portrait(nominee), myCountBadge(cat, nominee)),
    h('div', { class: 'nominee-detail-text' },
      h('p', { class: 'eyebrow' }, cat.name),
      h('h2', null, nominee.name),
      h('p', { class: 'nominee-detail-desc' }, nominee.description || 'Chưa có mô tả cho đề cử này.'),
      voteButtons(cat, nominee)));
  openDialog(nomineeDialog);
}

/* ------------------------------------------------------------ trang chủ */

function statusLine() {
  if (!state.votingOpen) return 'Cổng bình chọn đã đóng';
  if (!state.user) return 'Đăng nhập để bắt đầu bình chọn';
  if (state.user.role === 'admin') return 'Bạn đang đăng nhập bằng tài khoản quản trị';
  return `Lượt này bạn đã bình chọn ${startedCount()}/${state.categories.length} hạng mục · tổng cộng ${myTotalVotes()} phiếu`;
}

function tileMeta(cat) {
  const info = voteInfo(cat);
  const round = roundOf(cat);
  if (round) {
    const { up, down } = state.roundRules;
    const progress = roundDone(cat)
      ? '✓ Xong lượt này'
      : `♥ ${round.up.length}/${up}${down > 0 ? ` · ✕ ${round.down.length}/${down}` : ''}`;
    return h('span', { class: 'cat-tile-pick' }, `${progress} · còn `, countdown(cat));
  }
  if (info && canVote()) return h('span', { class: 'cat-tile-ready' }, `Lượt mới mở rồi · bạn đã bầu ${info.total} phiếu`);
  return `${cat.nominees.length} đề cử`;
}

function renderHome() {
  const names = state.categories.map((c) => c.name);
  const marqueeItems = [...names, ...names].map((name) => h('span', null, name));
  const hours = state.cooldownHours;
  const { up, down } = state.roundRules;

  const tiles = state.categories.map((cat, index) =>
    h('li', null,
      h('a', { class: `cat-tile${roundDone(cat) ? ' is-done' : ''}`, href: `#/hang-muc/${cat.slug}` },
        h('span', { class: 'cat-tile-no' }, pad2(index + 1)),
        h('span', { class: 'cat-tile-name' }, cat.name),
        h('span', { class: 'cat-tile-meta' }, tileMeta(cat)),
        h('span', { class: 'cat-tile-arrow', 'aria-hidden': 'true' }, '→'))));

  const done = startedCount();
  const total = state.categories.length;
  const showProgress = state.user && state.user.role === 'user';
  const progressBar = h('span', { class: 'progress-fill' });
  progressBar.style.width = total ? `${(done / total) * 100}%` : '0%';

  view.replaceChildren(
    h('div', { class: 'banner' },
      h('img', {
        src: '/img/banner-2000.jpg',
        srcset: '/img/banner-1000.jpg 1000w, /img/banner-2000.jpg 2000w',
        sizes: '100vw',
        width: 2000,
        height: 728,
        alt: 'TAOChoice Awards 2026 — Vinh danh những dấu ấn của năm 2026',
      })),

    h('section', { class: 'hero' },
      h('div', { class: 'hero-inner' },
        h('h1', { class: 'visually-hidden' }, 'TAOChoice Awards 2026'),
        h('p', { class: 'eyebrow' }, 'Cổng bình chọn · Vòng 1'),
        h('p', { class: 'hero-tagline' }, 'Vinh danh những cái tên, khoảnh khắc và câu chuyện làm nên năm 2026 của chúng ta.'),
        h('div', { class: 'hero-actions' },
          h('a', { class: 'btn btn-solid', href: '#/hang-muc' }, 'Các hạng mục đề cử'),
          h('a', { class: 'btn', href: '#/the-le' }, 'Thể lệ bình chọn')),
        h('dl', { class: 'hero-stats' },
          h('div', null, h('dt', null, 'Hạng mục'), h('dd', null, String(total))),
          h('div', null, h('dt', null, 'Đề cử'), h('dd', null, String(totalNominees()))),
          h('div', null, h('dt', null, 'Trạng thái'), h('dd', { class: state.votingOpen ? 'is-open' : 'is-closed' }, state.votingOpen ? 'Đang mở' : 'Đã đóng'))))),

    h('div', { class: 'marquee', 'aria-hidden': 'true' }, h('div', { class: 'marquee-track' }, marqueeItems)),

    h('section', { class: 'section', id: 'categories' },
      h('header', { class: 'section-head' },
        h('h2', null, 'Hạng mục'),
        h('div', { class: 'section-status' },
          h('p', null, statusLine()),
          showProgress && h('span', { class: 'progress', role: 'img', 'aria-label': `Lượt này đã bình chọn ${done} trên ${total} hạng mục` }, progressBar))),
      h('ol', { class: 'cat-grid' }, tiles)),

    h('section', { class: 'section', id: 'rules' },
      h('header', { class: 'section-head' }, h('h2', null, 'Thể lệ')),
      h('ol', { class: 'rules' },
        h('li', null, h('h3', null, 'Đăng nhập'), h('p', null, 'Dùng tài khoản do ban tổ chức cấp. Quên mật khẩu thì nhắn ban tổ chức để được cấp lại.')),
        h('li', null, h('h3', null, 'Hai cách bầu'), h('p', null, 'Với mỗi đề cử bạn có thể “TAO chọn” (+1 phiếu) hoặc “TAO không chọn” (−1 phiếu). Trong cùng một lượt, đề cử đã “chọn” thì không “không chọn” được nữa, và ngược lại.')),
        h('li', null, h('h3', null, `Mỗi lượt ${up} chọn${down > 0 ? `, ${down} không chọn` : ''}`), h('p', null, `Ở mỗi hạng mục, mỗi lượt bạn được ${quotaText()}. Không bắt buộc dùng hết phiếu, cũng không bắt buộc bình chọn đủ tất cả hạng mục.`)),
        h('li', null, h('h3', null, `${hours} giờ một lượt`), h('p', null, `Lượt bắt đầu từ phiếu đầu tiên bạn bầu ở một hạng mục và kéo dài ${hours} giờ. Hết ${hours} giờ, lượt mới bắt đầu và bạn lại có đủ phiếu cho hạng mục đó.`)),
        h('li', null, h('h3', null, 'Phiếu đã bầu là chốt'), h('p', null, 'Phiếu đã bầu không rút lại hay đổi được, nên hãy cân nhắc kỹ trước khi bấm.')),
        h('li', null, h('h3', null, 'Kết quả'), h('p', null, 'Số phiếu được giữ kín trong suốt thời gian bình chọn và do ban tổ chức công bố.')))),
  );
}

/* --------------------------------------------------------- trang hạng mục */

function categoryHint(cat) {
  const hours = state.cooldownHours;
  const info = voteInfo(cat);
  if (!state.votingOpen) return ['Cổng bình chọn đã đóng.'];
  if (!state.user) return [`Đăng nhập rồi ${quotaText()}. Mỗi ${hours} giờ một lượt.`];
  if (state.user.role === 'admin') return ['Tài khoản quản trị chỉ xem, không tham gia bình chọn.'];
  if (roundDone(cat)) return ['Xong lượt này · lượt mới sau ', countdown(cat)];
  if (roundOf(cat)) return [`Lượt này ${leftText(cat)} · hết lượt sau `, countdown(cat)];
  if (info) return [`Bạn đã bầu ${info.total} phiếu ở hạng mục này — lượt mới mở rồi.`];
  return [`Mỗi lượt bạn được ${quotaText()}. Sau ${hours} giờ bạn có lượt mới.`];
}

function renderCategory(cat) {
  const index = state.categories.indexOf(cat);
  const total = state.categories.length;
  const prev = state.categories[(index - 1 + total) % total];
  const next = state.categories[(index + 1) % total];
  const round = roundOf(cat);
  const done = roundDone(cat);

  const cards = displayOrder(cat).map((nominee, i) => {
    const open = () => showNominee(cat, nominee);
    const stance = myStance(cat, nominee);
    return h('li', { class: `nominee${stance > 0 ? ' is-voted' : stance < 0 ? ' is-rejected' : ''}` },
      h('div', { class: 'nominee-head' },
        h('span', { class: 'nominee-no' }, pad2(i + 1)),
        h('h3', { class: 'nominee-name' }, h('button', { type: 'button', onclick: open }, nominee.name)),
        nominee.description && h('p', { class: 'nominee-desc' }, nominee.description)),
      h('div', { class: 'nominee-body' },
        h('button', { type: 'button', class: 'nominee-media', onclick: open, 'aria-label': `Xem chi tiết ${nominee.name}` }, portrait(nominee)),
        myCountBadge(cat, nominee),
        h('div', { class: 'nominee-vote' }, voteButtons(cat, nominee))));
  });

  // Hạng mục kế tiếp còn bầu được trong lượt này (tính từ hạng mục đang xem, vòng lại từ đầu).
  const nextOpen = [...state.categories.slice(index + 1), ...state.categories.slice(0, index)].find((c) => !roundDone(c));

  view.replaceChildren(
    h('section', { class: 'cat-page' },
      h('header', { class: 'cat-head' },
        h('a', { class: 'back-link', href: '#/hang-muc' }, '← Tất cả hạng mục'),
        h('p', { class: 'eyebrow' }, `Hạng mục ${pad2(index + 1)} / ${pad2(total)}`),
        h('h1', { class: 'cat-title' }, cat.name),
        cat.description && h('p', { class: 'cat-desc' }, cat.description),
        h('p', { class: `cat-hint${done && canVote() ? ' is-done' : ''}` }, categoryHint(cat))),
      h('ul', { class: 'nominee-grid' }, cards),
      h('nav', { class: 'cat-pager', 'aria-label': 'Hạng mục khác' },
        h('a', { href: `#/hang-muc/${prev.slug}` }, h('span', null, '← Hạng mục trước'), h('strong', null, prev.name)),
        h('a', { class: 'is-next', href: `#/hang-muc/${next.slug}` }, h('span', null, 'Hạng mục tiếp →'), h('strong', null, next.name)))),

    round && done && canVote() && h('div', { class: 'pick-bar', role: 'status' },
      h('p', null, h('span', null, 'Xong lượt này'),
        h('strong', null, `♥ ${round.up.length} chọn${round.down.length ? ` · ✕ ${round.down.length} không chọn` : ''}`)),
      nextOpen
        ? h('a', { class: 'btn btn-invert btn-small', href: `#/hang-muc/${nextOpen.slug}` }, `Tiếp: ${nextOpen.name} →`)
        : h('a', { class: 'btn btn-invert btn-small', href: '#/hang-muc' }, 'Xong lượt này ✓')),
  );
}

/* --------------------------------------------------------------- router */

function render({ keepScroll = false } = {}) {
  const scrollY = window.scrollY;
  renderUserArea();

  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const cat = parts[0] === 'hang-muc' && parts[1] ? state.categories.find((c) => c.slug === parts[1]) : null;

  if (cat) {
    document.title = `${cat.name} · TAOChoice Awards 2026`;
    renderCategory(cat);
  } else {
    document.title = 'TAOChoice Awards 2026';
    renderHome();
  }
  if (nomineeDialog.open && openDetail) showNominee(openDetail.cat, openDetail.nominee);

  if (keepScroll) window.scrollTo(0, scrollY);
  else if (!cat && parts[0] === 'hang-muc') $('#categories').scrollIntoView();
  else if (!cat && parts[0] === 'the-le') $('#rules').scrollIntoView();
  else window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => {
  if (nomineeDialog.open) nomineeDialog.close();
  render();
});

// Cập nhật chữ đếm ngược; khi hết thời gian chờ thì vẽ lại để nút "Bình chọn" bật lên.
setInterval(() => {
  let expired = false;
  for (const el of document.querySelectorAll('[data-until]')) {
    const left = Number(el.dataset.until) - serverNow();
    if (left <= 0) expired = true;
    else el.textContent = shortWait(left);
  }
  if (expired && !loginDialog.open && !passwordDialog.open) render({ keepScroll: true });
}, 5000);

loadState()
  .then(() => {
    render();
    // Đăng nhập từ trước mà vẫn dùng mật khẩu mặc định: nhắc một lần mỗi phiên trình duyệt.
    if (state.user && state.user.mustChangePassword && !sessionStorage.getItem(PROMPTED_KEY)) {
      sessionStorage.setItem(PROMPTED_KEY, '1');
      showPasswordDialog({ firstTime: true });
    }
  })
  .catch((err) => {
    view.replaceChildren(h('p', { class: 'loading' }, err.message), h('p', { class: 'loading' },
      h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Tải lại')));
  });
