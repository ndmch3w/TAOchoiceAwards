'use strict';
/* Trang quản trị TAOChoice Awards. */

const TABS = [
  { id: 'ket-qua', label: 'Kết quả', render: renderResults },
  { id: 'de-cu', label: 'Đề cử', render: renderNominees },
  { id: 'tai-khoan', label: 'Tài khoản', render: renderUsers },
  { id: 'cai-dat', label: 'Cài đặt', render: renderSettings },
];

const view = $('#view');
let me = null;
let categories = [];
let votingOpen = true;
let activeTab = TABS[0].id;
let panel = null;          // vùng nội dung của tab đang mở
let renderToken = 0;       // tránh ghi đè khi đổi tab trong lúc đang tải
let selectedCategoryId = null;
let lastCredentials = null;
let editingUserId = null;  // tài khoản đang mở form sửa ở tab Tài khoản

async function refreshState() {
  const data = await api('GET', '/api/state');
  me = data.user;
  categories = data.categories;
  votingOpen = data.votingOpen;
}

function fail(err) {
  if (err.status === 401 || err.status === 403) {
    me = null;
    start();
    return;
  }
  toast(err.message, 'error');
}

/* --------------------------------------------------------------- khung */

async function start() {
  try {
    await refreshState();
  } catch (err) {
    view.replaceChildren(h('p', { class: 'loading' }, err.message));
    return;
  }
  renderUserArea();
  if (!me || me.role !== 'admin') return renderGate();

  const fromHash = location.hash.replace('#', '');
  if (TABS.some((t) => t.id === fromHash)) activeTab = fromHash;

  panel = h('div', { id: 'panel' });
  view.replaceChildren(
    h('div', { class: 'admin' },
      h('h1', { class: 'admin-title' }, 'Quản trị'),
      h('p', { class: 'admin-sub' }, 'TAOChoice Awards 2026 — số phiếu, tài khoản và nội dung đề cử.'),
      h('div', { class: 'tabs', role: 'tablist', id: 'tabs' },
        TABS.map((tab) => h('button', {
          type: 'button', role: 'tab', dataset: { tab: tab.id },
          'aria-selected': String(tab.id === activeTab),
          onclick: () => openTab(tab.id),
        }, tab.label))),
      panel));
  openTab(activeTab);
}

function openTab(id) {
  activeTab = id;
  history.replaceState(null, '', `#${id}`);
  for (const button of document.querySelectorAll('#tabs button')) {
    button.setAttribute('aria-selected', String(button.dataset.tab === id));
  }
  renderToken += 1;
  panel.replaceChildren(h('p', { class: 'loading' }, 'Đang tải…'));
  TABS.find((t) => t.id === id).render(renderToken).catch(fail);
}

function renderUserArea() {
  const area = $('#userArea');
  if (!me) return area.replaceChildren();
  area.replaceChildren(h('button', {
    class: 'btn btn-small', type: 'button',
    onclick: async () => {
      await api('POST', '/api/logout').catch(() => {});
      me = null;
      start();
    },
  }, `Đăng xuất (${me.username})`));
}

function renderGate() {
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      error.hidden = true;
      try {
        await api('POST', '/api/login', { username: form.elements.username.value, password: form.elements.password.value });
        start();
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      }
    },
  },
    h('p', { class: 'eyebrow' }, 'TAOChoice Awards 2026'),
    h('h1', null, 'Đăng nhập quản trị'),
    me && h('p', { class: 'form-error' }, `Tài khoản “${me.username}” không có quyền quản trị. Hãy đăng nhập bằng tài khoản quản trị.`),
    h('label', { class: 'field' }, h('span', null, 'Tên đăng nhập'),
      h('input', { name: 'username', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, required: true })),
    h('label', { class: 'field' }, h('span', null, 'Mật khẩu'),
      h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    error,
    h('button', { type: 'submit', class: 'btn btn-solid btn-block' }, 'Đăng nhập'));
  view.replaceChildren(h('div', { class: 'admin' }, h('div', { class: 'gate' }, h('div', { class: 'card' }, form))));
  form.elements.username.focus();
}

