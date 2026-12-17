// Adding, editing and reading a single trade, including its chart screenshots.
import { api } from '../api.js';
import { computePnl, fromWall, toWall, sessionFor, isNum, parseNumber } from '../core.js';
import {
  html, mount, $, $$, modal, ask, toast, lightbox, money, tone, rText, number, dayText, duration,
} from '../ui.js';

const CHART_LABELS = ['Entry', 'Exit', 'Higher timeframe', 'Review', 'Other'];
const NUMBERS = ['entry_price', 'exit_price', 'stop_price', 'target_price', 'quantity', 'multiplier', 'fees', 'manual_pnl', 'risk_amount'];

const lastUsed = {
  get() { try { return JSON.parse(localStorage.getItem('journal.last')) || {}; } catch { return {}; } },
  set(value) { try { localStorage.setItem('journal.last', JSON.stringify(value)); } catch { /* optional */ } },
};

const options = (list, current, blank) => html`
  ${blank !== undefined ? html`<option value="">${blank}</option>` : ''}
  ${[...new Set([...list, ...(current && !list.includes(current) ? [current] : [])])]
    .map((v) => html`<option value="${v}" ${v === current ? 'selected' : ''}>${v}</option>`)}`;

const field = (name, label, value, { type = 'text', hint = '', attrs = '' } = {}) => html`
  <label class="field"><span>${label}${hint ? html` <em>${hint}</em>` : ''}</span>
    <input name="${name}" type="${type}" value="${value ?? ''}" autocomplete="off"
      ${type === 'text' && NUMBERS.includes(name) ? html`inputmode="decimal"` : ''}
      ${attrs === 'symbols' ? html`list="symbol-list"` : ''}>
  </label>`;

