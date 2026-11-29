'use strict';
/* Tiện ích dùng chung cho trang bình chọn và trang quản trị. */

const $ = (selector, root = document) => root.querySelector(selector);

/** Tạo phần tử DOM: h('div', { class: 'x', onclick: fn }, 'text', child) */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key in el && key !== 'list' && key !== 'form') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function api(method, url, body) {
  const options = { method, headers: {}, credentials: 'same-origin' };
  if (method !== 'GET') {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body || {});
  }
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new ApiError(0, 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
  }
  let data = null;
  try {
    data = await response.json();
  } catch { /* phản hồi không phải JSON */ }
  if (!response.ok) throw new ApiError(response.status, (data && data.error) || `Lỗi ${response.status}`);
  return data;
}

let toastTimer = null;
function toast(message, kind = 'info') {
  let box = $('#toast');
  if (!box) {
    box = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  box.textContent = message;
  box.className = `toast toast-${kind} is-visible`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('is-visible'), 3200);
}

const pad2 = (n) => String(n).padStart(2, '0');

function initials(name) {
  const words = String(name).replace(/\(.*?\)/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? [...words[0]].slice(0, 2) : [[...words[0]][0], [...words[words.length - 1]][0]];
  return letters.join('').toUpperCase();
}

/** Khung ảnh đề cử (tỉ lệ 4:5). Chưa có ảnh thì hiện ảnh nền mặc định với chữ viết tắt. */
function portrait(nominee) {
  if (nominee.image) {
    return h('div', { class: 'portrait' }, h('img', { src: nominee.image, alt: nominee.name, loading: 'lazy' }));
  }
  return h('div', { class: `portrait portrait-empty tone-${nominee.id % 6}`, 'aria-hidden': 'true' },
    h('span', { class: 'portrait-initials' }, initials(nominee.name)),
    h('span', { class: 'portrait-mark' }, 'TAOChoice 2025'));
}

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Mở <dialog>, đóng khi bấm ra ngoài nền mờ. */
function openDialog(dialog) {
  if (!dialog.dataset.wired) {
    dialog.dataset.wired = '1';
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
  if (!dialog.open) dialog.showModal();
}
