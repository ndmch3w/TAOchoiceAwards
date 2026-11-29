'use strict';
/* Trang bình chọn TAOChoice Awards. */

const state = { user: null, votingOpen: true, cooldownHours: 4, categories: [], myVotes: {} };
let clockOffset = 0;      // giờ máy chủ trừ giờ máy người dùng, để đếm ngược không lệch
let pendingVote = null;   // lượt bình chọn đang chờ người dùng đăng nhập
let openDetail = null;    // đề cử đang mở trong cửa sổ chi tiết

const view = $('#view');
const loginDialog = $('#loginDialog');
const passwordDialog = $('#passwordDialog');
const nomineeDialog = $('#nomineeDialog');

const serverNow = () => Date.now() + clockOffset;
const totalNominees = () => state.categories.reduce((sum, c) => sum + c.nominees.length, 0);
const canVote = () => state.user && state.user.role === 'user' && state.votingOpen;

/* Phiếu của tôi trong một hạng mục: { total, byNominee, lastNomineeId, nextVoteAt } hoặc null. */
const voteInfo = (cat) => state.myVotes[cat.id] || null;
const waitMs = (cat) => {
  const info = voteInfo(cat);
  return info ? Math.max(0, Date.parse(info.nextVoteAt) - serverNow()) : 0;
};
const onCooldown = (cat) => waitMs(cat) > 0;
const lastPick = (cat) => {
  const info = voteInfo(cat);
  return info ? cat.nominees.find((n) => n.id === info.lastNomineeId) || null : null;
};
const myCount = (cat, nominee) => {
  const info = voteInfo(cat);
  return info ? info.byNominee[nominee.id] || 0 : 0;
};
const myTotalVotes = () => Object.values(state.myVotes).reduce((sum, info) => sum + info.total, 0);
const lockedCount = () => state.categories.filter(onCooldown).length;

function shortWait(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  if (minutes < 60) return `${minutes} phút`;
  if (minutes % 60 === 0) return `${minutes / 60} giờ`;
  return `${Math.floor(minutes / 60)}g ${pad2(minutes % 60)}p`;
}