export function openTradeForm(app, id, seed = null) {
  const existing = id ? app.all.find((t) => t.id === id) : null;
  const tz = app.tz;
  const { settings } = app;
  const last = lastUsed.get();
  const trade = existing || seed || {
    account: app.filters.account || last.account || settings.accounts[0].id,
    symbol: app.filters.symbol || last.symbol || '',
    direction: 'long',
    entry_time: new Date().toISOString(),
    quantity: last.quantity ?? null,
    multiplier: last.symbol ? settings.instruments[last.symbol] ?? last.multiplier ?? 1 : 1,
    mistakes: [],
    rating: 0,
  };
  const wall = (instant) => (instant ? toWall(instant, tz) : '');

  // Chart edits are held here and only written when the trade is saved.
  let charts = (existing?.charts || []).map((c) => ({ ...c, src: `/charts/${c.file}`, original: c.label }));
  const removed = [];
  let dirty = false;
  let saving = false;

  const symbols = [...new Set([...app.all.map((t) => t.symbol), ...Object.keys(settings.instruments)])].sort();
  const mistakes = [...new Set([...settings.mistakes, ...(trade.mistakes || [])])];

  const box = modal(html`
    <form novalidate>
      <header class="modal-head">
        <h2>${existing ? 'Edit trade' : 'New trade'}</h2>
        <button type="button" class="icon-btn" data-close aria-label="Close">×</button>
      </header>
      <div class="modal-body trade-form">
        <div class="col">
          <div class="grid three">
            <label class="field"><span>Symbol</span>
              <input name="symbol" value="${trade.symbol}" list="symbol-list" autocomplete="off" placeholder="XAUUSD, NQ, NIFTY" autofocus></label>
            <fieldset class="field"><legend>Direction</legend>
              <div class="seg">
                <label><input type="radio" name="direction" value="long" ${trade.direction !== 'short' ? 'checked' : ''}><span>Long</span></label>
                <label><input type="radio" name="direction" value="short" ${trade.direction === 'short' ? 'checked' : ''}><span>Short</span></label>
              </div></fieldset>
            <label class="field"><span>Account</span><select name="account">
              ${settings.accounts.map((a) => html`<option value="${a.id}" ${a.id === trade.account ? 'selected' : ''}>${a.name}</option>`)}
            </select></label>
          </div>
          <datalist id="symbol-list">${symbols.map((s) => html`<option value="${s}"></option>`)}</datalist>

          <div class="grid two">
            ${field('entry_time', 'Entry time', wall(trade.entry_time), { type: 'datetime-local' })}
            ${field('exit_time', 'Exit time', wall(trade.exit_time), { type: 'datetime-local' })}
            ${field('entry_price', 'Entry price', trade.entry_price)}
            ${field('exit_price', 'Exit price', trade.exit_price, { hint: 'blank while open' })}
            ${field('stop_price', 'Stop loss', trade.stop_price)}
            ${field('target_price', 'Take profit', trade.target_price)}
          </div>
          <p class="hint">Times are in ${tz.replaceAll('_', ' ')}.</p>
          <div class="grid three">
            ${field('quantity', 'Quantity / lots', trade.quantity)}
            ${field('multiplier', 'Value per point', trade.multiplier, { hint: 'per unit' })}
            ${field('fees', 'Fees', trade.fees)}
          </div>
          <div class="grid two">
            ${field('manual_pnl', 'Broker P&L', trade.manual_pnl, { hint: 'net, overrides the calculation' })}
            ${field('risk_amount', 'Money risked', trade.risk_amount, { hint: 'if no stop loss' })}
          </div>
          <div class="preview" aria-live="polite"></div>

          <div class="grid three">
            <label class="field"><span>Setup</span><select name="setup">${options(settings.setups, trade.setup, 'None')}</select></label>
            <label class="field"><span>Session</span><select name="session">
              ${options(settings.sessions.map((s) => s.name), trade.session, 'Detect from time')}</select></label>
            <label class="field"><span>Emotion</span><select name="emotion">${options(settings.emotions, trade.emotion, 'Not set')}</select></label>
          </div>
          <fieldset class="field"><legend>Mistakes</legend>
            <div class="chips">${mistakes.map((m) => html`<label><input type="checkbox" name="mistakes" value="${m}"
              ${(trade.mistakes || []).includes(m) ? 'checked' : ''}><span>${m}</span></label>`)}</div></fieldset>
          <div class="grid two">
            <fieldset class="field"><legend>Followed your plan?</legend><div class="seg">
              ${[['yes', 'Yes', true], ['no', 'No', false], ['', 'Not set', undefined]].map(([value, label, match]) => html`
                <label><input type="radio" name="followed_plan" value="${value}"
                  ${(trade.followed_plan ?? undefined) === match ? 'checked' : ''}><span>${label}</span></label>`)}
            </div></fieldset>
            <fieldset class="field"><legend>Execution rating</legend><div class="seg">
              ${[1, 2, 3, 4, 5].map((n) => html`<label><input type="radio" name="rating" value="${n}"
                ${trade.rating === n ? 'checked' : ''}><span>${n}</span></label>`)}
            </div></fieldset>
          </div>
          <label class="field"><span>Notes</span>
            <textarea name="notes" rows="4" placeholder="Why you took it, what you saw, what you would do again">${trade.notes || ''}</textarea></label>
        </div>

        <div class="col charts-col">
          <div class="drop" tabindex="0" role="button" aria-label="Add chart screenshots">
            <strong>Add chart screenshots</strong>
            <span>Paste with Ctrl+V, drag images here, or click to browse</span>
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden>
          </div>
          <div class="shots"></div>
          ${field('chart_link', 'TradingView or replay link', trade.chart_link, { type: 'url' })}
        </div>
      </div>
      <footer class="modal-foot">
        <p class="form-error" role="alert"></p>
        <button type="button" class="btn ghost" data-close>Cancel</button>
        ${existing ? '' : html`<button type="submit" class="btn ghost" value="another">Save and add another</button>`}
        <button type="submit" class="btn primary" value="save">Save trade</button>
      </footer>
    </form>`, {
    className: 'wide',
    label: existing ? 'Edit trade' : 'New trade',
    onClose: () => {
      if (saving) return false;
      if (dirty && !window.confirm('Discard the changes to this trade?')) return false;
      cleanup();
    },
  });

  const form = $('form', box.root);
  const fileInput = $('input[type=file]', box.root);
  const drop = $('.drop', box.root);
  const value = (name) => form.elements[name].value.trim();

  function read() {
    const data = new FormData(form);
    const t = {
      account: data.get('account'),
      symbol: value('symbol').toUpperCase(),
      direction: data.get('direction'),
      setup: data.get('setup'),
      session: data.get('session'),
      emotion: data.get('emotion'),
      mistakes: data.getAll('mistakes'),
      followed_plan: data.get('followed_plan') === 'yes' ? true : data.get('followed_plan') === 'no' ? false : null,
      rating: Number(data.get('rating')) || 0,
      notes: value('notes'),
      chart_link: value('chart_link'),
    };
    const bad = [];
    for (const name of NUMBERS) {
      const text = value(name);
      t[name] = parseNumber(text);
      if (text && t[name] === null) bad.push(form.elements[name].closest('label').firstElementChild.firstChild.textContent.trim());
    }
    for (const name of ['entry_time', 'exit_time']) {
      // Keep the stored instant when untouched, so seconds and DST hours survive an edit.
      const text = value(name);
      t[name] = !text ? null : text === wall(trade[name]) ? trade[name] : fromWall(text, tz);
    }
    return { t, bad };
  }

  function preview() {
    const { t } = read();
    const p = computePnl(t);
    const session = t.session || (t.entry_time ? sessionFor(t.entry_time, settings.sessions) : '—');
    mount($('.preview', box.root), html`
      <div><span>Net P&L</span><strong class="${tone(p.net)}">${p.net === null ? 'Open' : money(p.net, { signed: true })}</strong></div>
      <div><span>R multiple</span><strong class="${tone(p.r)}">${rText(p.r)}</strong></div>
      <div><span>Risk</span><strong>${money(p.risk)}</strong></div>
      <div><span>Session</span><strong>${session}</strong></div>`);
  }

  function drawShots() {
    mount($('.shots', box.root), html`${charts.map((c, i) => html`
      <figure>
        <button type="button" class="thumb" data-view="${i}" aria-label="View chart ${i + 1}"><img src="${c.src}" alt="${c.label || 'Chart'}"></button>
        <figcaption>
          <select data-label="${i}" aria-label="Chart label">${options(CHART_LABELS, c.label, 'No label')}</select>
          <button type="button" class="btn link" data-remove="${i}">Remove</button>
        </figcaption>
      </figure>`)}`);
  }

  function addFiles(files) {
    for (const file of files) {
      if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
        toast(`${file.name || 'That file'} is not a PNG, JPG, WEBP or GIF image`, 'error');
        continue;
      }
      charts.push({ file_blob: file, src: URL.createObjectURL(file), label: CHART_LABELS[charts.length] || '' });
      dirty = true;
    }
    drawShots();
  }

  const onPaste = (event) => {
    const files = [...(event.clipboardData?.items || [])]
      .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
      .map((i) => i.getAsFile());
    if (!files.length) return;
    event.preventDefault();
    addFiles(files);
  };
  document.addEventListener('paste', onPaste);

  function cleanup() {
    document.removeEventListener('paste', onPaste);
    for (const c of charts) if (c.file_blob) URL.revokeObjectURL(c.src);
  }

  drop.addEventListener('click', (e) => { if (e.target !== fileInput) fileInput.click(); });
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });
  box.root.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  box.root.addEventListener('dragleave', (e) => { if (!box.root.contains(e.relatedTarget)) drop.classList.remove('over'); });
  box.root.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); });

  $('.shots', box.root).addEventListener('click', (e) => {
    const view = e.target.closest('[data-view]');
    const remove = e.target.closest('[data-remove]');
    if (view) lightbox(charts.map((c) => ({ src: c.src, caption: c.label || 'Chart' })), +view.dataset.view);
    if (remove) {
      const [gone] = charts.splice(+remove.dataset.remove, 1);
      if (gone.id) removed.push(gone.id);
      if (gone.file_blob) URL.revokeObjectURL(gone.src);
      dirty = true;
      drawShots();
    }
  });

  form.addEventListener('input', (e) => {
    dirty = true;
    if (e.target.name === 'symbol') {
      const known = e.target.value.trim().toUpperCase();
      const previous = app.all.findLast((t) => t.symbol === known);
      const mult = settings.instruments[known] ?? previous?.multiplier;
      if (mult !== undefined && mult !== null) form.elements.multiplier.value = mult;
    }
    preview();
  });
  form.addEventListener('change', (e) => {
    if (e.target.dataset.label !== undefined) charts[+e.target.dataset.label].label = e.target.value;
    dirty = true;
    preview();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const another = event.submitter?.value === 'another';
    const error = $('.form-error', box.root);
    error.textContent = '';
    const fail = (message) => { error.textContent = message; };
    let t;
    try {
      const result = read();
      if (result.bad.length) return fail(`${result.bad[0]} must be a number.`);
      t = result.t;
    } catch {
      return fail('Check the entry and exit times.');
    }
    if (!t.symbol) return fail('Enter a symbol.');
    if (!t.entry_time) return fail('Enter the entry time.');
    if (t.exit_time && t.exit_time < t.entry_time) return fail('The exit time is before the entry time.');
    if (isNum(t.exit_price) && !isNum(t.manual_pnl)) {
      if (!isNum(t.entry_price) || !isNum(t.quantity)) {
        return fail('To calculate P&L, fill in entry price and quantity, or type the broker P&L.');
      }
    }
    if (t.multiplier === null) t.multiplier = 1;

    saving = true;
    $$('button[type=submit]', form).forEach((b) => { b.disabled = true; });
    try {
      let tradeId = existing?.id;
      if (existing) await api.updateTrade(tradeId, t);
      else [tradeId] = (await api.addTrades([t])).ids;
      const problems = [];
      for (const chartId of removed) await api.deleteChart(chartId).catch((e) => problems.push(e.message));
      for (const c of charts) {
        if (c.file_blob) await api.addChart(tradeId, c.file_blob, c.label).catch((e) => problems.push(e.message));
        else if (c.label !== c.original) await api.labelChart(c.id, c.label).catch((e) => problems.push(e.message));
      }
      lastUsed.set({ account: t.account, symbol: t.symbol, quantity: t.quantity, multiplier: t.multiplier });
      saving = false;
      dirty = false;
      box.close();
      await app.refresh();
      if (problems.length) toast(`Trade saved, but a chart failed: ${problems[0]}`, 'error');
      else toast('Trade saved');
      if (another) openTradeForm(app, null);
    } catch (e) {
      saving = false;
      $$('button[type=submit]', form).forEach((b) => { b.disabled = false; });
      fail(e.message);
    }
  });

  drawShots();
  preview();
}

