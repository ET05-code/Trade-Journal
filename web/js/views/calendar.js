import { addDays, weekdayIndex, summarize } from '../core.js';
import { html, mount, $, money, tone, dayText, pct } from '../ui.js';

let month = '';

const shift = (value, n) => {
  const [y, m] = value.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

export default function calendar(host, app) {
  month ||= app.today.slice(0, 7);
  const trades = app.trades;
  const byDay = new Map();
  for (const t of trades) {
    if (!byDay.has(t.day)) byDay.set(t.day, []);
    byDay.get(t.day).push(t);
  }
  const first = `${month}-01`;
  const end = addDays(`${shift(month, 1)}-01`, -1);
  const gridStart = addDays(first, -weekdayIndex(first));
  const weeks = [];
  for (let day = gridStart; day <= end; day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
  }
  const inMonth = trades.filter((t) => t.day.startsWith(month));
  const s = summarize(inMonth);
  const scale = Math.max(1, ...[...byDay].filter(([d]) => d.startsWith(month))
    .map(([, list]) => Math.abs(summarize(list).net)));

  const cell = (day) => {
    if (!day.startsWith(month)) return html`<div class="day other"></div>`;
    const list = byDay.get(day) || [];
    const st = summarize(list);
    const note = app.notes[day];
    const strength = st.count ? 0.14 + 0.3 * (Math.abs(st.net) / scale) : 0;
    const label = `${dayText(day)}: ${st.count ? `${money(st.net, { signed: true })}, ${st.count} trades` : 'no closed trades'}${note ? ', has journal note' : ''}`;
    return html`<button class="day ${st.count ? tone(st.net) : ''} ${day === app.today ? 'today' : ''}"
      data-day="${day}" aria-label="${label}" style="--strength:${(strength * 100).toFixed(0)}%">
      <span class="date">${Number(day.slice(8))}</span>
      ${note ? html`<span class="note-dot" title="Journal note"></span>` : ''}
      ${st.count ? html`<strong>${money(st.net, { signed: true, compact: true })}</strong>
        <em>${st.count} ${st.count === 1 ? 'trade' : 'trades'}</em>`
        : st.open ? html`<em>${st.open} open</em>` : ''}
    </button>`;
  };

  mount(host, html`
    <section class="panel">
      <div class="toolbar">
        <div class="month-nav">
          <button class="icon-btn" data-step="-1" aria-label="Previous month">‹</button>
          <h2>${dayText(first, { month: 'long', year: 'numeric' })}</h2>
          <button class="icon-btn" data-step="1" aria-label="Next month">›</button>
          <button class="btn link" data-today>This month</button>
        </div>
        <span class="spacer"></span>
        <p class="totals">net <b class="${tone(s.net)}">${money(s.net, { signed: true })}</b> ·
          <b>${s.greenDays}</b> green · <b>${s.redDays}</b> red · win rate <b>${pct(s.winRate)}</b></p>
      </div>
      <div class="scroll">
        <div class="calendar">
          ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Week'].map((d) => html`<div class="dow">${d}</div>`)}
          ${weeks.map((week) => {
            const list = week.filter((d) => d.startsWith(month)).flatMap((d) => byDay.get(d) || []);
            const w = summarize(list);
            return html`${week.map(cell)}
              <div class="week-total">
                <strong class="${tone(w.net)}">${w.count ? money(w.net, { signed: true, compact: true }) : '—'}</strong>
                <em>${w.count} ${w.count === 1 ? 'trade' : 'trades'}</em>
              </div>`;
          })}
        </div>
      </div>
      <p class="hint">Click any day to see its trades and write your daily journal.</p>
    </section>`);

  host.firstElementChild.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]');
    const day = e.target.closest('[data-day]');
    if (step) { month = shift(month, +step.dataset.step); app.render(); }
    else if (e.target.closest('[data-today]')) { month = app.today.slice(0, 7); app.render(); }
    else if (day) app.openDay(day.dataset.day);
  });
}