/* -------------------------------------------------------------- kết quả */

function tile(label, value, extra) {
  return h('div', { class: 'tile' },
    h('p', { class: 'tile-label' }, label),
    h('p', { class: `tile-value${typeof value === 'string' ? ' is-text' : ''}` }, value, extra && h('small', null, ` ${extra}`)));
}

/* Điểm = số phiếu "TAO chọn" trừ số phiếu "TAO không chọn"; có thể âm. */
const signed = (n) => (n > 0 ? `+${n}` : String(n));

function resultCard(cat, index) {
  const sorted = [...cat.nominees].sort((a, b) => b.score - a.score || b.up - a.up);
  const max = sorted.length ? Math.max(0, sorted[0].score) : 0;
  const rows = sorted.map((nominee, i) => {
    const isTop = max > 0 && nominee.score === max;
    const bar = h('span');
    bar.style.width = max ? `${(Math.max(0, nominee.score) / max) * 100}%` : '0';
    return h('li', {
      class: `rank-row${isTop ? ' is-top' : ''}${nominee.score < 0 ? ' is-negative' : ''}`,
      title: `${nominee.name}: ${signed(nominee.score)} điểm (${nominee.up} “TAO chọn”, ${nominee.down} “TAO không chọn”)`,
    },
      h('span', { class: 'rank-no' }, String(i + 1)),
      h('span', { class: 'rank-name' }, nominee.name, isTop && h('span', { class: 'rank-tag' }, 'Dẫn đầu')),
      h('span', { class: 'rank-bar' }, nominee.score > 0 && bar),
      h('span', { class: 'rank-count' }, signed(nominee.score), h('small', null, `♥ ${nominee.up} · ✕ ${nominee.down}`)));
  });
  return h('section', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', null, `${pad2(index + 1)} · ${cat.name}`),
      h('span', { class: 'card-meta' }, `${cat.totalVotes} phiếu (♥ ${cat.up} · ✕ ${cat.down}) · ${cat.nominees.length} đề cử`)),
    h('ol', { class: 'rank' }, rows),
    cat.totalVotes === 0 && h('p', { class: 'rank-empty' }, 'Chưa có phiếu nào cho hạng mục này.'));
}

async function renderResults(token) {
  const data = await api('GET', '/api/admin/results');
  if (token !== renderToken) return;
  votingOpen = data.votingOpen;
  const total = data.categories.length;
  const voters = [...data.voters].sort((a, b) => a.votes - b.votes || a.username.localeCompare(b.username));

  panel.replaceChildren(
    h('div', { class: 'panel-head' },
      h('div', null,
        h('h2', null, 'Kết quả bình chọn'),
        h('p', { class: 'panel-note' }, `Cập nhật lúc ${new Date(data.generatedAt).toLocaleTimeString('vi-VN')} · tự làm mới mỗi 15 giây`)),
      h('button', { class: 'btn btn-small', type: 'button', onclick: () => renderResults(renderToken).catch(fail) }, 'Làm mới')),
    h('div', { class: 'tiles' },
      tile('Tài khoản bình chọn', data.totals.accounts),
      tile('Đã tham gia', data.totals.participated, `/ ${data.totals.accounts}`),
      tile('Tổng số phiếu', data.totals.votes, `♥ ${data.totals.up} · ✕ ${data.totals.down}`),
      tile('Cổng bình chọn', data.votingOpen ? 'Đang mở' : 'Đã đóng')),
    h('div', { class: 'results-grid' }, data.categories.map(resultCard)),
    h('section', { class: 'card' },
      h('div', { class: 'card-head' },
        h('h2', null, 'Tiến độ theo tài khoản'),
        h('span', { class: 'card-meta' }, `Mỗi lượt ${data.cooldownHours} giờ, mỗi hạng mục: tối đa ${data.roundRules.up} phiếu “TAO chọn” (+1) và ${data.roundRules.down} phiếu “TAO không chọn” (−1) · không hiện ai bầu cho đề cử nào`)),
      voters.length === 0
        ? h('p', { class: 'rank-empty' }, 'Chưa có tài khoản bình chọn nào. Tạo tài khoản ở tab “Tài khoản”.')
        : h('div', { class: 'table-wrap' },
          h('table', { class: 'table' },
            h('thead', null, h('tr', null,
              h('th', null, 'Tài khoản'), h('th', null, 'Tên hiển thị'), h('th', null, 'Hạng mục đã bầu'),
              h('th', { class: 'num' }, 'Số phiếu'), h('th', null, 'Lần gần nhất'))),
            h('tbody', null, voters.map((v) => {
              const fill = h('span');
              fill.style.width = total ? `${(v.voted / total) * 100}%` : '0';
              return h('tr', null,
                h('td', null, v.username),
                h('td', null, v.displayName || '—'),
                h('td', null, h('span', { class: 'meter', 'aria-hidden': 'true' }, fill), `${v.voted}/${total}`),
                h('td', { class: 'num' }, String(v.votes)),
                h('td', null, formatTime(v.lastVote)));
            }))))));
}