/** Chữ đếm ngược tự cập nhật (xem setInterval ở cuối tệp). */
function countdown(cat) {
  const info = voteInfo(cat);
  return h('span', { class: 'countdown', dataset: { until: String(Date.parse(info.nextVoteAt)) } }, shortWait(waitMs(cat)));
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
      h('button', { type: 'button', onclick: () => { menu.open = false; showPasswordDialog(); } }, 'Đổi mật khẩu'),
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
    await api('POST', '/api/login', { username: form.elements.username.value, password: form.elements.password.value });
    await loadState();
    form.reset();
    loginDialog.close();
    render({ keepScroll: true });
    const vote = pendingVote;
    pendingVote = null;
    if (vote && state.user.role === 'user') await castVote(vote.categoryId, vote.nomineeId);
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

function showPasswordDialog() {
  $('#passwordError').hidden = true;
  $('#passwordForm').reset();
  openDialog(passwordDialog);
}

$('#passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = $('#passwordError');
  error.hidden = true;
  try {
    await api('POST', '/api/password', { current: form.elements.current.value, next: form.elements.next.value });
    passwordDialog.close();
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

async function castVote(categoryId, nomineeId) {
  const cat = state.categories.find((c) => c.id === categoryId);
  const nominee = cat && cat.nominees.find((n) => n.id === nomineeId);
  if (!nominee) return;
  if (!state.user) {
    pendingVote = { categoryId, nomineeId };
    if (nomineeDialog.open) nomineeDialog.close();
    showLogin();
    return;
  }
  if (state.user.role !== 'user') return toast('Tài khoản quản trị không tham gia bình chọn.', 'warn');
  if (!state.votingOpen) return toast('Cổng bình chọn đã đóng.', 'warn');
  if (onCooldown(cat)) return toast(`Bạn vừa bình chọn hạng mục này. Bình chọn tiếp sau ${shortWait(waitMs(cat))}.`, 'warn');

  try {
    const result = await api('POST', '/api/vote', { categoryId, nomineeId });
    state.myVotes[categoryId] = result.status;
    clockOffset = Date.parse(result.serverTime) - Date.now();
    render({ keepScroll: true });
    toast(`Đã bầu 1 phiếu cho “${nominee.name}”. Bình chọn tiếp hạng mục này sau ${state.cooldownHours} giờ.`, 'ok');
  } catch (err) {
    if (err.status === 401) {
      state.user = null;
      state.myVotes = {};
      pendingVote = { categoryId, nomineeId };
      render({ keepScroll: true });
      showLogin();
      return;
    }
    // 403: cổng vừa đóng; 429: đang trong thời gian chờ (ví dụ đã bầu ở thiết bị khác) → lấy lại trạng thái mới nhất.
    if (err.status === 403 || err.status === 429) await loadState().then(() => render({ keepScroll: true })).catch(() => {});
    toast(err.message, 'error');
  }
}

function voteButton(cat, nominee) {
  const closed = !state.votingOpen;
  const waiting = onCooldown(cat);
  const justVoted = waiting && voteInfo(cat).lastNomineeId === nominee.id;
  let content;
  if (justVoted) content = [h('span', { class: 'vote-icon', 'aria-hidden': 'true' }, '✓'), 'Đã bình chọn'];
  else if (closed) content = ['Đã đóng bình chọn'];
  else if (waiting) content = ['Chờ ', countdown(cat)];
  else content = [h('span', { class: 'vote-icon', 'aria-hidden': 'true' }, '♥'), 'Bình chọn'];
  return h('button', {
    type: 'button',
    class: `vote-btn${justVoted ? ' is-voted' : ''}`,
    disabled: closed || waiting,
    onclick: () => castVote(cat.id, nominee.id),
  }, content);
}

function myCountBadge(cat, nominee) {
  const count = myCount(cat, nominee);
  return count > 0 && h('span', { class: 'my-count' }, `Bạn đã bầu ${count} phiếu`);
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
      voteButton(cat, nominee)));
  openDialog(nomineeDialog);
}

/* ------------------------------------------------------------ trang chủ */

function statusLine() {
  if (!state.votingOpen) return 'Cổng bình chọn đã đóng';
  if (!state.user) return 'Đăng nhập để bắt đầu bình chọn';
  if (state.user.role === 'admin') return 'Bạn đang đăng nhập bằng tài khoản quản trị';
  return `Lượt này bạn đã bình chọn ${lockedCount()}/${state.categories.length} hạng mục · tổng cộng ${myTotalVotes()} phiếu`;
}

function tileMeta(cat) {
  const info = voteInfo(cat);
  const pick = lastPick(cat);
  if (info && onCooldown(cat)) {
    return h('span', { class: 'cat-tile-pick' }, `✓ ${pick ? pick.name : 'Đã bình chọn'} · còn `, countdown(cat));
  }
  if (info && canVote()) return h('span', { class: 'cat-tile-ready' }, `Bình chọn tiếp được rồi · bạn đã bầu ${info.total} phiếu`);
  return `${cat.nominees.length} đề cử`;
}

function renderHome() {
  const names = state.categories.map((c) => c.name);
  const marqueeItems = [...names, ...names].map((name) => h('span', null, name));
  const hours = state.cooldownHours;

  const tiles = state.categories.map((cat, index) =>
    h('li', null,
      h('a', { class: `cat-tile${onCooldown(cat) ? ' is-done' : ''}`, href: `#/hang-muc/${cat.slug}` },
        h('span', { class: 'cat-tile-no' }, pad2(index + 1)),
        h('span', { class: 'cat-tile-name' }, cat.name),
        h('span', { class: 'cat-tile-meta' }, tileMeta(cat)),
        h('span', { class: 'cat-tile-arrow', 'aria-hidden': 'true' }, '→'))));

  const done = lockedCount();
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
        h('li', null, h('h3', null, 'Mỗi lượt 1 phiếu'), h('p', null, 'Ở mỗi hạng mục, mỗi lượt bạn bầu 1 phiếu cho 1 đề cử. Không bắt buộc phải bình chọn đủ tất cả hạng mục.')),
        h('li', null, h('h3', null, `${hours} giờ một lượt`), h('p', null, `Sau ${hours} giờ kể từ lần bình chọn gần nhất ở một hạng mục, bạn được bầu thêm 1 phiếu ở hạng mục đó — cho đề cử cũ hoặc đề cử khác.`)),
        h('li', null, h('h3', null, 'Phiếu đã bầu là chốt'), h('p', null, 'Phiếu đã bầu không rút lại hay đổi sang đề cử khác được, nên hãy chọn kỹ trước khi bấm.')),
        h('li', null, h('h3', null, 'Kết quả'), h('p', null, 'Số phiếu được giữ kín trong suốt thời gian bình chọn và do ban tổ chức công bố.')))),
  );
}

