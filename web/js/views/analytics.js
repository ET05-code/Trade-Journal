import {
  summarize, breakdown, rDistribution, holdBucket, HOLD_ORDER, WEEKDAYS, OFF_SESSION,
} from '../core.js';
import { breakdownTable, histogram, draw } from '../charts.js';
import { html, mount, money, tone, pct, ratio, rText, dayText, duration } from '../ui.js';
import { sessionTape } from './common.js';

const ordered = (groups, order) => groups.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
const byNet = (groups) => groups.sort((a, b) => b.net - a.net);
const byKey = (groups) => groups.sort((a, b) => String(a.key).localeCompare(String(b.key)));

/** One plain sentence on what is working and what is costing money. */
function findings(trades) {
  const out = [];
  const pick = (groups, label) => {
    const enough = groups.filter((g) => g.count >= 5);
    if (enough.length < 2) return;
    const sorted = byNet(enough);
    const best = sorted[0], worst = sorted.at(-1);
    if (best.net > 0) out.push({ kind: 'up', text: `Your best ${label} is ${best.key}`, value: best.net, count: best.count });
    if (worst.net < 0) out.push({ kind: 'down', text: `Your weakest ${label} is ${worst.key}`, value: worst.net, count: worst.count });
  };
  pick(breakdown(trades, (t) => t.sessionName), 'session');
  pick(breakdown(trades, (t) => t.setup), 'setup');
  pick(breakdown(trades, (t) => t.weekday), 'weekday');
  const mistake = byNet(breakdown(trades, (t) => t.mistakes || [])).at(-1);
  if (mistake && mistake.net < 0) {
    out.push({ kind: 'down', text: `Costliest mistake: ${mistake.key}`, value: mistake.net, count: mistake.count });
  }
  return out;
}

export default function analytics(host, app) {
  const trades = app.trades;
  const s = summarize(trades);
  if (!s.count) {
    mount(host, html`<section class="panel"><p class="empty-note">Analytics appear once you have closed trades in this period.</p></section>`);
    return;
  }
  const sessionNames = [...app.settings.sessions].reverse().map((x) => x.name).concat(OFF_SESSION);
  const hourly = byKey(breakdown(trades, (t) => `${String(t.hour).padStart(2, '0')}:00`));
  const panels = [
    ['Session', ordered(breakdown(trades, (t) => t.sessionName), sessionNames)],
    ['Day of week', ordered(breakdown(trades, (t) => t.weekday), WEEKDAYS)],
    ['Entry hour', hourly],
    ['Symbol', byNet(breakdown(trades, (t) => t.symbol))],
    ['Setup', byNet(breakdown(trades, (t) => t.setup || 'No setup'))],
    ['Direction', breakdown(trades, (t) => (t.direction === 'long' ? 'Long' : 'Short'))],
    ['Mistake', byNet(breakdown(trades, (t) => t.mistakes || [])).reverse()],
    ['Emotion', byNet(breakdown(trades, (t) => t.emotion))],
    ['Plan', breakdown(trades, (t) => (t.followed_plan === true ? 'Followed' : t.followed_plan === false ? 'Broke it' : null))],
    ['Time held', ordered(breakdown(trades, holdBucket), HOLD_ORDER)],
  ];
  const stats = [
    ['Closed trades', s.count], ['Net P&L', money(s.net, { signed: true })], ['Fees paid', money(s.fees)],
    ['Win rate', pct(s.winRate, 1)], ['Profit factor', ratio(s.profitFactor)], ['Expectancy', money(s.expectancy, { signed: true })],
    ['Average win', money(s.avgWin)], ['Average loss', money(s.avgLoss === null ? null : -s.avgLoss)],
    ['Largest win', money(s.largestWin)], ['Largest loss', money(s.largestLoss)],
    ['Average R', rText(s.avgR)], ['Total R', rText(s.totalR)],
    ['Max drawdown', money(s.maxDrawdown ? -s.maxDrawdown : 0)], ['Average time held', duration(s.avgHold)],
    ['Longest win streak', s.maxWinStreak], ['Longest loss streak', s.maxLossStreak],
    ['Best day', s.bestDay ? `${money(s.bestDay.net, { signed: true })} · ${dayText(s.bestDay.day)}` : '—'],
    ['Worst day', s.worstDay ? `${money(s.worstDay.net, { signed: true })} · ${dayText(s.worstDay.day)}` : '—'],
    ['Green / red days', `${s.greenDays} / ${s.redDays}`], ['Plan followed', pct(s.planRate)],
  ];
  const notes = findings(trades);

  mount(host, html`
    ${notes.length ? html`<section class="findings">${notes.map((n) => html`
      <div class="finding ${n.kind}"><p>${n.text}</p>
        <strong class="${tone(n.value)}">${money(n.value, { signed: true })}</strong><em>over ${n.count} trades</em></div>`)}</section>` : ''}
    <section class="panel"><header><h2>Performance</h2></header>
      <dl class="stat-grid">${stats.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl></section>
    <div class="split">
      <section class="panel"><header><h2>Entry sessions</h2><p>${app.tz.replaceAll('_', ' ')}</p></header>
        ${sessionTape(app, trades)}</section>
      <section class="panel"><header><h2>R multiples</h2><p>Trades with a known risk</p></header>
        <div class="chart" id="r-chart"></div></section>
    </div>
    <div class="split">${panels.map(([name, groups]) => html`
      <section class="panel"><header><h2>By ${name.toLowerCase()}</h2>
        ${name === 'Mistake' ? html`<p>A trade with two mistakes counts in both</p>` : ''}</header>
        ${breakdownTable(groups, name)}</section>`)}
    </div>`);

  draw(host, '#r-chart', (el) => histogram(el, rDistribution(trades)));
}
