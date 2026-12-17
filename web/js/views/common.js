// Pieces shared between pages.
import { sessionWindow, breakdown, toWall, OFF_SESSION } from '../core.js';
import { html, money, tone, rText, dayText } from '../ui.js';

export const kpi = (label, value, sub = '', className = '') => html`
  <div class="kpi"><span>${label}</span><strong class="${className}">${value}</strong>${sub ? html`<em>${sub}</em>` : ''}</div>`;

export function tradeRows(app, trades) {
  return html`
    <div class="scroll"><table class="trades">
      <thead><tr><th>Date</th><th>Symbol</th><th>Side</th><th>Session</th><th>Setup</th>
        <th class="num">R</th><th class="num">Net P&L</th><th class="num">Charts</th></tr></thead>
      <tbody>${trades.map((t) => html`
        <tr data-trade="${t.id}" tabindex="0">
          <td>${dayText(t.entryDay, { day: '2-digit', month: 'short', year: '2-digit' })}
            <em>${toWall(t.entry_time, app.tz).slice(11)}</em></td>
          <th scope="row">${t.symbol}</th>
          <td><span class="side ${t.direction}">${t.direction}</span></td>
          <td>${t.sessionName}</td>
          <td>${t.setup || '—'}</td>
          <td class="num ${tone(t.r)}">${rText(t.r)}</td>
          <td class="num ${tone(t.net)}">${t.closed ? money(t.net, { signed: true }) : html`<span class="open-tag">Open</span>`}</td>
          <td class="num">${t.charts.length || ''}</td>
        </tr>`)}
      </tbody>
    </table></div>`;
}

/** Open a trade when its row is clicked or activated from the keyboard. */
export function wireRows(root, app) {
  const open = (e) => {
    const row = e.target.closest('[data-trade]');
    if (row) app.openTrade(+row.dataset.trade);
  };
  root.addEventListener('click', open);
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(e); });
}

/** A 24 hour ruler showing when each session runs, and what it earned you. */
export function sessionTape(app, trades) {
  const stats = new Map(breakdown(trades, (t) => t.sessionName).map((g) => [g.key, g]));
  const now = toWall(Date.now(), app.tz).slice(11).split(':').map(Number);
  const nowAt = ((now[0] * 60 + now[1]) / 1440) * 100;
  const span = (from, to) => html`<i style="left:${(from / 14.4).toFixed(2)}%;width:${((to - from) / 14.4).toFixed(2)}%"></i>`;
  // Listed in the order the trading day unfolds: Asia, then London, then New York.
  const sessions = [...app.settings.sessions].reverse();
  const rows = sessions.map((s) => {
    let window = null;
    try { window = sessionWindow(s, app.today, app.tz); } catch { /* bad time zone in settings */ }
    return { name: s.name, window };
  });
  if (stats.has(OFF_SESSION)) rows.push({ name: OFF_SESSION, window: null });

  return html`
    <div class="tape">
      ${rows.map(({ name, window }) => {
        const g = stats.get(name);
        const { start, end } = window || {};
        return html`
          <div class="tape-row">
            <div class="tape-name"><strong>${name}</strong>
              <em>${window ? `${clock(start)} to ${clock(end)}` : 'Outside the sessions'}</em></div>
            <div class="tape-track">
              ${window ? (start <= end ? span(start, end) : [span(start, 1440), span(0, end)]) : ''}
              <b style="left:${nowAt.toFixed(2)}%"></b>
            </div>
            <div class="tape-stat">
              <strong class="${tone(g?.net)}">${g ? money(g.net, { signed: true }) : '—'}</strong>
              <em>${g ? `${g.count} ${g.count === 1 ? 'trade' : 'trades'} · ${g.winRate === null ? '—' : `${Math.round(g.winRate * 100)}% win`}` : 'No trades'}</em>
            </div>
          </div>`;
      })}
      <div class="tape-row hours" aria-hidden="true"><div></div>
        <div class="tape-hours"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div><div></div></div>
    </div>`;
}

const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
