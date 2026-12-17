// Bring in trade history from a broker or platform CSV export.
import { api } from '../api.js';
import {
  parseCSV, guessMapping, guessDateOrder, rowToTrade, tradeKey, computePnl, toWall, isZone, IMPORT_FIELDS,
} from '../core.js';
import { html, mount, $, modal, toast, money, tone } from '../ui.js';

export function openImport(app) {
  const box = modal(html`
    <header class="modal-head"><div><h2>Import trades from CSV</h2>
      <p>Export your history from your broker or platform, then choose the file.</p></div>
      <button type="button" class="icon-btn" data-close aria-label="Close">×</button></header>
    <div class="modal-body">
      <input type="file" accept=".csv,.txt,.tsv,text/csv" aria-label="CSV file">
      <div class="steps"></div>
    </div>
    <footer class="modal-foot"><p class="form-error" role="alert"></p>
      <button type="button" class="btn ghost" data-close>Cancel</button>
      <button type="button" class="btn primary" data-run disabled>Import</button></footer>`,
  { className: 'detail', label: 'Import trades' });

  const run = $('[data-run]', box.root);
  const error = $('.form-error', box.root);
  let headers = [], rows = [], mapping = {}, ready = [];
  const opts = {
    dateOrder: 'dmy', pnlIsGross: false, account: app.settings.accounts[0].id,
    timezone: app.tz, instruments: app.settings.instruments,
  };

  function evaluate() {
    const seen = new Set(app.raw.map(tradeKey));
    const skipped = [];
    let duplicates = 0;
    ready = [];
    rows.forEach((row, i) => {
      const { trade, error: why } = rowToTrade(row, mapping, opts);
      if (!trade) return skipped.push(`Row ${i + 2}: ${why}`);
      const key = tradeKey(trade);
      if (seen.has(key)) return (duplicates += 1);
      seen.add(key);
      ready.push(trade);
    });
    const missing = IMPORT_FIELDS.filter(([f, , required]) => required && mapping[f] === undefined).map(([, label]) => label);
    run.disabled = !!missing.length || !ready.length;
    run.textContent = ready.length ? `Import ${ready.length} trades` : 'Import';
    mount($('.check', box.root), html`
      ${missing.length ? html`<p class="warn">Choose a column for: ${missing.join(', ')}.</p>` : html`
      <p><b>${ready.length}</b> ready to import${duplicates ? html`, <b>${duplicates}</b> already in your journal` : ''}${
        skipped.length ? html`, <b>${skipped.length}</b> skipped (${skipped[0]})` : ''}.</p>
      <div class="scroll"><table>
        <thead><tr><th>Entry time</th><th>Symbol</th><th>Side</th><th class="num">Quantity</th><th class="num">Net P&L</th></tr></thead>
        <tbody>${ready.slice(0, 5).map((t) => {
          const { net } = computePnl(t);
          return html`<tr><td>${toWall(t.entry_time, opts.timezone).replace('T', ' ')}</td><td>${t.symbol}</td><td>${t.direction}</td>
            <td class="num">${t.quantity ?? '—'}</td><td class="num ${tone(net)}">${net === null ? 'Open' : money(net, { signed: true })}</td></tr>`;
        })}</tbody></table></div>
      <p class="hint">Compare these rows with your broker before importing.</p>`}`);
  }

  // MetaTrader repeats headings such as "Time" and "Price", so number the repeats.
  const columnName = (h, i) => {
    const before = headers.slice(0, i).filter((x) => x === h).length;
    return `${h || `Column ${i + 1}`}${before ? ` (${before + 1})` : ''}`;
  };

  function steps() {
    mount($('.steps', box.root), html`
      <h3>Match the columns</h3>
      <div class="grid three">${IMPORT_FIELDS.map(([field, label, required]) => html`
        <label class="field"><span>${label}${required ? ' *' : ''}</span><select data-map="${field}">
          <option value="">Not in file</option>
          ${headers.map((h, i) => html`<option value="${i}" ${mapping[field] === i ? 'selected' : ''}>${columnName(h, i)}</option>`)}
        </select></label>`)}</div>
      <div class="grid three">
        <label class="field"><span>Dates are written as</span><select data-opt="dateOrder">
          <option value="dmy" ${opts.dateOrder === 'dmy' ? 'selected' : ''}>Day / month / year</option>
          <option value="mdy" ${opts.dateOrder === 'mdy' ? 'selected' : ''}>Month / day / year</option></select></label>
        <label class="field"><span>Profit column is</span><select data-opt="pnlIsGross">
          <option value="">After fees (net)</option>
          <option value="1" ${opts.pnlIsGross ? 'selected' : ''}>Before fees (gross)</option></select></label>
        <label class="field"><span>Add to account</span><select data-opt="account">
          ${app.settings.accounts.map((a) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
      </div>
      <label class="field"><span>Time zone of the times in this file <em>MT4/MT5 servers often use Europe/Athens</em></span>
        <input data-opt="timezone" value="${opts.timezone}" list="zones">
        <datalist id="zones">${(Intl.supportedValuesOf?.('timeZone') || []).map((z) => html`<option value="${z}"></option>`)}</datalist></label>
      <div class="check"></div>`);
    evaluate();
  }

  $('input[type=file]', box.root).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    error.textContent = '';
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    // MetaTrader writes UTF-16; most other exports are UTF-8.
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8';
    const table = parseCSV(new TextDecoder(encoding).decode(buffer));
    if (table.length < 2) {
      error.textContent = 'That file has no trade rows. Save it as CSV and try again.';
      return;
    }
    [headers, ...rows] = table;
    mapping = guessMapping(headers);
    opts.dateOrder = guessDateOrder(rows.map((r) => r[mapping.entry_time])) || 'dmy';
    opts.pnlIsGross = mapping.swap !== undefined;
    steps();
  });

  box.root.addEventListener('change', (e) => {
    const { map, opt } = e.target.dataset;
    if (map) {
      if (e.target.value === '') delete mapping[map];
      else mapping[map] = Number(e.target.value);
    } else if (opt === 'pnlIsGross') opts.pnlIsGross = !!e.target.value;
    else if (opt === 'timezone') {
      if (!isZone(e.target.value)) { error.textContent = 'Unknown time zone.'; return; }
      opts.timezone = e.target.value;
    } else if (opt) opts[opt] = e.target.value;
    else return;
    error.textContent = '';
    evaluate();
  });

  run.addEventListener('click', async () => {
    run.disabled = true;
    try {
      await api.addTrades(ready);
      box.close();
      app.setFilters({ range: 'all' });
      await app.refresh();
      toast(`Imported ${ready.length} trades`);
    } catch (e) {
      error.textContent = e.message;
      run.disabled = false;
    }
  });
}