setInterval(() => {
  if (me && me.role === 'admin' && activeTab === 'ket-qua' && !document.hidden) renderResults(renderToken).catch(() => {});
}, 15000);

/* ---------------------------------------------------------------- đề cử */

/** Thu nhỏ ảnh trên trình duyệt (cạnh dài tối đa 1400px, JPEG) trước khi tải lên. */
async function fileToDataUrl(file) {
  let source;
  let width;
  let height;
  if ('createImageBitmap' in window) {
    source = await createImageBitmap(file);
    ({ width, height } = source);
  } else {
    const url = URL.createObjectURL(file);
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Không đọc được ảnh.'));
      img.src = url;
    });
    width = source.naturalWidth;
    height = source.naturalHeight;
    URL.revokeObjectURL(url);
  }
  const scale = Math.min(1, 1400 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.86);
}

function nomineeRow(cat, nominee, onCountChange) {
  const thumb = h('div', { class: 'nom-thumb-image' }, portrait(nominee));
  const fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', class: 'visually-hidden', tabIndex: -1 });
  const removeImageButton = h('button', { type: 'button', class: 'linkish', hidden: !nominee.image }, 'Xoá ảnh');
  const nameInput = h('input', { class: 'input', type: 'text', value: nominee.name, maxLength: 200, 'aria-label': 'Tên đề cử' });
  const descInput = h('textarea', { class: 'input', maxLength: 2000, placeholder: 'Mô tả đề cử (hiện dưới tên và trong cửa sổ chi tiết)…', 'aria-label': 'Mô tả' });
  descInput.value = nominee.description;
  const saved = h('span', { class: 'nom-saved' });
  const saveButton = h('button', { type: 'button', class: 'btn btn-small btn-solid', disabled: true }, 'Lưu');

  const refreshThumb = () => {
    thumb.replaceChildren(portrait(nominee));
    removeImageButton.hidden = !nominee.image;
  };
  const markDirty = () => {
    saveButton.disabled = nameInput.value.trim() === nominee.name && descInput.value.trim() === nominee.description;
    saved.textContent = '';
  };
  nameInput.addEventListener('input', markDirty);
  descInput.addEventListener('input', markDirty);

  saveButton.addEventListener('click', async () => {
    saveButton.disabled = true;
    try {
      await api('PUT', `/api/admin/nominees/${nominee.id}`, { name: nameInput.value, description: descInput.value });
      nominee.name = nameInput.value.trim();
      nominee.description = descInput.value.trim();
      if (!nominee.image) refreshThumb();
      saved.textContent = 'Đã lưu ✓';
    } catch (err) {
      saveButton.disabled = false;
      fail(err);
    }
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    saved.textContent = 'Đang tải ảnh lên…';
    try {
      const dataUrl = await fileToDataUrl(file);
      const result = await api('POST', `/api/admin/nominees/${nominee.id}/image`, { dataUrl });
      nominee.image = result.image;
      refreshThumb();
      saved.textContent = 'Đã đổi ảnh ✓';
    } catch (err) {
      saved.textContent = '';
      fail(err instanceof ApiError ? err : new ApiError(0, 'Không đọc được tệp ảnh này. Hãy thử ảnh JPG hoặc PNG.'));
    }
  });

  removeImageButton.addEventListener('click', async () => {
    if (!confirm(`Xoá ảnh của “${nominee.name}”?`)) return;
    try {
      await api('DELETE', `/api/admin/nominees/${nominee.id}/image`);
      nominee.image = null;
      refreshThumb();
      saved.textContent = 'Đã xoá ảnh';
    } catch (err) {
      fail(err);
    }
  });

  const row = h('div', { class: 'nom-row' },
    h('div', { class: 'nom-thumb' }, thumb, fileInput,
      h('button', { type: 'button', class: 'linkish', onclick: () => fileInput.click() }, 'Đổi ảnh'),
      removeImageButton),
    h('div', { class: 'nom-fields' }, nameInput, descInput,
      h('div', { class: 'nom-actions' }, saveButton, saved, h('span', { class: 'spacer' }),
        h('button', {
          type: 'button', class: 'btn btn-small btn-danger',
          onclick: async () => {
            if (!confirm(`Xoá đề cử “${nominee.name}”?\nCác phiếu đã bình chọn cho đề cử này cũng bị xoá.`)) return;
            try {
              await api('DELETE', `/api/admin/nominees/${nominee.id}`);
              cat.nominees = cat.nominees.filter((n) => n.id !== nominee.id);
              row.remove();
              onCountChange();
              toast('Đã xoá đề cử.');
            } catch (err) {
              fail(err);
            }
          },
        }, 'Xoá đề cử'))));
  return row;
}

