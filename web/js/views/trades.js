import { summarize, toCSV } from '../core.js';
import { html, mount, $, money, tone, pct, rText } from '../ui.js';
import { tradeRows, wireRows } from './common.js';
import { openImport } from './import.js';

const PAGE = 100;
let search = '';
let sort = 'newest';
let shown = PAGE;

const SORTS = {
  newest: ['Newest first', (a, b) => b.entry_time.localeCompare(a.entry_time)],
  oldest: ['Oldest first', (a, b) => a.entry_time.localeCompare(b.entry_time)],
  best: ['Biggest win', (a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity)],
  worst: ['Biggest loss', (a, b) => (a.net ?? Infinity) - (b.net ?? Infinity)],
  r: ['Highest R', (a, b) => (b.r ?? -Infinity) - (a.r ?? -Infinity)],
};

export function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function trades(host, app) {
  mount(host, html`
    <section class="panel">
      <div class="toolbar">
        <input type="search" placeholder="Search symbol, setup, notes, mistakes" value="${search}" aria-label="Search trades">
        <select aria-label="Sort">${Object.entries(SORTS).map(([key, [label]]) =>
          html`<option value="${key}" ${key === sort ? 'selected' : ''}>${label}</option>`)}</select>
        <span class="spacer"></span>
        <button class="btn ghost" data-import>Import CSV</button>
        <button class="btn ghost" data-export>Export CSV</button>
      </div>
      <p class="totals"></p>
      <div class="list"></div>
    </section>`);

  let visible = [];
  const list = () => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    visible = app.trades.filter((t) => {
      const text = [t.symbol, t.setup, t.notes, t.emotion, t.sessionName, ...(t.mistakes || [])].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    }).sort(SORTS[sort][1]);
    const s = summarize([...visible].sort((a, b) => a.closedAt.localeCompare(b.closedAt)));
    mount($('.totals', host), html`<b>${visible.length}</b> ${visible.length === 1 ? 'trade' : 'trades'} ·
      net <b class="${tone(s.net)}">${money(s.net, { signed: true })}</b> · win rate <b>${pct(s.winRate)}</b> ·
      total <b class="${tone(s.totalR)}">${rText(s.totalR)}</b>`);
    mount($('.list', host), visible.length
      ? html`${tradeRows(app, visible.slice(0, shown))}
        ${visible.length > shown ? html`<button class="btn ghost more">Show more</button>` : ''}`
      : html`<p class="empty-note">${app.all.length ? 'No trades match. Try clearing the filters.' : 'No trades yet. Press N to log one.'}</p>`);
  };

  $('input[type=search]', host).addEventListener('input', (e) => { search = e.target.value; shown = PAGE; list(); });
  $('select', host).addEventListener('change', (e) => { sort = e.target.value; list(); });
  $('[data-import]', host).addEventListener('click', () => openImport(app));
  $('[data-export]', host).addEventListener('click', () =>
    download(`trades-${app.today}.csv`, `\uFEFF${toCSV(visible, app.tz)}`, 'text/csv'));
  host.querySelector('.list').addEventListener('click', (e) => {
    if (e.target.closest('.more')) { shown += PAGE; list(); }
  });
  wireRows($('.list', host), app);
  list();
}
