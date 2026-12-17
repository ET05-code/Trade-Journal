// Pure journal logic: time zones, sessions, P&L, statistics and CSV parsing.
// No DOM access here, so it can be tested with `node --test`.

export const DEFAULT_SETTINGS = {
  currency: 'USD',
  timezone: '', // empty means "this computer's time zone"
  theme: 'dark',
  accounts: [{ id: 'main', name: 'Main account', startingBalance: 0 }],
  // Checked from the top: where two sessions overlap, the first one wins.
  sessions: [
    { name: 'New York', tz: 'America/New_York', start: '08:00', end: '17:00' },
    { name: 'London', tz: 'Europe/London', start: '07:00', end: '16:00' },
    { name: 'Asia', tz: 'Asia/Tokyo', start: '09:00', end: '18:00' },
  ],
  instruments: {
    NQ: 20, MNQ: 2, ES: 50, MES: 5, YM: 5, MYM: 0.5,
    XAUUSD: 100, EURUSD: 100000, GBPUSD: 100000, BTCUSD: 1,
  },
  setups: ['Breakout', 'Trend pullback', 'Liquidity sweep', 'Range fade', 'News'],
  mistakes: ['FOMO entry', 'Moved stop', 'Early exit', 'Oversized', 'Revenge trade', 'No setup'],
  emotions: ['Calm', 'Confident', 'Anxious', 'Impatient', 'Greedy', 'Fearful'],
  goals: { monthlyTarget: 0, maxDailyLoss: 0, maxTradesPerDay: 0 },
};

export const OFF_SESSION = 'Off-session';
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function withDefaults(saved = {}) {
  const settings = { ...structuredClone(DEFAULT_SETTINGS), ...saved };
  settings.goals = { ...DEFAULT_SETTINGS.goals, ...(saved.goals || {}) };
  if (!settings.accounts?.length) settings.accounts = structuredClone(DEFAULT_SETTINGS.accounts);
  return settings;
}

// ---------- time zones ----------

const formatters = new Map();

export function localZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function isZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function zonedParts(date, tz) {
  let format = formatters.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    formatters.set(tz, format);
  }
  const parts = {};
  for (const { type, value } of format.formatToParts(date)) parts[type] = value;
  return {
    year: +parts.year, month: +parts.month, day: +parts.day,
    hour: +parts.hour % 24, minute: +parts.minute,
  };
}

const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