async function renderNominees(token) {
  await refreshState();
  if (token !== renderToken) return;
  if (!categories.some((c) => c.id === selectedCategoryId)) selectedCategoryId = categories.length ? categories[0].id : null;
  const cat = categories.find((c) => c.id === selectedCategoryId);
  if (!cat) {
    panel.replaceChildren(h('p', { class: 'loading' }, 'Chưa có hạng mục nào.'));
    return;
  }

  const countLabels = new Map();
  const catList = h('div', { class: 'editor-cats' }, categories.map((c) => {
    const count = h('span', null, String(c.nominees.length));
    countLabels.set(c.id, count);
    return h('button', {
      type: 'button', 'aria-current': String(c.id === cat.id),
      onclick: () => { selectedCategoryId = c.id; openTab('de-cu'); },
    }, h('span', null, c.name), count);
  }));
  const updateCount = () => { countLabels.get(cat.id).textContent = String(cat.nominees.length); };

  // Thông tin hạng mục
  const catName = h('input', { class: 'input', type: 'text', value: cat.name, maxLength: 120 });
  const catDesc = h('textarea', { class: 'input', maxLength: 2000, placeholder: 'Mô tả hạng mục (hiện dưới tiêu đề ở trang hạng mục)…' });
  catDesc.value = cat.description;
  const catSaved = h('span', { class: 'nom-saved' });
  const catForm = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Thông tin hạng mục')),
    h('div', { class: 'nom-fields' },
      h('label', { class: 'field' }, h('span', null, 'Tên hạng mục'), catName),
      h('label', { class: 'field' }, h('span', null, 'Mô tả'), catDesc),
      h('div', { class: 'nom-actions' },
        h('button', {
          type: 'button', class: 'btn btn-small btn-solid',
          onclick: async () => {
            try {
              await api('PUT', `/api/admin/categories/${cat.id}`, { name: catName.value, description: catDesc.value });
              catSaved.textContent = 'Đã lưu ✓';
              cat.name = catName.value.trim();
              cat.description = catDesc.value.trim();
              catList.querySelector('[aria-current="true"] span').textContent = cat.name;
            } catch (err) {
              fail(err);
            }
          },
        }, 'Lưu hạng mục'), catSaved)));

  // Danh sách đề cử
  const list = h('div', null, cat.nominees.map((n) => nomineeRow(cat, n, updateCount)));
  const listCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' },
      h('h2', null, 'Đề cử'),
      h('span', { class: 'card-meta' }, 'Ảnh nên là ảnh dọc tỉ lệ 4:5 — ảnh khác tỉ lệ sẽ tự cắt vào giữa')),
    list);

  // Thêm đề cử
  const newName = h('input', { class: 'input', type: 'text', maxLength: 200, placeholder: 'Tên đề cử mới', required: true });
  const newDesc = h('textarea', { class: 'input', maxLength: 2000, placeholder: 'Mô tả (không bắt buộc)' });
  const addCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Thêm đề cử')),
    h('form', {
      class: 'nom-fields',
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          const result = await api('POST', '/api/admin/nominees', { categoryId: cat.id, name: newName.value, description: newDesc.value });
          const nominee = { id: result.id, name: newName.value.trim(), description: newDesc.value.trim(), image: null };
          cat.nominees.push(nominee);
          list.append(nomineeRow(cat, nominee, updateCount));
          updateCount();
          newName.value = '';
          newDesc.value = '';
          toast('Đã thêm đề cử.', 'ok');
        } catch (err) {
          fail(err);
        }
      },
    }, newName, newDesc, h('div', { class: 'nom-actions' }, h('button', { type: 'submit', class: 'btn btn-small btn-solid' }, 'Thêm đề cử'))));

  panel.replaceChildren(h('div', { class: 'editor' }, catList, h('div', null, catForm, listCard, addCard)));
}

