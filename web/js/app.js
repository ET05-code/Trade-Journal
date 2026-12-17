// Application shell: state, navigation and the filter bar.
import { api } from './api.js';
import {
  withDefaults, enrich, filterTrades, rangeBounds, RANGES, OFF_SESSION, localZone, toWall,
} from './core.js';
import { html, mount, $, $$, toast, setCurrency } from './ui.js';
import { openTradeForm, openTrade } from './views/trade.js';
import { openDay } from './views/day.js';
import dashboard from './views/dashboard.js';
import trades from './views/trades.js';
import calendar from './views/calendar.js';
import analytics from './views/analytics.js';
import journey from './views/journey.js';
import gallery from './views/gallery.js';
import settings from './views/settings.js';

const PAGES = {
  dashboard: { title: 'Dashboard', view: dashboard, filters: 'all' },
  trades: { title: 'Trades', view: trades, filters: 'all' },
  calendar: { title: 'Calendar', view: calendar, filters: 'no-range' },
  analytics: { title: 'Analytics', view: analytics, filters: 'all' },
  journey: { title: 'Journey', view: journey, filters: 'no-range' },
  charts: { title: 'Charts', view: gallery, filters: 'all' },
  settings: { title: 'Settings', view: settings, filters: 'none' },
};

const EMPTY_FILTERS = {
  range: 'all', from: '', to: '', account: '', symbol: '', session: '', setup: '', direction: '',
};

const remember = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not essential */ }
  },
};

