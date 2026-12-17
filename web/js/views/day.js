// One trading day: its trades and the written journal.
import { api } from '../api.js';
import { summarize, filterTrades } from '../core.js';
import { html, $, modal, toast, money, tone, dayText } from '../ui.js';
import { tradeRows, wireRows } from './common.js';

const PROMPTS = [
  ['plan', 'Plan before the session', 'Levels, bias, what you will and will not trade'],
  ['review', 'Review after the session', 'What happened, and how you handled it'],
  ['lesson', 'One lesson to keep', 'The sentence you want to read again next week'],
];

export function openDay(app, day) {
  const list = filterTrades(app.all, { ...app.filters, from: day, to: day });
  const s = summarize(list);
  const note = app.notes[day] || {};
  let dirty = false;

  const box = modal(html`
    <form>
      <header class="modal-head">
        <div><h2>${dayText(day, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
          <p>${s.count} closed ${s.count === 1 ? 'trade' : 'trades'}</p></div>
        <div class="result ${tone(s.net)}"><strong>${money(s.net, { signed: true })}</strong></div>
        <button type="button" class="icon-btn" data-close aria-label="Close">×</button>
      </header>
      <div class="modal-body">
        ${list.length ? tradeRows(app, list) : html`<p class="empty-note">No trades on this day.</p>`}
        ${PROMPTS.map(([key, label, hint]) => html`
          <label class="field"><span>${label}</span>
            <textarea name="${key}" rows="${key === 'lesson' ? 2 : 3}" placeholder="${hint}">${note[key] || ''}</textarea></label>`)}
      </div>
      <footer class="modal-foot">
        <span class="spacer"></span>
        <button type="button" class="btn ghost" data-close>Close</button>
        <button type="submit" class="btn primary">Save journal</button>
      </footer>
    </form>`, {
    className: 'detail',
    label: `Journal for ${day}`,
    onClose: () => !dirty || window.confirm('Discard what you wrote?'),
  });

  const form = $('form', box.root);
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(PROMPTS.map(([key]) => [key, form.elements[key].value.trim()]));
    try {
      await api.saveNote(day, data);
      dirty = false;
      box.close();
      await app.refresh();
      toast('Journal saved');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  // A trade opens on top of the day; the day keeps any unsaved writing.
  wireRows(box.root, { openTrade: (id) => { if (!dirty) box.close(); app.openTrade(id); } });
}
