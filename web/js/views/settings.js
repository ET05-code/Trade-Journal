import { api } from '../api.js';
import { isZone, localZone, toCSV, DEFAULT_SETTINGS } from '../core.js';
import { html, mount, $, $$, toast, ask } from '../ui.js';
import { download } from './trades.js';
import { openImport } from './import.js';

const accountRow = (a) => html`<div class="line" data-account="${a.id}">
  <input data-k="name" value="${a.name}" aria-label="Account name" placeholder="Account name">
  <input data-k="startingBalance" value="${a.startingBalance || ''}" inputmode="decimal" aria-label="Starting balance" placeholder="Starting balance">
  <button type="button" class="btn link" data-drop>Remove</button></div>`;

const sessionRow = (s) => html`<div class="line session-line" data-session>
  <input data-k="name" value="${s.name}" aria-label="Session name" placeholder="Name">
  <input data-k="start" type="time" value="${s.start}" aria-label="Opens">
  <input data-k="end" type="time" value="${s.end}" aria-label="Closes">
  <input data-k="tz" value="${s.tz}" list="zones" aria-label="Time zone" placeholder="Time zone">
  <button type="button" class="btn link" data-drop>Remove</button></div>`;

const lines = (list) => list.join('\n');
const fromLines = (text) => [...new Set(text.split('\n').map((v) => v.trim()).filter(Boolean))];

