// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePnl, enrich, summarize, sessionFor, fromWall, toWall, rangeBounds, filterTrades,
  parseCSV, parseNumber, parseDateTime, guessDateOrder, guessMapping, rowToTrade, rDistribution,
  toCSV, withDefaults, DEFAULT_SETTINGS, OFF_SESSION,
} from '../web/js/core.js';

const trade = (over = {}) => ({
  id: 1, account: 'main', symbol: 'NQ', direction: 'long', entry_time: '2026-01-05T14:00:00Z',
  exit_time: '2026-01-05T15:00:00Z', entry_price: 100, exit_price: 110, stop_price: 95,
  quantity: 2, multiplier: 20, fees: 5, ...over,
});

test('P&L for long, short, override and open trades', () => {
  assert.deepEqual(computePnl(trade()), { gross: 400, net: 395, risk: 200, r: 395 / 200 });
  assert.equal(computePnl(trade({ direction: 'short' })).net, -405);
  assert.equal(computePnl(trade({ manual_pnl: -50 })).net, -50);
  assert.equal(computePnl(trade({ exit_price: null })).net, null);
  assert.equal(computePnl(trade({ stop_price: null, risk_amount: 100 })).r, 3.95);
});

test('summary statistics', () => {
  const nets = [100, -50, -70, 200, 0];
  const trades = enrich(
    nets.map((n, i) => trade({
      id: i + 1, manual_pnl: n, risk_amount: 100,
      entry_time: `2026-01-0${i + 5}T14:00:00Z`, exit_time: `2026-01-0${i + 5}T15:00:00Z`,
    })),
    withDefaults({ timezone: 'UTC' }),
  );
  const s = summarize(trades);
  assert.equal(s.net, 180);
  assert.equal(s.winRate, 0.5);
  assert.equal(s.profitFactor, 2.5);
  assert.equal(s.expectancy, 36);
  assert.equal(s.maxDrawdown, 120);
  assert.equal(s.peakAtDrawdown, 100);
  assert.equal(s.maxLossStreak, 2);
  assert.equal(s.breakeven, 1);
  assert.equal(s.bestDay.net, 200);
  assert.ok(Math.abs(s.totalR - 1.8) < 1e-9);
});

test('no trades gives empty values, not NaN', () => {
  const s = summarize([]);
  assert.equal(s.winRate, null);
  assert.equal(s.profitFactor, null);
  assert.equal(s.net, 0);
});

test('wall clock conversion handles offsets and daylight saving', () => {
  assert.equal(fromWall('2026-01-05T19:30', 'Asia/Kolkata'), '2026-01-05T14:00:00.000Z');
  assert.equal(fromWall('2026-07-06T09:30', 'America/New_York'), '2026-07-06T13:30:00.000Z');
  assert.equal(fromWall('2026-01-05T09:30', 'America/New_York'), '2026-01-05T14:30:00.000Z');
  assert.equal(toWall('2026-07-06T13:30:00Z', 'America/New_York'), '2026-07-06T09:30');
});

test('entry sessions follow each market through daylight saving', () => {
  const { sessions } = DEFAULT_SETTINGS;
  assert.equal(sessionFor('2026-01-05T02:00:00Z', sessions), 'Asia');
  assert.equal(sessionFor('2026-01-05T09:00:00Z', sessions), 'London');
  assert.equal(sessionFor('2026-01-05T14:00:00Z', sessions), 'New York');
  // 12:30 UTC is 07:30 in New York in winter (London) and 08:30 in summer (New York).
  assert.equal(sessionFor('2026-01-05T12:30:00Z', sessions), 'London');
  assert.equal(sessionFor('2026-07-06T12:30:00Z', sessions), 'New York');
  assert.equal(sessionFor('2026-01-05T23:00:00Z', sessions), OFF_SESSION);
});