/* ------------------------------------------------------------ tài khoản */

async function copyText(text, sourceElement) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Trang chạy qua http thường (không phải https) thì trình duyệt chặn clipboard API.
    const range = document.createRange();
    range.selectNodeContents(sourceElement);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    if (!document.execCommand('copy')) return toast('Hãy bôi đen và sao chép thủ công.', 'warn');
  }
  toast('Đã sao chép.', 'ok');
}

function credentialsBox() {
  if (!lastCredentials) return null;
  const { created, skipped } = lastCredentials;
  const text = created.map((c) => `${c.username} / ${c.password}`).join('\n');
  const pre = h('pre', null, text);
  return h('section', { class: 'creds' },
    h('h3', null, created.length ? `Thông tin đăng nhập (${created.length} tài khoản)` : 'Không tạo được tài khoản nào'),
    created.length > 0 && h('p', null, 'Định dạng: tên đăng nhập / mật khẩu. Mật khẩu chỉ hiện một lần — hãy sao chép và gửi cho từng người ngay bây giờ.'),
    created.length > 0 && pre,
    skipped && skipped.length > 0 && h('p', { class: 'creds-skipped' },
      `Bỏ qua ${skipped.length} dòng: ` + skipped.map((s) => `${s.username || '(trống)'} — ${s.reason}`).join(' · ')),
    h('div', { class: 'nom-actions' },
      created.length > 0 && h('button', { type: 'button', class: 'btn btn-small btn-solid', onclick: () => copyText(text, pre) }, 'Sao chép'),
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => { lastCredentials = null; openTab('tai-khoan'); } }, 'Ẩn')));
}

