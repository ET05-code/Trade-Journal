import { summarize, dailySeries, breakdown } from '../core.js';
import { equityChart, dailyChart, breakdownTable, draw } from '../charts.js';
import { html, mount, $, money, tone, pct, ratio, rText, dayText, toast } from '../ui.js';
import { kpi, tradeRows, wireRows, sessionTape } from './common.js';
import { openImport } from './import.js';

/** Balance when the visible period began, if the filters allow that to be meaningful. */
export function openingBalance(app) {
  const f = app.activeFilters;
  if (f.symbol || f.session || f.setup || f.direction) return null;
  const accounts = app.settings.accounts.filter((a) => !f.account || a.id === f.account);
  const start = accounts.reduce((total, a) => total + (Number(a.startingBalance) || 0), 0);
  if (!start) return null;
  const ids = new Set(accounts.map((a) => a.id));
  return app.all
    .filter((t) => t.closed && ids.has(t.account) && f.from && t.day < f.from)
    .reduce((total, t) => total + t.net, start);
}

function goals(app) {
  const { monthlyTarget, maxDailyLoss, maxTradesPerDay } = app.settings.goals;
  if (!monthlyTarget && !maxDailyLoss && !maxTradesPerDay) return '';
  const mine = app.all.filter((t) => !app.filters.account || t.account === app.filters.account);
  const today = app.today;
  const month = summarize(mine.filter((t) => t.day.startsWith(today.slice(0, 7)))).net;
  const todayNet = summarize(mine.filter((t) => t.day === today)).net;
  const todayCount = mine.filter((t) => t.entryDay === today).length;
  const meter = (label, used, limit, text, kind) => {
    const share = Math.min(1, Math.max(0, used / limit));
    return html`<div class="goal ${kind}">
      <div><span>${label}</span><strong>${text}</strong></div>
      <div class="meter" role="progressbar" aria-label="${label}" aria-valuenow="${Math.round(share * 100)}" aria-valuemin="0" aria-valuemax="100">
        <i style="width:${share * 100}%"></i></div></div>`;
  };
  return html`<section class="goals">
    ${monthlyTarget ? meter('Monthly target', month, monthlyTarget,
      `${money(month, { signed: true })} of ${money(monthlyTarget)}`, month >= monthlyTarget ? 'met' : '') : ''}
    ${maxDailyLoss ? meter('Daily loss limit', -todayNet, maxDailyLoss,
      `${money(Math.max(0, -todayNet))} of ${money(maxDailyLoss)} used`,
      -todayNet >= maxDailyLoss ? 'breach' : 'limit') : ''}
    ${maxTradesPerDay ? meter('Trades today', todayCount, maxTradesPerDay,
      `${todayCount} of ${maxTradesPerDay}`, todayCount > maxTradesPerDay ? 'breach' : 'limit') : ''}
  </section>`;
}

function welcome(host, app) {
  const account = app.settings.accounts[0];
  mount(host, html`
    <section class="welcome">
      <h2>Start your journal</h2>
      <p>Set your currency and balance, then log your first trade or bring in your broker history.
        Everything is saved on this computer.</p>
      <form class="grid three">
        <label class="field"><span>Account currency</span>
          <select name="currency">${['USD', 'INR', 'EUR', 'GBP', 'AUD', 'JPY'].map((c) =>
            html`<option ${c === app.settings.currency ? 'selected' : ''}>${c}</option>`)}</select></label>
        <label class="field"><span>Starting balance</span>
          <input name="balance" inputmode="decimal" value="${account.startingBalance || ''}" placeholder="10000"></label>
        <div class="field"><span>&nbsp;</span><button class="btn ghost" type="submit">Save</button></div>
      </form>
      <div class="row">
        <button class="btn primary" data-new>Log your first trade</button>
        <button class="btn ghost" data-import>Import a CSV</button>
      </div>
    </section>`);
  $('form', host).addEventListener('submit', (e) => {
    e.preventDefault();
    const accounts = structuredClone(app.settings.accounts);
    accounts[0].startingBalance = Number(e.target.balance.value.replace(/,/g, '')) || 0;
    app.saveSettings({ currency: e.target.currency.value, accounts })
      .then(() => toast('Saved'), (error) => toast(error.message, 'error'));
  });
  $('[data-new]', host).addEventListener('click', () => app.editTrade(null));
  $('[data-import]', host).addEventListener('click', () => openImport(app));
}