/* --------------------------------------------------------- trang hạng mục */

function categoryHint(cat) {
  const hours = state.cooldownHours;
  const info = voteInfo(cat);
  const pick = lastPick(cat);
  if (!state.votingOpen) return ['Cổng bình chọn đã đóng.'];
  if (!state.user) return [`Đăng nhập rồi bầu 1 phiếu. Cứ mỗi ${hours} giờ bạn được bầu thêm 1 phiếu ở hạng mục này.`];
  if (state.user.role === 'admin') return ['Tài khoản quản trị chỉ xem, không tham gia bình chọn.'];
  if (info && onCooldown(cat)) return [`Bạn vừa bầu cho ${pick ? pick.name : 'một đề cử'} · bình chọn tiếp sau `, countdown(cat)];
  if (info) return [`Bạn đã bầu ${info.total} phiếu ở hạng mục này — giờ bình chọn tiếp được rồi.`];
  return [`Bầu 1 phiếu cho đề cử bạn thích nhất. Sau ${hours} giờ bạn được bầu thêm 1 phiếu.`];
}

function renderCategory(cat) {
  const index = state.categories.indexOf(cat);
  const total = state.categories.length;
  const prev = state.categories[(index - 1 + total) % total];
  const next = state.categories[(index + 1) % total];
  const waiting = onCooldown(cat);
  const pick = waiting ? lastPick(cat) : null;

  const cards = cat.nominees.map((nominee, i) => {
    const open = () => showNominee(cat, nominee);
    return h('li', { class: `nominee${pick && pick.id === nominee.id ? ' is-voted' : ''}` },
      h('div', { class: 'nominee-head' },
        h('span', { class: 'nominee-no' }, pad2(i + 1)),
        h('h3', { class: 'nominee-name' }, h('button', { type: 'button', onclick: open }, nominee.name)),
        nominee.description && h('p', { class: 'nominee-desc' }, nominee.description)),
      h('div', { class: 'nominee-body' },
        h('button', { type: 'button', class: 'nominee-media', onclick: open, 'aria-label': `Xem chi tiết ${nominee.name}` }, portrait(nominee)),
        myCountBadge(cat, nominee),
        h('div', { class: 'nominee-vote' }, voteButton(cat, nominee))));
  });

  // Hạng mục kế tiếp còn bầu được trong lượt này (tính từ hạng mục đang xem, vòng lại từ đầu).
  const nextOpen = [...state.categories.slice(index + 1), ...state.categories.slice(0, index)].find((c) => !onCooldown(c));

  view.replaceChildren(
    h('section', { class: 'cat-page' },
      h('header', { class: 'cat-head' },
        h('a', { class: 'back-link', href: '#/hang-muc' }, '← Tất cả hạng mục'),
        h('p', { class: 'eyebrow' }, `Hạng mục ${pad2(index + 1)} / ${pad2(total)}`),
        h('h1', { class: 'cat-title' }, cat.name),
        cat.description && h('p', { class: 'cat-desc' }, cat.description),
        h('p', { class: `cat-hint${waiting && canVote() ? ' is-done' : ''}` }, categoryHint(cat))),
      h('ul', { class: 'nominee-grid' }, cards),
      h('nav', { class: 'cat-pager', 'aria-label': 'Hạng mục khác' },
        h('a', { href: `#/hang-muc/${prev.slug}` }, h('span', null, '← Hạng mục trước'), h('strong', null, prev.name)),
        h('a', { class: 'is-next', href: `#/hang-muc/${next.slug}` }, h('span', null, 'Hạng mục tiếp →'), h('strong', null, next.name)))),

    pick && canVote() && h('div', { class: 'pick-bar', role: 'status' },
      h('p', null, h('span', null, 'Bạn vừa bầu cho'), h('strong', null, pick.name)),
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
  .then(() => render())
  .catch((err) => {
    view.replaceChildren(h('p', { class: 'loading' }, err.message), h('p', { class: 'loading' },
      h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Tải lại')));
  });