async function renderUsers(token) {
  const { users } = await api('GET', '/api/admin/users');
  if (token !== renderToken) return;
  // Quản trị viên lên đầu, còn lại xếp tự nhiên: user2 trước user10.
  const collator = new Intl.Collator('vi', { numeric: true });
  users.sort((a, b) => (b.role === 'admin') - (a.role === 'admin') || collator.compare(a.username, b.username));

  const createForm = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const f = event.currentTarget.elements;
      try {
        const result = await api('POST', '/api/admin/users', {
          username: f.username.value, displayName: f.displayName.value, password: f.password.value, role: f.role.value,
        });
        lastCredentials = { created: result.created, skipped: [] };
        openTab('tai-khoan');
      } catch (err) {
        fail(err);
      }
    },
  },
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', null, 'Tên đăng nhập'),
        h('input', { name: 'username', type: 'text', required: true, autocapitalize: 'none', spellcheck: false, placeholder: 'vd: minh.nd', autocomplete: 'off' })),
      h('label', { class: 'field' }, h('span', null, 'Tên hiển thị'),
        h('input', { name: 'displayName', type: 'text', maxLength: 80, placeholder: 'vd: Minh', autocomplete: 'off' })),
      h('label', { class: 'field' }, h('span', null, 'Mật khẩu'),
        h('input', { name: 'password', type: 'text', placeholder: 'Để trống = tự sinh', autocomplete: 'off' })),
      h('label', { class: 'field' }, h('span', null, 'Loại'),
        h('select', { name: 'role' }, h('option', { value: 'user' }, 'Người bình chọn'), h('option', { value: 'admin' }, 'Quản trị viên')))),
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn btn-small btn-solid' }, 'Tạo tài khoản')));

  const bulkInput = h('textarea', { class: 'input', rows: 6, placeholder: 'minh.nd, Minh\nhoa.dinh, Hoà Đình\nchen' });
  const bulkForm = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const list = bulkInput.value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
        const comma = line.indexOf(',');
        return comma === -1
          ? { username: line, displayName: '' }
          : { username: line.slice(0, comma).trim(), displayName: line.slice(comma + 1).trim() };
      });
      if (list.length === 0) return toast('Nhập ít nhất một dòng.', 'warn');
      try {
        lastCredentials = await api('POST', '/api/admin/users/bulk', { users: list });
        openTab('tai-khoan');
      } catch (err) {
        fail(err);
      }
    },
  },
    h('label', { class: 'field' }, h('span', null, 'Mỗi dòng: tên đăng nhập, tên hiển thị (không bắt buộc)'), bulkInput),
    h('div', { class: 'form-actions' },
      h('button', { type: 'submit', class: 'btn btn-small btn-solid' }, 'Tạo hàng loạt'),
      h('span', { class: 'panel-note' }, 'Mật khẩu được sinh tự động cho từng tài khoản.')));

  // Form sửa nằm ngay trong dòng của tài khoản: tên đăng nhập, tên hiển thị, mật khẩu mới.
  function editRow(u) {
    const isMe = u.id === me.id;
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const form = h('form', {
      class: 'user-edit',
      onsubmit: async (event) => {
        event.preventDefault();
        const f = event.currentTarget.elements;
        error.hidden = true;
        try {
          const username = f.username.value.trim().toLowerCase();
          const displayName = f.displayName.value.trim();
          if (username !== u.username || displayName !== (u.displayName || '')) {
            await api('PUT', `/api/admin/users/${u.id}`, { username, displayName });
            if (isMe) { me.username = username; me.displayName = displayName; renderUserArea(); }
          }
          if (!isMe && f.password.value) {
            const result = await api('POST', `/api/admin/users/${u.id}/password`, { password: f.password.value });
            lastCredentials = { created: result.created, skipped: [] };
          }
          editingUserId = null;
          toast('Đã lưu tài khoản.', 'ok');
          openTab('tai-khoan');
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
        }
      },
    },
      h('div', { class: 'form-grid' },
        h('label', { class: 'field' }, h('span', null, 'Tên đăng nhập'),
          h('input', { name: 'username', type: 'text', required: true, value: u.username, autocapitalize: 'none', spellcheck: false, autocomplete: 'off' })),
        h('label', { class: 'field' }, h('span', null, 'Tên hiển thị'),
          h('input', { name: 'displayName', type: 'text', maxLength: 80, value: u.displayName || '', autocomplete: 'off' })),
        isMe
          ? h('p', { class: 'panel-note' }, 'Mật khẩu của chính bạn đổi ở tab Cài đặt.')
          : h('label', { class: 'field' }, h('span', null, 'Mật khẩu mới'),
            h('input', { name: 'password', type: 'text', minLength: 6, placeholder: 'Để trống = giữ nguyên', autocomplete: 'off' }))),
      error,
      h('div', { class: 'form-actions' },
        h('button', { type: 'submit', class: 'btn btn-small btn-solid' }, 'Lưu'),
        !isMe && h('button', {
          type: 'button', class: 'btn btn-small',
          onclick: async () => {
            if (!confirm(`Tạo mật khẩu ngẫu nhiên cho “${u.username}”?\nMật khẩu cũ sẽ không dùng được nữa.`)) return;
            try {
              const result = await api('POST', `/api/admin/users/${u.id}/password`, {});
              lastCredentials = { created: result.created, skipped: [] };
              editingUserId = null;
              openTab('tai-khoan');
            } catch (err) {
              fail(err);
            }
          },
        }, 'Tạo mật khẩu ngẫu nhiên'),
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => { editingUserId = null; openTab('tai-khoan'); } }, 'Huỷ'),
        !isMe && h('span', { class: 'panel-note' }, 'Đặt mật khẩu mới sẽ đăng xuất tài khoản này và mời họ đổi lại khi đăng nhập.')));
    return h('tr', { class: 'is-editing' }, h('td', { colSpan: 7 }, form));
  }

  const rows = users.map((u) => (u.id === editingUserId ? editRow(u) : h('tr', null,
    h('td', null, u.username),
    h('td', null, u.displayName || '—'),
    h('td', null, h('span', { class: `badge${u.role === 'admin' ? ' badge-admin' : ''}` }, u.role === 'admin' ? 'Quản trị' : 'Bình chọn')),
    h('td', null, u.mustChangePassword
      ? h('span', { class: 'badge badge-warn', title: 'Vẫn dùng mật khẩu do file hoặc quản trị viên đặt' }, 'Mặc định')
      : h('span', { class: 'panel-note' }, 'Đã tự đặt')),
    h('td', { class: 'num' }, u.role === 'admin' ? '—' : String(u.votes)),
    h('td', null, formatTime(u.createdAt)),
    h('td', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => { editingUserId = u.id; openTab('tai-khoan'); } }, 'Sửa'),
      u.id !== me.id && h('button', {
        type: 'button', class: 'btn btn-small btn-danger',
        onclick: async () => {
          if (!confirm(`Xoá tài khoản “${u.username}”?\nCác phiếu của tài khoản này cũng bị xoá.`)) return;
          try {
            await api('DELETE', `/api/admin/users/${u.id}`);
            toast('Đã xoá tài khoản.');
            openTab('tai-khoan');
          } catch (err) {
            fail(err);
          }
        },
      }, 'Xoá')))));

  const pending = users.filter((u) => u.mustChangePassword).length;
  const syncCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', null, 'Đồng bộ từ file')),
    h('div', { class: 'switch-row' },
      h('p', null, 'Tạo các tài khoản mới vừa thêm vào seed/users.json (kể cả khi tăng số tài khoản khách) mà không cần khởi động lại máy chủ. ',
        'Tài khoản đã tạo, đã đổi tên hoặc đã xoá sẽ không bị tạo lại hay ghi đè.'),
      h('button', {
        type: 'button', class: 'btn btn-small',
        onclick: async () => {
          try {
            const result = await api('POST', '/api/admin/users/sync', {});
            if (result.created.length === 0 && result.skipped.length === 0) return toast('Không có tài khoản mới trong file.');
            lastCredentials = result;
            openTab('tai-khoan');
          } catch (err) {
            fail(err);
          }
        },
      }, 'Đồng bộ')));

  panel.replaceChildren(
    credentialsBox(),
    h('div', { class: 'split' },
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Tạo tài khoản')), createForm),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Tạo nhanh nhiều tài khoản')), bulkForm)),
    h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, 'Danh sách tài khoản'),
        h('span', { class: 'card-meta' }, `${users.length} tài khoản · ${pending} còn dùng mật khẩu mặc định`)),
      h('div', { class: 'table-wrap' },
        h('table', { class: 'table' },
          h('thead', null, h('tr', null,
            h('th', null, 'Tên đăng nhập'), h('th', null, 'Tên hiển thị'), h('th', null, 'Loại'), h('th', null, 'Mật khẩu'),
            h('th', { class: 'num' }, 'Số phiếu đã bầu'), h('th', null, 'Ngày tạo'), h('th', null, ''))),
          h('tbody', null, rows)))),
    syncCard);
}