/** "YYYY-MM-DDTHH:MM" as shown on a clock in `tz`. */
export function toWall(instant, tz) {
  const p = zonedParts(new Date(instant), tz);
  return `${isoDay(p.year, p.month, p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** The instant (ISO, UTC) at which a clock in `tz` shows `wall`. */
export function fromWall(wall, tz) {
  const [, y, m, d, h, min, s] = wall.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?/) || [];
  if (!y) throw new Error(`Bad date: ${wall}`);
  const asUtc = Date.UTC(+y, m - 1, +d, +h, +min, +(s || 0));
  const offsetAt = (time) => {
    const p = zonedParts(new Date(time), tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(time / 60000) * 60000;
  };
  let time = asUtc - offsetAt(asUtc);
  time = asUtc - offsetAt(time); // second pass settles daylight-saving edges
  return new Date(time).toISOString();
}

export function addDays(day, n) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

/** 0 = Monday. */
export const weekdayIndex = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

// ---------- sessions ----------

const minutes = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + (m || 0);
};

export function inWindow(minute, start, end) {
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function sessionFor(instant, sessions) {
  const date = new Date(instant);
  for (const s of sessions) {
    if (!isZone(s.tz)) continue;
    const p = zonedParts(date, s.tz);
    if (inWindow(p.hour * 60 + p.minute, minutes(s.start), minutes(s.end))) return s.name;
  }
  return OFF_SESSION;
}

/** A session's window on `day`, as minutes after midnight in the journal's zone. */
export function sessionWindow(session, day, tz) {
  const toLocal = (hhmm) => {
    const p = zonedParts(new Date(fromWall(`${day}T${hhmm}`, session.tz)), tz);
    return p.hour * 60 + p.minute;
  };
  return { start: toLocal(session.start), end: toLocal(session.end) };
}

// ---------- trades ----------

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function computePnl(t) {
  const sign = t.direction === 'short' ? -1 : 1;
  const mult = isNum(t.multiplier) ? t.multiplier : 1;
  const fees = isNum(t.fees) ? t.fees : 0;
  let gross = null;
  let net = null;
  if (isNum(t.manual_pnl)) {
    net = t.manual_pnl;
    gross = net + fees;
  } else if (isNum(t.entry_price) && isNum(t.exit_price) && isNum(t.quantity)) {
    gross = (t.exit_price - t.entry_price) * sign * t.quantity * mult;
    net = gross - fees;
  }
  let risk = isNum(t.risk_amount) && t.risk_amount > 0 ? t.risk_amount : null;
  if (risk === null && isNum(t.entry_price) && isNum(t.stop_price) && isNum(t.quantity)) {
    risk = Math.abs(t.entry_price - t.stop_price) * t.quantity * mult || null;
  }
  const round = (v) => (v === null ? null : Math.round(v * 100) / 100);
  net = round(net);
  return { gross: round(gross), net, risk: round(risk), r: net !== null && risk ? net / risk : null };
}

export function enrich(trades, settings) {
  const tz = settings.timezone || localZone();
  return trades.map((t) => {
    const pnl = computePnl(t);
    const closed = pnl.net !== null;
    const entry = zonedParts(new Date(t.entry_time), tz);
    const entryDay = isoDay(entry.year, entry.month, entry.day);
    const closedAt = t.exit_time || t.entry_time;
    const day = closed ? toWall(closedAt, tz).slice(0, 10) : entryDay;
    const holdMin = t.exit_time ? (new Date(t.exit_time) - new Date(t.entry_time)) / 60000 : null;
    return {
      ...t,
      ...pnl,
      closed,
      closedAt,
      day,
      entryDay,
      holdMin,
      hour: entry.hour,
      weekday: WEEKDAYS[weekdayIndex(entryDay)],
      sessionName: t.session || sessionFor(t.entry_time, settings.sessions),
    };
  }).sort((a, b) => a.closedAt.localeCompare(b.closedAt) || a.id - b.id);
}

// ---------- filtering ----------

export const RANGES = [
  ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['30d', '30 days'],
  ['90d', '90 days'], ['year', 'This year'], ['all', 'All time'], ['custom', 'Custom'],
];

export function rangeBounds(range, today, from, to) {
  switch (range) {
    case 'today': return [today, today];
    case 'week': return [addDays(today, -weekdayIndex(today)), today];
    case 'month': return [`${today.slice(0, 7)}-01`, today];
    case '30d': return [addDays(today, -29), today];
    case '90d': return [addDays(today, -89), today];
    case 'year': return [`${today.slice(0, 4)}-01-01`, today];
    case 'custom': return [from || '', to || ''];
    default: return ['', ''];
  }
}

export function filterTrades(trades, f) {
  return trades.filter((t) =>
    (!f.from || t.day >= f.from) &&
    (!f.to || t.day <= f.to) &&
    (!f.account || t.account === f.account) &&
    (!f.symbol || t.symbol === f.symbol) &&
    (!f.session || t.sessionName === f.session) &&
    (!f.setup || t.setup === f.setup) &&
    (!f.direction || t.direction === f.direction));
}

// ---------- statistics ----------

const sum = (list, pick) => list.reduce((total, x) => total + pick(x), 0);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

export function dailySeries(trades) {
  const days = new Map();
  for (const t of trades) {
    if (!t.closed) continue;
    const d = days.get(t.day) || { day: t.day, net: 0, count: 0 };
    d.net += t.net;
    d.count += 1;
    days.set(t.day, d);
  }
  return [...days.values()]
    .map((d) => ({ ...d, net: Math.round(d.net * 100) / 100 }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/** `trades` must be in closing order, as returned by `enrich`. */
export function summarize(trades) {
  const closed = trades.filter((t) => t.closed);
  const wins = closed.filter((t) => t.net > 0);
  const losses = closed.filter((t) => t.net < 0);
  const grossWin = sum(wins, (t) => t.net);
  const grossLoss = -sum(losses, (t) => t.net);
  const net = grossWin - grossLoss;
  const rs = closed.map((t) => t.r).filter((r) => r !== null);

  let running = 0, peak = 0, maxDrawdown = 0, peakAtDrawdown = 0;
  let winRun = 0, lossRun = 0, maxWinStreak = 0, maxLossStreak = 0;
  for (const t of closed) {
    running += t.net;
    peak = Math.max(peak, running);
    if (peak - running > maxDrawdown) {
      maxDrawdown = peak - running;
      peakAtDrawdown = peak;
    }
    winRun = t.net > 0 ? winRun + 1 : 0;
    lossRun = t.net < 0 ? lossRun + 1 : 0;
    maxWinStreak = Math.max(maxWinStreak, winRun);
    maxLossStreak = Math.max(maxLossStreak, lossRun);
  }

  const days = dailySeries(closed);
  const planned = closed.filter((t) => typeof t.followed_plan === 'boolean');
  const holds = closed.map((t) => t.holdMin).filter((v) => v !== null);
  const avgWin = wins.length ? grossWin / wins.length : null;
  const avgLoss = losses.length ? grossLoss / losses.length : null;
  return {
    count: closed.length,
    open: trades.length - closed.length,
    wins: wins.length,
    losses: losses.length,
    breakeven: closed.length - wins.length - losses.length,
    net,
    fees: sum(closed, (t) => (isNum(t.fees) ? t.fees : 0)),
    winRate: wins.length + losses.length ? wins.length / (wins.length + losses.length) : null,
    profitFactor: grossLoss ? grossWin / grossLoss : grossWin ? Infinity : null,
    expectancy: closed.length ? net / closed.length : null,
    avgWin,
    avgLoss,
    payoff: avgWin !== null && avgLoss ? avgWin / avgLoss : null,
    avgR: mean(rs),
    totalR: rs.length ? rs.reduce((a, b) => a + b, 0) : null,
    maxDrawdown,
    peakAtDrawdown,
    maxWinStreak,
    maxLossStreak,
    currentStreak: winRun || -lossRun,
    largestWin: wins.length ? Math.max(...wins.map((t) => t.net)) : null,
    largestLoss: losses.length ? Math.min(...losses.map((t) => t.net)) : null,
    bestDay: days.length ? days.reduce((a, b) => (b.net > a.net ? b : a)) : null,
    worstDay: days.length ? days.reduce((a, b) => (b.net < a.net ? b : a)) : null,
    greenDays: days.filter((d) => d.net > 0).length,
    redDays: days.filter((d) => d.net < 0).length,
    planRate: planned.length ? planned.filter((t) => t.followed_plan).length / planned.length : null,
    avgHold: mean(holds),
  };
}

/** Group closed trades. `keys` may return one key or several (e.g. mistakes). */
export function breakdown(trades, keys) {
  const groups = new Map();
  for (const t of trades) {
    if (!t.closed) continue;
    const found = keys(t);
    for (const key of Array.isArray(found) ? found : [found]) {
      if (key === null || key === undefined || key === '') continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
  }
  return [...groups].map(([key, list]) => ({ key, ...summarize(list) }));
}

export const R_BUCKETS = [
  ['below −2R', -Infinity, -2], ['−2 to −1R', -2, -1], ['−1 to 0R', -1, 0],
  ['0 to 1R', 0, 1], ['1 to 2R', 1, 2], ['2 to 3R', 2, 3], ['3R and up', 3, Infinity],
];

export function rDistribution(trades) {
  const counts = R_BUCKETS.map(([label, low]) => ({ label, count: 0, side: low < 0 ? -1 : 1 }));
  for (const t of trades) {
    if (!t.closed || t.r === null) continue;
    // Each bucket includes its lower edge: exactly −1R counts in "−1 to 0R".
    const index = R_BUCKETS.findIndex(([, low, high]) => t.r >= low && t.r < high);
    counts[index].count += 1;
  }
  return counts;
}

export function holdBucket(t) {
  if (t.holdMin === null) return null;
  if (t.holdMin < 5) return 'Under 5 min';
  if (t.holdMin < 30) return '5 to 30 min';
  if (t.holdMin < 120) return '30 min to 2 h';
  if (t.holdMin < 1440) return '2 h to 1 day';
  return 'Over 1 day';
}
export const HOLD_ORDER = ['Under 5 min', '5 to 30 min', '30 min to 2 h', '2 h to 1 day', 'Over 1 day'];

// ---------- CSV ----------

export function parseCSV(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.slice(0, clean.indexOf('\n') + 1 || clean.length);
  const delimiter = ['\t', ';', ','].map((d) => [d, firstLine.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ''));
}

export function parseNumber(value) {
  let s = String(value ?? '').trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || /[-−]/.test(s);
  s = s.replace(/[^\d.,]/g, '');
  if (/,\d{1,2}$/.test(s) && !/\.\d*$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{3,}$/.test(s) && s.startsWith('0,')) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return s && Number.isFinite(n) ? (negative ? -n : n) : null;
}

/** Returns "YYYY-MM-DDTHH:MM:SS" or null. `order` settles 03/04/2026. */
export function parseDateTime(value, order = 'dmy') {
  const s = String(value ?? '').trim();
  let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s,]+(\d{1,2}):(\d\d)(?::(\d\d))?)?/);
  let y, mo, d, rest;
  if (m) [, y, mo, d, ...rest] = m;
  else {
    m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{2,4})(?:[T\s,]+(\d{1,2}):(\d\d)(?::(\d\d))?)?/);
    if (!m) return null;
    let a, b;
    [, a, b, y, ...rest] = m;
    [d, mo] = order === 'mdy' ? [b, a] : [a, b];
    if (y.length === 2) y = `20${y}`;
  }
  let [h = '0', min = '0', sec = '0'] = rest;
  if (/\bpm\b/i.test(s) && +h < 12) h = +h + 12;
  if (/\bam\b/i.test(s) && +h === 12) h = 0;
  const check = new Date(Date.UTC(+y, mo - 1, +d));
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== +d || +h > 23 || +min > 59) return null;
  return `${isoDay(+y, +mo, +d)}T${pad(h)}:${pad(min)}:${pad(sec)}`;
}

export function guessDateOrder(values) {
  for (const v of values) {
    const m = String(v).match(/^(\d{1,2})[-./](\d{1,2})[-./]\d{2,4}/);
    if (!m) continue;
    if (+m[1] > 12) return 'dmy';
    if (+m[2] > 12) return 'mdy';
  }
  return null;
}

export const IMPORT_FIELDS = [
  ['symbol', 'Symbol', true], ['direction', 'Direction (buy / sell)', true],
  ['entry_time', 'Entry time', true], ['exit_time', 'Exit time'],
  ['entry_price', 'Entry price'], ['exit_price', 'Exit price'], ['quantity', 'Quantity / lots'],
  ['stop_price', 'Stop loss'], ['target_price', 'Take profit'],
  ['pnl', 'Profit / loss'], ['fees', 'Commission / fees'], ['swap', 'Swap'],
];

const HEADER_HINTS = {
  symbol: [/symbol|instrument|ticker|market|contract|pair/],
  direction: [/^(type|side|direction|action|buy\/sell|b\/s)$/, /side|direction/],
  entry_time: [/(open|entry|bought)\s*(time|date)/, /^(time|date|datetime|date\/time|open)$/],
  exit_time: [/(close|exit|sold)\s*(time|date)/, /^(time|date)$/],
  entry_price: [/(open|entry|buy)\s*price/, /^(price|entry)$/],
  exit_price: [/(close|exit|sell)\s*price/, /^(price|exit)$/],
  quantity: [/^(volume|lots?|size|qty|quantity|contracts|shares)$/, /volume|qty|quantity|lot/],
  stop_price: [/^s\s*\/?\s*l$|stop/],
  target_price: [/^t\s*\/?\s*p$|take\s*profit|target/],
  pnl: [/net\s*(p&l|pnl|profit)/, /^(profit|p&l|pnl|p\/l|realized.*)$/, /p&l|pnl|profit(?!.*target)/],
  fees: [/commission|fees?|charges|brokerage/],
  swap: [/swap|rollover/],
};

export function guessMapping(headers) {
  const names = headers.map((h) => h.toLowerCase().replace(/_/g, ' ').trim());
  const used = new Set();
  const mapping = {};
  // Specific header names are claimed first, generic ones like "price" after.
  for (let pass = 0; pass < 3; pass++) {
    for (const [field] of IMPORT_FIELDS) {
      const hint = HEADER_HINTS[field][pass];
      if (!hint || mapping[field] !== undefined) continue;
      const index = names.findIndex((n, i) => !used.has(i) && hint.test(n));
      if (index >= 0) { mapping[field] = index; used.add(index); }
    }
  }
  return mapping;
}

export function rowToTrade(row, mapping, options) {
  const cell = (field) => (mapping[field] === undefined ? '' : row[mapping[field]] ?? '');
  const symbol = cell('symbol').toUpperCase().trim();
  const side = cell('direction').toLowerCase().trim();
  const direction = /^(buy|long|b$|bot)/.test(side) ? 'long' : /^(sell|short|s$|sld)/.test(side) ? 'short' : null;
  const wall = parseDateTime(cell('entry_time'), options.dateOrder);
  if (!symbol) return { error: 'no symbol' };
  if (!direction) return { error: `"${side || 'blank'}" is not buy or sell` };
  if (!wall) return { error: `could not read the entry time "${cell('entry_time')}"` };
  const exitWall = parseDateTime(cell('exit_time'), options.dateOrder);
  const fees = Math.abs(parseNumber(cell('fees')) || 0);
  const swap = parseNumber(cell('swap')) || 0;
  let pnl = parseNumber(cell('pnl'));
  if (pnl !== null) pnl = Math.round((pnl + swap - (options.pnlIsGross ? fees : 0)) * 100) / 100;
  const trade = {
    symbol,
    direction,
    account: options.account,
    entry_time: fromWall(wall, options.timezone),
    exit_time: exitWall ? fromWall(exitWall, options.timezone) : null,
    entry_price: parseNumber(cell('entry_price')),
    exit_price: parseNumber(cell('exit_price')),
    quantity: parseNumber(cell('quantity')),
    stop_price: parseNumber(cell('stop_price')) || null,
    target_price: parseNumber(cell('target_price')) || null,
    multiplier: options.instruments[symbol] ?? 1,
    fees: pnl !== null ? fees : fees - swap,
    manual_pnl: pnl,
  };
  return { trade };
}

export const tradeKey = (t) =>
  [t.account, t.symbol, t.direction, t.entry_time, t.quantity, t.entry_price].join('|');

export function toCSV(trades, tz) {
  const columns = [
    ['Account', 'account'], ['Symbol', 'symbol'], ['Direction', 'direction'],
    ['Entry time', (t) => toWall(t.entry_time, tz).replace('T', ' ')],
    ['Exit time', (t) => (t.exit_time ? toWall(t.exit_time, tz).replace('T', ' ') : '')],
    ['Entry price', 'entry_price'], ['Exit price', 'exit_price'], ['Stop loss', 'stop_price'],
    ['Take profit', 'target_price'], ['Quantity', 'quantity'], ['Multiplier', 'multiplier'],
    ['Fees', 'fees'], ['Net P&L', 'net'], ['R', (t) => (t.r === null ? '' : t.r.toFixed(2))],
    ['Session', 'sessionName'], ['Setup', 'setup'], ['Mistakes', (t) => (t.mistakes || []).join('; ')],
    ['Emotion', 'emotion'], ['Followed plan', (t) => (t.followed_plan === true ? 'yes' : t.followed_plan === false ? 'no' : '')],
    ['Rating', 'rating'], ['Notes', 'notes'],
  ];
  const escape = (value) => {
    let s = String(value ?? '');
    // Stop spreadsheet programs from running text as a formula.
    if (/^[=+@\t\r]|^-(?![\d.])/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(([name]) => name)];
  for (const t of trades) lines.push(columns.map(([, key]) => (typeof key === 'function' ? key(t) : t[key])));
  return lines.map((line) => line.map(escape).join(',')).join('\r\n');
}