export default function dashboard(host, app) {
  if (!app.all.length) return welcome(host, app);
  const trades = app.trades;
  const s = summarize(trades);
  const days = dailySeries(trades);
  const opening = openingBalance(app);
  const recent = [...trades].reverse().slice(0, 8);
  const setups = breakdown(trades, (t) => t.setup || 'No setup').sort((a, b) => b.net - a.net);

  mount(host, html`
    <section class="summary">
      <div class="headline">
        <span>Net P&L</span>
        <strong class="${tone(s.net)}">${money(s.net, { signed: true })}</strong>
        <p>${opening ? html`<b class="${tone(s.net)}">${s.net > 0 ? '+' : ''}${pct(s.net / opening, 2)}</b>
          · balance ${money(opening + s.net)}` : html`${money(s.fees)} paid in fees`}</p>
        <p class="record"><b>${s.wins}</b> ${s.wins === 1 ? 'win' : 'wins'} · <b>${s.losses}</b> ${s.losses === 1 ? 'loss' : 'losses'}${s.breakeven ? html` · <b>${s.breakeven}</b> flat` : ''}${s.open ? html` · <b>${s.open}</b> open` : ''}</p>
      </div>
      <div class="kpis">
        ${kpi('Win rate', pct(s.winRate), `${s.count} closed`)}
        ${kpi('Profit factor', ratio(s.profitFactor), 'gross win ÷ gross loss')}
        ${kpi('Expectancy', money(s.expectancy, { signed: true }), 'per trade', tone(s.expectancy))}
        ${kpi('Average R', rText(s.avgR), s.totalR === null ? '' : `${rText(s.totalR)} total`, tone(s.avgR))}
        ${kpi('Avg win / loss', ratio(s.payoff), `${money(s.avgWin, { compact: true })} / ${money(s.avgLoss, { compact: true })}`)}
        ${kpi('Max drawdown', money(s.maxDrawdown ? -s.maxDrawdown : 0),
          opening && s.maxDrawdown ? `${pct(s.maxDrawdown / (opening + s.peakAtDrawdown), 1)} from peak` : 'peak to trough',
          s.maxDrawdown ? 'down' : '')}
      </div>
    </section>
    ${goals(app)}
    <section class="panel">
      <header><h2>${opening ? 'Account balance' : 'Cumulative P&L'}</h2>
        <p>${days.length ? `${dayText(days[0].day)} to ${dayText(days.at(-1).day)}` : ''}</p></header>
      <div class="chart" id="equity"></div>
    </section>
    <div class="split">
      <section class="panel"><header><h2>Daily P&L</h2><p>${s.greenDays} green, ${s.redDays} red</p></header>
        <div class="chart" id="daily"></div></section>
      <section class="panel"><header><h2>Entry sessions</h2><p>${app.tz.replaceAll('_', ' ')}</p></header>
        ${sessionTape(app, trades)}</section>
    </div>
    <div class="split wide-left">
      <section class="panel"><header><h2>Latest trades</h2><p><a href="#/trades">See all</a></p></header>
        ${recent.length ? tradeRows(app, recent) : html`<p class="empty-note">No trades match these filters.</p>`}</section>
      <section class="panel"><header><h2>Setups</h2><p><a href="#/analytics">More analytics</a></p></header>
        <div class="compact">${breakdownTable(setups.slice(0, 6), 'Setup')}</div></section>
    </div>`);

  draw(host, '#equity', (el) => {
    let running = opening || 0;
    const points = days.map((d) => ({ day: d.day, value: (running += d.net), change: d.net }));
    equityChart(el, points, { base: opening || 0, label: opening ? 'Account balance' : 'Cumulative P&L' });
  });
  draw(host, '#daily', (el) => dailyChart(el, days.slice(-90), { onPick: (day) => app.openDay(day) }));
  wireRows(host, app);
}
