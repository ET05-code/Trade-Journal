import { html, mount, $, money, tone, dayText, lightbox } from '../ui.js';

const PAGE = 60;
let shown = PAGE;

export default function gallery(host, app) {
  const items = [...app.trades].reverse().flatMap((t) => t.charts.map((c) => ({ t, c, src: `/charts/${c.file}` })));
  if (!items.length) {
    mount(host, html`<section class="panel"><p class="empty-note">Screenshots you attach to trades appear here.
      In the trade form, copy your chart and press Ctrl+V.</p></section>`);
    return;
  }
  mount(host, html`
    <div class="gallery">${items.slice(0, shown).map(({ t, c, src }, i) => html`
      <figure>
        <button class="thumb" data-view="${i}" aria-label="View ${t.symbol} chart from ${dayText(t.entryDay)}">
          <img loading="lazy" src="${src}" alt="${t.symbol} ${c.label || 'chart'}"></button>
        <figcaption>
          <button class="btn link" data-open="${t.id}">${t.symbol} · ${dayText(t.entryDay, { day: 'numeric', month: 'short' })}</button>
          <span>${c.label || ''}</span>
          <strong class="${tone(t.net)}">${t.closed ? money(t.net, { signed: true }) : 'Open'}</strong>
        </figcaption>
      </figure>`)}
    </div>
    ${items.length > shown ? html`<button class="btn ghost more">Show more</button>` : ''}`);

  $('.gallery', host).addEventListener('click', (e) => {
    const view = e.target.closest('[data-view]');
    const open = e.target.closest('[data-open]');
    if (view) {
      lightbox(items.map(({ t, c, src }) => ({
        src, caption: `${t.symbol} ${t.direction} · ${dayText(t.entryDay)} ${c.label ? `· ${c.label}` : ''}`,
      })), +view.dataset.view);
    }
    if (open) app.openTrade(+open.dataset.open);
  });
  $('.more', host)?.addEventListener('click', () => { shown += PAGE; app.render(); });
}