export function openTrade(app, id) {
  const t = app.all.find((x) => x.id === id);
  if (!t) return;
  const account = app.settings.accounts.find((a) => a.id === t.account);
  const time = (instant) => (instant ? toWall(instant, app.tz).slice(11) : '—');
  const link = /^https?:\/\//i.test(t.chart_link || '') ? t.chart_link : null;
  const facts = [
    ['Entry', `${number(t.entry_price)} at ${time(t.entry_time)}`],
    ['Exit', t.closed ? `${number(t.exit_price)} at ${time(t.exit_time)}` : 'Still open'],
    ['Stop / target', `${number(t.stop_price)} / ${number(t.target_price)}`],
    ['Quantity', number(t.quantity)],
    ['Fees', money(t.fees ?? 0)],
    ['Risk', money(t.risk)],
    ['Held', duration(t.holdMin)],
    ['Session', t.sessionName],
    ['Setup', t.setup || '—'],
    ['Emotion', t.emotion || '—'],
    ['Followed plan', t.followed_plan === true ? 'Yes' : t.followed_plan === false ? 'No' : '—'],
    ['Rating', t.rating ? `${t.rating} of 5` : '—'],
    ['Account', account?.name || '—'],
  ];
  const box = modal(html`
    <header class="modal-head">
      <div>
        <h2>${t.symbol} <span class="side ${t.direction}">${t.direction}</span></h2>
        <p>${dayText(t.entryDay, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
      </div>
      <div class="result ${tone(t.net)}">
        <strong>${t.closed ? money(t.net, { signed: true }) : 'Open'}</strong>
        <span>${rText(t.r)}</span>
      </div>
      <button type="button" class="icon-btn" data-close aria-label="Close">×</button>
    </header>
    <div class="modal-body">
      ${t.charts.length ? html`<div class="big-shots">${t.charts.map((c, i) => html`
        <figure><button type="button" class="thumb" data-view="${i}" aria-label="View ${c.label || 'chart'}">
          <img src="/charts/${c.file}" alt="${c.label || 'Chart'}"></button>
          <figcaption>${c.label || 'Chart'}</figcaption></figure>`)}</div>`
        : html`<p class="empty-note">No chart saved for this trade. Edit it to add one.</p>`}
      <dl class="facts">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${t.mistakes?.length ? html`<p class="tags">${t.mistakes.map((m) => html`<span>${m}</span>`)}</p>` : ''}
      ${t.notes ? html`<div class="prose">${t.notes}</div>` : ''}
      ${link ? html`<p><a href="${link}" target="_blank" rel="noopener noreferrer">Open chart link</a></p>` : ''}
    </div>
    <footer class="modal-foot">
      <button type="button" class="btn danger ghost" data-delete>Delete</button>
      <span class="spacer"></span>
      <button type="button" class="btn ghost" data-close>Close</button>
      <button type="button" class="btn primary" data-edit>Edit trade</button>
    </footer>`, { className: 'detail', label: `${t.symbol} trade` });

  box.root.addEventListener('click', async (e) => {
    const view = e.target.closest('[data-view]');
    if (view) {
      lightbox(t.charts.map((c) => ({ src: `/charts/${c.file}`, caption: `${t.symbol} ${c.label || ''}` })), +view.dataset.view);
    }
    if (e.target.closest('[data-edit]')) { box.close(); openTradeForm(app, id); }
    if (e.target.closest('[data-delete]')) {
      if (!(await ask('Delete this trade?', `${t.symbol} ${t.direction} on ${dayText(t.entryDay)} will be removed from your journal. Its chart images move to the trash folder.`))) return;
      try {
        await api.deleteTrade(id);
        box.close();
        await app.refresh();
        toast('Trade deleted');
      } catch (error) {
        toast(error.message, 'error');
      }
    }
  });
}