/* -------------------------------------------------------------- cài đặt */

async function renderSettings(token) {
  await refreshState();
  if (token !== renderToken) return;

  const passwordError = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const passwordForm = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      passwordError.hidden = true;
      try {
        await api('POST', '/api/password', { current: form.elements.current.value, next: form.elements.next.value });
        form.reset();
        toast('Đã đổi mật khẩu quản trị.', 'ok');
      } catch (err) {
        passwordError.textContent = err.message;
        passwordError.hidden = false;
      }
    },
  },
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', null, 'Mật khẩu hiện tại'),
        h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
      h('label', { class: 'field' }, h('span', null, 'Mật khẩu mới (ít nhất 6 ký tự)'),
        h('input', { name: 'next', type: 'password', autocomplete: 'new-password', minLength: 6, required: true }))),
    passwordError,
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn btn-small btn-solid' }, 'Đổi mật khẩu')));

  panel.replaceChildren(
    h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, 'Cổng bình chọn')),
      h('div', { class: 'switch-row' },
        h('div', null,
          h('p', { class: `status-pill${votingOpen ? '' : ' is-closed'}` }, votingOpen ? 'Đang mở' : 'Đã đóng'),
          h('p', null, votingOpen
            ? 'Người dùng đang có thể bình chọn. Đóng cổng để chốt kết quả.'
            : 'Người dùng chỉ xem được đề cử, không thể bầu thêm phiếu.')),
        h('button', {
          type: 'button', class: `btn btn-small${votingOpen ? '' : ' btn-solid'}`,
          onclick: async () => {
            if (votingOpen && !confirm('Đóng cổng bình chọn?\nNgười dùng sẽ không bình chọn được nữa cho đến khi bạn mở lại.')) return;
            try {
              await api('PUT', '/api/admin/settings', { votingOpen: !votingOpen });
              toast(votingOpen ? 'Đã đóng cổng bình chọn.' : 'Đã mở cổng bình chọn.', 'ok');
              openTab('cai-dat');
            } catch (err) {
              fail(err);
            }
          },
        }, votingOpen ? 'Đóng cổng bình chọn' : 'Mở cổng bình chọn'))),

    h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, `Mật khẩu của ${me.username}`)),
      passwordForm),

    h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', null, 'Xoá toàn bộ phiếu')),
      h('div', { class: 'switch-row' },
        h('p', null, 'Dùng sau khi chạy thử để đưa số phiếu về 0. Tài khoản và đề cử được giữ nguyên. Không thể hoàn tác.'),
        h('button', {
          type: 'button', class: 'btn btn-small btn-danger',
          onclick: async () => {
            const answer = prompt('Thao tác này xoá TẤT CẢ phiếu bình chọn và không thể hoàn tác.\nGõ XOA để xác nhận:');
            if (answer === null) return;
            if (answer.trim().toUpperCase() !== 'XOA') return toast('Chưa xoá: bạn cần gõ đúng XOA.', 'warn');
            try {
              const result = await api('POST', '/api/admin/votes/reset', { confirm: 'XOA' });
              toast(`Đã xoá ${result.deleted} phiếu.`, 'ok');
            } catch (err) {
              fail(err);
            }
          },
        }, 'Xoá toàn bộ phiếu'))));
}

start();