const app = {
  raw: [], all: [], notes: {}, settings: withDefaults(), demo: false, dataDir: '',
  filters: { ...EMPTY_FILTERS, ...remember.get('journal.filters', {}) },

  get tz() { return this.settings.timezone || localZone(); },
  get today() { return toWall(Date.now(), this.tz).slice(0, 10); },
  get page() {
    const key = location.hash.slice(2);
    return PAGES[key] ? key : 'dashboard';
  },

  /** Filters resolved to dates. Pages without a date range see every day. */
  get activeFilters() {
    const [from, to] = PAGES[this.page].filters === 'no-range'
      ? ['', '']
      : rangeBounds(this.filters.range, this.today, this.filters.from, this.filters.to);
    return { ...this.filters, from, to };
  },

  get trades() { return filterTrades(this.all, this.activeFilters); },

  apply(state) {
    this.raw = state.trades;
    this.notes = state.notes;
    this.settings = withDefaults(state.settings);
    this.demo = state.demo;
    this.dataDir = state.dataDir;
    setCurrency(this.settings.currency);
    document.documentElement.dataset.theme = this.settings.theme;
    this.all = enrich(this.raw, this.settings);
  },

  async refresh() {
    this.apply(await api.state());
    this.render();
  },

  async saveSettings(changes) {
    const next = { ...this.settings, ...changes };
    await api.saveSettings(next);
    await this.refresh();
  },

  editTrade(id) { openTradeForm(this, id); },
  openTrade(id) { openTrade(this, id); },
  openDay(day) { openDay(this, day); },

  render({ keepScroll = true } = {}) {
    const key = this.page;
    const page = PAGES[key];
    const scroll = window.scrollY;
    document.title = `${page.title} · Trade Journal`;
    $('#title').textContent = page.title;
    $('#demo-flag').hidden = !this.demo;
    for (const link of $$('#nav a')) {
      const on = link.getAttribute('href') === `#/${key}`;
      link.classList.toggle('on', on);
      if (on) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    this.renderFilters(page.filters);
    // A fresh element each time, so a page's event listeners never pile up.
    const host = document.createElement('div');
    host.id = 'view';
    host.className = `view view-${key}`;
    $('#view').replaceWith(host);
    page.view(host, this);
    window.scrollTo(0, keepScroll ? scroll : 0);
  },

  setFilters(changes) {
    Object.assign(this.filters, changes);
    remember.set('journal.filters', this.filters);
    this.render();
  },

  renderFilters(mode) {
    const bar = $('#filters');
    bar.hidden = mode === 'none' || !this.all.length;
    if (bar.hidden) return mount(bar, html``);
    const f = this.filters;
    const unique = (pick) => [...new Set(this.all.map(pick).filter(Boolean))].sort();
    const select = (name, label, options, current) => {
      // A saved filter that no longer matches anything is dropped.
      if (current && !options.some(([value]) => value === current)) f[name] = '';
      return html`<label class="pick ${f[name] ? 'set' : ''}"><span class="sr">${label}</span>
        <select data-filter="${name}"><option value="">${label}</option>
        ${options.map(([value, text]) => html`<option value="${value}" ${value === current ? 'selected' : ''}>${text}</option>`)}
        </select></label>`;
    };
    const pairs = (list) => list.map((v) => [v, v]);
    const sessions = [...this.settings.sessions.map((s) => s.name), OFF_SESSION];
    for (const s of unique((t) => t.sessionName)) if (!sessions.includes(s)) sessions.push(s);

    mount(bar, html`
      ${mode === 'all' ? html`<div class="ranges" role="group" aria-label="Period">
        ${RANGES.map(([key, label]) => html`<button type="button" data-range="${key}"
          class="${f.range === key ? 'on' : ''}" aria-pressed="${f.range === key}">${label}</button>`)}
      </div>` : ''}
      ${mode === 'all' && f.range === 'custom' ? html`<div class="custom-range">
        <input type="date" data-filter="from" value="${f.from}" aria-label="From date">
        <span>to</span>
        <input type="date" data-filter="to" value="${f.to}" aria-label="To date">
      </div>` : ''}
      <div class="picks">
        ${this.settings.accounts.length > 1
          ? select('account', 'All accounts', this.settings.accounts.map((a) => [a.id, a.name]), f.account) : ''}
        ${select('symbol', 'All symbols', pairs(unique((t) => t.symbol)), f.symbol)}
        ${select('session', 'All sessions', pairs(sessions), f.session)}
        ${select('setup', 'All setups', pairs(unique((t) => t.setup)), f.setup)}
        ${select('direction', 'Long and short', [['long', 'Long only'], ['short', 'Short only']], f.direction)}
        ${Object.keys(EMPTY_FILTERS).some((k) => f[k] !== EMPTY_FILTERS[k])
          ? html`<button type="button" class="btn link" data-reset>Clear filters</button>` : ''}
      </div>`);
  },
};

function wire() {
  const bar = $('#filters');
  bar.addEventListener('click', (event) => {
    const range = event.target.closest('[data-range]');
    if (range) app.setFilters({ range: range.dataset.range });
    else if (event.target.closest('[data-reset]')) app.setFilters({ ...EMPTY_FILTERS });
  });
  bar.addEventListener('change', (event) => {
    const name = event.target.dataset.filter;
    if (name) app.setFilters({ [name]: event.target.value });
  });

  $('#add-trade').addEventListener('click', () => app.editTrade(null));
  $('#theme').addEventListener('click', () => {
    app.saveSettings({ theme: app.settings.theme === 'dark' ? 'light' : 'dark' })
      .catch((e) => toast(e.message, 'error'));
  });
  window.addEventListener('hashchange', () => app.render({ keepScroll: false }));
  document.addEventListener('keydown', (event) => {
    const typing = event.target.closest('input, textarea, select, dialog');
    if (event.key.toLowerCase() === 'n' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      app.editTrade(null);
    }
  });
  let width = window.innerWidth, timer;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (window.innerWidth !== width && app.page !== 'settings') app.render();
      width = window.innerWidth;
    }, 150);
  });
}

async function start() {
  wire();
  try {
    app.apply(await api.state());
    await document.fonts.ready;
    app.render();
  } catch (error) {
    mount($('#view'), html`<div class="panel"><h2>Could not open the journal</h2><p>${error.message}</p></div>`);
  }
}

start();
