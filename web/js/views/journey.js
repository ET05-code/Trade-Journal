// The long view: every month, milestone and lesson so far.
import { summarize, dailySeries } from '../core.js';
import { equityChart, draw } from '../charts.js';
import { html, mount, money, tone, pct, ratio, rText, dayText } from '../ui.js';
import { openingBalance } from './dashboard.js';

function milestones(closed, days, s) {
  const out = [['First trade', dayText(closed[0].day), `${closed[0].symbol} ${money(closed[0].net, { signed: true })}`]];
  if (s.bestDay?.net > 0) out.push(['Best day', money(s.bestDay.net, { signed: true }), dayText(s.bestDay.day)]);
  const bestTrade = closed.reduce((a, b) => (b.net > a.net ? b : a));
  if (bestTrade.net > 0) out.push(['Best trade', money(bestTrade.net, { signed: true }), `${bestTrade.symbol} on ${dayText(bestTrade.day)}`]);
  let run = 0, longest = 0, until = '';
  for (const d of days) {
    run = d.net > 0 ? run + 1 : 0;
    if (run > longest) { longest = run; until = d.day; }
  }
  if (longest) out.push(['Longest green run', `${longest} ${longest === 1 ? 'day' : 'days'}`, `ending ${dayText(until)}`]);
  let total = 0, peak = 0, peakDay = '';
  for (const d of days) {
    total += d.net;
    if (total > peak) { peak = total; peakDay = d.day; }
  }
  if (peak > 0) {
    out.push(['Equity high', money(peak, { signed: true }), dayText(peakDay)]);
    if (peak - total > 0.005) out.push(['Below that high', money(total - peak), 'where you stand today']);
  }
  return out;
}

export default function journey(host, app) {
  const trades = app.trades;
  const closed = trades.filter((t) => t.closed);
  const lessons = Object.entries(app.notes).filter(([, n]) => n.lesson).sort((a, b) => b[0].localeCompare(a[0]));
  if (!closed.length) {
    mount(host, html`<section class="panel"><p class="empty-note">Your journey starts with your first closed trade.</p></section>`);
    return;
  }
  const s = summarize(trades);
  const days = dailySeries(closed);
  const opening = openingBalance(app);
  const months = [...new Set(closed.map((t) => t.day.slice(0, 7)))].sort();
  let balance = opening || 0;
  const rows = months.map((key) => {
    const m = summarize(closed.filter((t) => t.day.startsWith(key)));
    const start = balance;
    balance += m.net;
    return { key, ...m, start, end: balance };
  });
  const target = app.settings.goals.monthlyTarget;
  const green = rows.filter((r) => r.net > 0).length;

  mount(host, html`
    <section class="journey-head">
      <p>Since ${dayText(closed[0].day)} you have traded on <b>${days.length}</b> days and taken
        <b>${s.count}</b> trades.</p>
      <strong class="${tone(s.net)}">${money(s.net, { signed: true })}</strong>
      <p><b>${green}</b> of <b>${rows.length}</b> months finished green${opening
        ? html`, taking the account from ${money(opening)} to ${money(opening + s.net)}` : ''}.</p>
    </section>
    <section class="panel"><header><h2>${opening ? 'Account balance' : 'Cumulative P&L'}, all time</h2></header>
      <div class="chart" id="journey-equity"></div></section>
    <section class="milestones">${milestones(closed, days, s).map(([label, value, detail]) => html`
      <div><span>${label}</span><strong>${value}</strong><em>${detail}</em></div>`)}</section>
    <section class="panel"><header><h2>Month by month</h2></header>
      <div class="scroll"><table class="months">
        <thead><tr><th>Month</th><th class="num">Net P&L</th>
          ${opening ? html`<th class="num">Return</th><th class="num">End balance</th>` : ''}
          <th class="num">Trades</th><th class="num">Win rate</th><th class="num">Profit factor</th>
          <th class="num">Total R</th><th class="num">Plan followed</th>
          ${target ? html`<th class="num">Of target</th>` : ''}</tr></thead>
        <tbody>${[...rows].reverse().map((r) => html`
          <tr><th scope="row">${dayText(`${r.key}-01`, { month: 'long', year: 'numeric' })}</th>
            <td class="num ${tone(r.net)}">${money(r.net, { signed: true })}</td>
            ${opening ? html`<td class="num ${tone(r.net)}">${r.start > 0 ? pct(r.net / r.start, 2) : '—'}</td>
              <td class="num">${money(r.end)}</td>` : ''}
            <td class="num">${r.count}</td><td class="num">${pct(r.winRate)}</td>
            <td class="num">${ratio(r.profitFactor)}</td><td class="num">${rText(r.totalR)}</td>
            <td class="num">${pct(r.planRate)}</td>
            ${target ? html`<td class="num">${pct(r.net / target)}</td>` : ''}</tr>`)}
        </tbody>
      </table></div></section>
    <section class="panel"><header><h2>Lessons you wrote down</h2></header>
      ${lessons.length ? html`<ol class="lessons">${lessons.map(([day, n]) => html`
        <li><button class="btn link" data-day="${day}">${dayText(day)}</button><p>${n.lesson}</p></li>`)}</ol>`
        : html`<p class="empty-note">Open a day in the calendar and write one lesson. They collect here.</p>`}
    </section>`);

  draw(host, '#journey-equity', (el) => {
    let running = opening || 0;
    equityChart(el, days.map((d) => ({ day: d.day, value: (running += d.net), change: d.net })),
      { base: opening || 0, height: 320 });
  });
  host.querySelector('.lessons')?.addEventListener('click', (e) => {
    const day = e.target.closest('[data-day]');
    if (day) app.openDay(day.dataset.day);
  });
}