export default function settings(host, app) {
  const s = app.settings;
  mount(host, html`
    <datalist id="zones">${(Intl.supportedValuesOf?.('timeZone') || []).map((z) => html`<option value="${z}"></option>`)}</datalist>
    <form class="settings">
      <section class="panel"><header><h2>General</h2></header>
        <div class="grid two">
          <label class="field"><span>Currency</span>
            <input name="currency" value="${s.currency}" maxlength="3" placeholder="USD, INR, EUR"></label>
          <label class="field"><span>Your time zone <em>blank uses this computer: ${localZone()}</em></span>
            <input name="timezone" value="${s.timezone}" list="zones"></label>
        </div></section>

      <section class="panel"><header><h2>Accounts</h2><p>Balance and returns use the starting balance</p></header>
        <div class="rows" data-list="accounts">${s.accounts.map(accountRow)}</div>
        <button type="button" class="btn ghost" data-add="accounts">Add account</button></section>

      <section class="panel"><header><h2>Goals and limits</h2><p>Leave at 0 to hide</p></header>
        <div class="grid three">
          <label class="field"><span>Monthly profit target</span><input name="monthlyTarget" inputmode="decimal" value="${s.goals.monthlyTarget}"></label>
          <label class="field"><span>Most to lose in a day</span><input name="maxDailyLoss" inputmode="decimal" value="${s.goals.maxDailyLoss}"></label>
          <label class="field"><span>Most trades in a day</span><input name="maxTradesPerDay" inputmode="numeric" value="${s.goals.maxTradesPerDay}"></label>
        </div></section>

      <section class="panel"><header><h2>Entry sessions</h2>
        <p>Hours are local to each market. Where they overlap, the higher row wins.</p></header>
        <div class="rows" data-list="sessions">${s.sessions.map(sessionRow)}</div>
        <div class="row"><button type="button" class="btn ghost" data-add="sessions">Add session</button>
          <button type="button" class="btn link" data-default-sessions>Restore default sessions</button></div></section>

      <section class="panel"><header><h2>Your lists</h2><p>One per line</p></header>
        <div class="grid two">
          <label class="field"><span>Setups</span><textarea name="setups" rows="7">${lines(s.setups)}</textarea></label>
          <label class="field"><span>Mistakes</span><textarea name="mistakes" rows="7">${lines(s.mistakes)}</textarea></label>
          <label class="field"><span>Emotions</span><textarea name="emotions" rows="7">${lines(s.emotions)}</textarea></label>
          <label class="field"><span>Value per point <em>SYMBOL = value</em></span>
            <textarea name="instruments" rows="7">${lines(Object.entries(s.instruments).map(([k, v]) => `${k} = ${v}`))}</textarea></label>
        </div></section>

      <div class="save-bar"><p class="form-error" role="alert"></p><button class="btn primary" type="submit">Save settings</button></div>
    </form>

    <section class="panel"><header><h2>Your data</h2><p>Saved in ${app.dataDir}</p></header>
      <div class="row">
        <a class="btn ghost" href="/api/backup" download="trade-journal-backup-${app.today}.zip">Download backup</a>
        <label class="btn ghost">Restore a backup<input type="file" accept=".zip" hidden data-restore></label>
        <button type="button" class="btn ghost" data-import>Import CSV</button>
        <button type="button" class="btn ghost" data-export>Export all trades</button>
      </div>
      <p class="hint">A backup holds every trade, note, setting and chart. Keep a copy somewhere other than this PC.</p>
    </section>`);

  const form = $('form', host);
  const error = $('.form-error', host);

  form.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]')?.dataset.add;
    if (add) {
      const row = add === 'accounts'
        ? accountRow({ id: `a${Date.now().toString(36)}`, name: '', startingBalance: '' })
        : sessionRow({ name: '', start: '09:00', end: '17:00', tz: localZone() });
      $(`[data-list=${add}]`, form).insertAdjacentHTML('beforeend', row.toString());
    }
    if (e.target.closest('[data-default-sessions]')) {
      mount($('[data-list=sessions]', form), html`${DEFAULT_SETTINGS.sessions.map(sessionRow)}`);
    }
    const drop = e.target.closest('[data-drop]');
    if (!drop) return;
    const row = drop.closest('.line');
    const { account } = row.dataset;
    if (account) {
      if ($$('[data-account]', form).length === 1) return toast('Keep at least one account', 'error');
      if (app.raw.some((t) => t.account === account)) {
        return toast('That account has trades. Delete or move them first.', 'error');
      }
    }
    row.remove();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    const value = (name) => form.elements[name].value.trim();
    const read = (row) => Object.fromEntries($$('[data-k]', row).map((i) => [i.dataset.k, i.value.trim()]));
    const currency = value('currency').toUpperCase();
    const timezone = value('timezone');
    try { new Intl.NumberFormat('en', { style: 'currency', currency }); }
    catch { error.textContent = 'Currency must be a three letter code such as USD or INR.'; return; }
    if (timezone && !isZone(timezone)) { error.textContent = `Unknown time zone: ${timezone}`; return; }

    const sessions = $$('[data-session]', form).map(read);
    const broken = sessions.find((x) => !x.name || !x.start || !x.end || !isZone(x.tz));
    if (broken) { error.textContent = 'Every session needs a name, opening and closing time, and a valid time zone.'; return; }

    const accounts = $$('[data-account]', form).map((row) => {
      const a = read(row);
      return { id: row.dataset.account, name: a.name || 'Account', startingBalance: Number(a.startingBalance.replace(/,/g, '')) || 0 };
    });
    const goals = Object.fromEntries(['monthlyTarget', 'maxDailyLoss', 'maxTradesPerDay']
      .map((k) => [k, Math.max(0, Number(value(k).replace(/,/g, '')) || 0)]));
    const instruments = Object.fromEntries(fromLines(value('instruments'))
      .map((line) => line.split('=').map((p) => p.trim()))
      .filter(([symbol, mult]) => symbol && Number(mult) > 0)
      .map(([symbol, mult]) => [symbol.toUpperCase(), Number(mult)]));
    try {
      await app.saveSettings({
        currency, timezone, accounts, goals, sessions, instruments,
        setups: fromLines(value('setups')), mistakes: fromLines(value('mistakes')), emotions: fromLines(value('emotions')),
      });
      toast('Settings saved');
    } catch (failure) {
      error.textContent = failure.message;
    }
  });

  $('[data-restore]', host).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!(await ask('Restore this backup?', 'It replaces everything in the journal now. A copy of the current journal is saved in the backups folder first.', 'Restore'))) return;
    try {
      await api.restore(file);
      await app.refresh();
      toast('Backup restored');
    } catch (failure) {
      toast(failure.message, 'error');
    }
  });
  $('[data-import]', host).addEventListener('click', () => openImport(app));
  $('[data-export]', host).addEventListener('click', () =>
    download(`trades-${app.today}.csv`, `\uFEFF${toCSV(app.all, app.tz)}`, 'text/csv'));
}
