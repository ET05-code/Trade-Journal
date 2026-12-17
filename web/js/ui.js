// DOM helpers, formatting, dialogs.

class Safe {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}

const escapeText = (v) =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const render = (v) => {
  if (v instanceof Safe) return v.value;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === null || v === undefined || v === false) return '';
  return escapeText(v);
};

/** Tagged template that escapes everything interpolated into it. */
export const html = (strings, ...values) =>
  new Safe(strings.reduce((out, part, i) => out + part + (i < values.length ? render(values[i]) : ''), ''));

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const mount = (element, content) => { element.innerHTML = render(content); };

// ---------- formatting ----------

let currency = 'USD';
export function setCurrency(code) { currency = code || 'USD'; }
const locale = () => (currency === 'INR' ? 'en-IN' : 'en-US');

export function money(value, { signed = false, compact = false } = {}) {
  if (value === null || value === undefined) return '—';
  const whole = compact && Math.abs(value) >= 1000;
  const text = new Intl.NumberFormat(locale(), {
    style: 'currency', currency,
    notation: whole ? 'compact' : 'standard',
    minimumFractionDigits: compact ? 0 : 2,
    maximumFractionDigits: whole ? 1 : compact && Math.abs(value) >= 10 ? 0 : 2,
  }).format(Math.abs(value));
  const rounded = Math.round(value * 100);
  return (rounded < 0 ? '−' : signed && rounded > 0 ? '+' : '') + text;
}

export const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
export const pct = (v, digits = 0) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(digits).replace('-', '−')}%`);
export const ratio = (v) => (v === null || v === undefined ? '—' : v === Infinity ? '∞' : v.toFixed(2));
export const rText = (v) =>
  v === null || v === undefined ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}R`;
export const number = (v) =>
  v === null || v === undefined ? '—' : new Intl.NumberFormat(locale(), { maximumFractionDigits: 6 }).format(v);

export function dayText(day, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!day) return '—';
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

export function duration(mins) {
  if (mins === null || mins === undefined) return '—';
  if (mins < 60) return `${Math.round(mins)} min`;
  if (mins < 1440) return `${Math.floor(mins / 60)} h ${Math.round(mins % 60)} min`;
  return `${(mins / 1440).toFixed(1)} days`;
}

// ---------- toast and dialogs ----------

export function toast(message, kind = 'ok') {
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  node.textContent = message;
  $('#toasts').append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 7000 : 3200);
}

/**
 * Open a modal. `onClose` may return false to keep it open.
 * Returns { root, close }.
 */
export function modal(content, { className = '', onClose, label = 'Dialog' } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = `modal ${className}`;
  dialog.setAttribute('aria-label', label);
  mount(dialog, content);
  document.body.append(dialog);

  const close = (force = false) => {
    if (!force && onClose && onClose() === false) return;
    dialog.close();
    dialog.remove();
  };
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  // Close on a click that both starts and ends on the backdrop.
  let downOnBackdrop = false;
  dialog.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === dialog; });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && downOnBackdrop) close();
    else if (e.target.closest('[data-close]')) close();
  });
  dialog.showModal();
  return { root: dialog, close };
}

export function ask(title, body, action = 'Delete') {
  return new Promise((resolve) => {
    let answer = false;
    const box = modal(html`
      <div class="confirm">
        <h2>${title}</h2>
        <p>${body}</p>
        <div class="row end">
          <button class="btn ghost" data-close>Cancel</button>
          <button class="btn danger" data-yes>${action}</button>
        </div>
      </div>`, { className: 'small', label: title, onClose: () => { resolve(answer); } });
    $('[data-yes]', box.root).addEventListener('click', () => { answer = true; box.close(); });
  });
}

/** Full-screen chart viewer with arrow-key navigation. */
export function lightbox(items, start = 0) {
  let index = start;
  const box = modal(html`
    <figure>
      <img alt="">
      <figcaption></figcaption>
    </figure>
    <button class="nav prev" aria-label="Previous chart">‹</button>
    <button class="nav next" aria-label="Next chart">›</button>
    <button class="nav shut" data-close aria-label="Close">×</button>`, { className: 'lightbox', label: 'Chart viewer' });
  const show = (step) => {
    index = (index + step + items.length) % items.length;
    $('img', box.root).src = items[index].src;
    $('img', box.root).alt = items[index].caption;
    $('figcaption', box.root).textContent = `${items[index].caption}   ${index + 1} / ${items.length}`;
  };
  show(0);
  $('.prev', box.root).addEventListener('click', () => show(-1));
  $('.next', box.root).addEventListener('click', () => show(1));
  box.root.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(-1);
    if (e.key === 'ArrowRight') show(1);
  });
}