test('P&L is booked on the exit day in the journal time zone', () => {
  const [t] = enrich(
    [trade({ entry_time: '2026-01-05T18:00:00Z', exit_time: '2026-01-05T19:00:00Z' })],
    withDefaults({ timezone: 'Asia/Kolkata' }),
  );
  assert.equal(t.entryDay, '2026-01-05');
  assert.equal(t.day, '2026-01-06');
});

test('periods and filters', () => {
  assert.deepEqual(rangeBounds('week', '2026-12-17'), ['2026-12-14', '2026-12-17']);
  assert.deepEqual(rangeBounds('30d', '2026-03-10'), ['2026-02-09', '2026-03-10']);
  assert.deepEqual(rangeBounds('month', '2026-03-10'), ['2026-03-01', '2026-03-10']);
  const list = [{ day: '2026-03-01', symbol: 'ES' }, { day: '2026-04-01', symbol: 'NQ' }];
  assert.equal(filterTrades(list, { from: '2026-03-15' }).length, 1);
  assert.equal(filterTrades(list, { symbol: 'ES' })[0].day, '2026-03-01');
});

test('R buckets', () => {
  const counts = rDistribution([-3, -1, 0, 1, 3].map((r) => ({ closed: true, r }))).map((b) => b.count);
  assert.deepEqual(counts, [1, 0, 1, 1, 1, 0, 1]);
});

test('numbers and dates as brokers write them', () => {
  assert.equal(parseNumber('$1,234.50'), 1234.5);
  assert.equal(parseNumber('(25.00)'), -25);
  assert.equal(parseNumber('-₹1,20,000'), -120000);
  assert.equal(parseNumber('1.234,56'), 1234.56);
  assert.equal(parseNumber('1.08525'), 1.08525);
  assert.equal(parseNumber(''), null);
  assert.equal(parseDateTime('2026.01.05 14:03:09'), '2026-01-05T14:03:09');
  assert.equal(parseDateTime('05/01/2026 2:03 PM', 'dmy'), '2026-01-05T14:03:00');
  assert.equal(parseDateTime('01/05/2026', 'mdy'), '2026-01-05T00:00:00');
  assert.equal(parseDateTime('31/02/2026'), null);
  assert.equal(guessDateOrder(['05/01/2026', '25/01/2026']), 'dmy');
  assert.equal(guessDateOrder(['01/25/2026']), 'mdy');
});

test('MetaTrader style CSV imports with gross profit, commission and swap', () => {
  const csv = 'Time,Symbol,Type,Volume,Price,S / L,T / P,Time,Price,Commission,Swap,Profit\n'
    + '2026.01.05 10:00:00,xauusd,buy,0.50,2650.00,2645.00,2660.00,2026.01.05 11:00:00,2656.00,-3.50,-1.00,300.00\n';
  const [headers, row] = parseCSV(csv);
  const mapping = guessMapping(headers);
  assert.equal(mapping.entry_time, 0);
  assert.equal(mapping.exit_time, 7);
  assert.equal(mapping.entry_price, 4);
  assert.equal(mapping.exit_price, 8);
  const { trade: t } = rowToTrade(row, mapping, {
    dateOrder: 'dmy', pnlIsGross: true, account: 'main', timezone: 'UTC', instruments: { XAUUSD: 100 },
  });
  assert.equal(t.symbol, 'XAUUSD');
  assert.equal(t.manual_pnl, 295.5);
  assert.equal(t.fees, 3.5);
  assert.equal(computePnl(t).risk, 250);
});

test('quoted CSV fields and a bad row', () => {
  const rows = parseCSV('symbol;note\n"NQ";"said ""wait""; then did not"\n');
  assert.equal(rows[1][1], 'said "wait"; then did not');
  assert.match(rowToTrade(['NQ', 'hold'], { symbol: 0, direction: 1 }, {}).error, /not buy or sell/);
});

test('export neutralises spreadsheet formulas but keeps negative numbers', () => {
  const [t] = enrich([trade({ notes: '=HYPERLINK("x")', manual_pnl: -12.5 })], withDefaults({ timezone: 'UTC' }));
  const csv = toCSV([t], 'UTC');
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes(',-12.5,'));
});
