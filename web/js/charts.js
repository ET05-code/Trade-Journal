// Hand-drawn SVG charts: no libraries, works offline.
import { html, money, tone, dayText, $ } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';

function node(tag, attrs, parent) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  parent?.append(element);
  return element;
}

/** Round axis steps: 1, 2, 2.5 or 5 times a power of ten. */
export function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= raw) * power;
  const ticks = [];
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) {
    ticks.push(Math.round(v * 1e6) / 1e6);
  }
  return ticks;
}

function tooltip(host) {
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  host.append(tip);
  return {
    show(x, y, content) {
      tip.innerHTML = content.toString();
      tip.hidden = false;
      const left = Math.min(Math.max(x - tip.offsetWidth / 2, 0), host.clientWidth - tip.offsetWidth);
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(y - tip.offsetHeight - 12, 0)}px`;
    },
    hide() { tip.hidden = true; },
  };
}

function frame(host, values, height, format, exact) {
  host.textContent = '';
  const width = Math.max(host.clientWidth, 280);
  const ticks = niceTicks(Math.min(...values), Math.max(...values), height < 200 ? 3 : 4);
  const low = ticks[0], high = ticks[ticks.length - 1];
  let labels = ticks.map(format);
  // Short labels like "1L" or "25K" can repeat on a narrow range; spell them out then.
  if (exact && new Set(labels).size < labels.length) labels = ticks.map(exact);
  const pad = { left: Math.max(...labels.map((l) => l.length)) * 7 + 14, right: 12, top: 10, bottom: 24 };
  const svg = node('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img' }, host);
  const y = (v) => pad.top + (1 - (v - low) / (high - low)) * (height - pad.top - pad.bottom);
  ticks.forEach((tick, i) => {
    node('line', { x1: pad.left, x2: width - pad.right, y1: y(tick), y2: y(tick), class: tick === 0 ? 'axis' : 'grid' }, svg);
    node('text', { x: pad.left - 8, y: y(tick) + 4, class: 'tick', 'text-anchor': 'end' }, svg).textContent = labels[i];
  });
  return { svg, width, height, pad, y };
}

function xLabels(svg, items, x, height, width) {
  const every = Math.max(1, Math.ceil(items.length / Math.max(2, Math.floor(width / 90))));
  items.forEach((item, i) => {
    // Keep the last label and drop any neighbour that would collide with it.
    const last = i === items.length - 1;
    if (!last && (i % every || items.length - 1 - i < every * 0.7)) return;
    const anchor = items.length > 1 && i === 0 ? 'start' : items.length > 1 && last ? 'end' : 'middle';
    node('text', { x: x(i), y: height - 6, class: 'tick', 'text-anchor': anchor }, svg)
      .textContent = dayText(item.day, { day: 'numeric', month: 'short' });
  });
}

const axisMoney = (v) => money(v).replace(/\.00$/, '');

const empty = (host, text) => { host.innerHTML = html`<p class="empty-note">${text}</p>`.toString(); };

/**
 * Cumulative line. `points` are {day, value, change}; `base` is the line the
 * period started from (zero P&L, or the opening balance).
 */
export function equityChart(host, points, { base = 0, height = 260, label = 'Cumulative P&L' } = {}) {
  if (!points.length) return empty(host, 'Close a trade and your equity curve starts here.');
  const series = [{ day: points[0].day, value: base, change: null }, ...points];
  const { svg, width, pad, y } = frame(host, series.map((p) => p.value), height, (v) => money(v, { compact: true }), axisMoney);
  svg.setAttribute('aria-label', `${label}, ending at ${money(series.at(-1).value)}`);
  const x = (i) => pad.left + (i / (series.length - 1)) * (width - pad.left - pad.right);
  const line = series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  node('path', { d: `${line}L${x(series.length - 1)},${y(base)}L${x(0)},${y(base)}Z`, class: 'area' }, svg);
  node('line', { x1: pad.left, x2: width - pad.right, y1: y(base), y2: y(base), class: 'base' }, svg);
  node('path', { d: line, class: 'equity' }, svg);
  node('circle', { cx: x(series.length - 1), cy: y(series.at(-1).value), r: 4, class: 'dot' }, svg);
  xLabels(svg, points, (i) => x(i + 1), height, width);

  const cross = node('line', { y1: pad.top, y2: height - pad.bottom, class: 'cross', visibility: 'hidden' }, svg);
  const marker = node('circle', { r: 5, class: 'dot', visibility: 'hidden' }, svg);
  const tip = tooltip(host);
  svg.addEventListener('pointermove', (event) => {
    const px = event.clientX - svg.getBoundingClientRect().left;
    const i = Math.round(((px - pad.left) / (width - pad.left - pad.right)) * (series.length - 1));
    const index = Math.min(series.length - 1, Math.max(1, i));
    const point = series[index];
    cross.setAttribute('x1', x(index)); cross.setAttribute('x2', x(index));
    marker.setAttribute('cx', x(index)); marker.setAttribute('cy', y(point.value));
    cross.setAttribute('visibility', 'visible'); marker.setAttribute('visibility', 'visible');
    tip.show(x(index), y(point.value), html`<span>${dayText(point.day)}</span>
      <strong>${money(point.value, { signed: base === 0 })}</strong>
      <em class="${tone(point.change)}">${money(point.change, { signed: true })} that day</em>`);
  });
  svg.addEventListener('pointerleave', () => {
    tip.hide();
    cross.setAttribute('visibility', 'hidden'); marker.setAttribute('visibility', 'hidden');
  });
}

/** Columns rising or falling from zero, one per day. */
export function dailyChart(host, days, { height = 190, onPick } = {}) {
  if (!days.length) return empty(host, 'No closed trades in this period.');
  const values = [0, ...days.map((d) => d.net)];
  const { svg, width, pad, y } = frame(host, values, height, (v) => money(v, { compact: true }), axisMoney);
  svg.setAttribute('aria-label', 'Profit and loss by day');
  const slot = (width - pad.left - pad.right) / days.length;
  const bar = Math.max(1, Math.min(22, slot - 2));
  const x = (i) => pad.left + slot * (i + 0.5);
  const tip = tooltip(host);
  days.forEach((d, i) => {
    const up = d.net >= 0;
    const top = y(Math.max(d.net, 0)), size = Math.max(1, Math.abs(y(d.net) - y(0)));
    const r = Math.min(4, bar / 2, size);
    const left = x(i) - bar / 2;
    // Rounded at the data end, square at the zero line.
    const path = up
      ? `M${left},${top + size}V${top + r}q0,-${r} ${r},-${r}h${bar - 2 * r}q${r},0 ${r},${r}V${top + size}Z`
      : `M${left},${y(0)}V${y(0) + size - r}q0,${r} ${r},${r}h${bar - 2 * r}q${r},0 ${r},-${r}V${y(0)}Z`;
    node('path', { d: path, class: up ? 'bar-up' : 'bar-down' }, svg);
    const hit = node('rect', { x: pad.left + slot * i, y: pad.top, width: slot, height: height - pad.top - pad.bottom, class: 'hit' }, svg);
    hit.addEventListener('pointerenter', () => tip.show(x(i), top, html`<span>${dayText(d.day)}</span>
      <strong class="${tone(d.net)}">${money(d.net, { signed: true })}</strong>
      <em>${d.count} ${d.count === 1 ? 'trade' : 'trades'}</em>`));
    hit.addEventListener('pointerleave', tip.hide);
    if (onPick) hit.addEventListener('click', () => onPick(d.day));
  });
  xLabels(svg, days, x, height, width);
}

/** Trade counts per R bucket. */
export function histogram(host, buckets, { height = 200 } = {}) {
  if (!buckets.some((b) => b.count)) return empty(host, 'Add a stop loss or risk amount to see R multiples.');
  const { svg, width, pad, y } = frame(host, [0, ...buckets.map((b) => b.count)], height, (v) => (Number.isInteger(v) ? String(v) : ''));
  svg.setAttribute('aria-label', 'Number of trades by R multiple');
  const slot = (width - pad.left - pad.right) / buckets.length;
  const bar = Math.min(34, slot - 6);
  buckets.forEach((b, i) => {
    const center = pad.left + slot * (i + 0.5);
    const size = y(0) - y(b.count);
    if (b.count) {
      const r = Math.min(4, size);
      node('path', {
        d: `M${center - bar / 2},${y(0)}V${y(b.count) + r}q0,-${r} ${r},-${r}h${bar - 2 * r}q${r},0 ${r},${r}V${y(0)}Z`,
        class: b.side < 0 ? 'bar-down' : 'bar-up',
      }, svg);
      node('text', { x: center, y: y(b.count) - 4, class: 'value', 'text-anchor': 'middle' }, svg).textContent = b.count;
    }
    const text = node('text', { x: center, y: height - 6, class: 'tick', 'text-anchor': 'middle' }, svg);
    text.textContent = width < 520 ? b.label.replace(/ to |R| and up|below /g, (m) => (m === ' to ' ? '/' : '')) : b.label;
  });
}

/** A table with a diverging bar per row, so the numbers are always readable. */
export function breakdownTable(groups, heading) {
  if (!groups.length) return html`<p class="empty-note">Nothing to compare yet.</p>`;
  const scale = Math.max(...groups.map((g) => Math.abs(g.net)), 1);
  return html`
    <div class="scroll">
    <table class="breakdown">
      <thead><tr>
        <th>${heading}</th><th class="bar-col" aria-label="Net P&L bar"></th>
        <th class="num">Net P&L</th><th class="num">Trades</th><th class="num">Win</th><th class="num">Avg R</th>
      </tr></thead>
      <tbody>${groups.map((g) => html`
        <tr>
          <th scope="row">${g.key}</th>
          <td class="bar-col"><span class="diverge"><i class="${g.net < 0 ? 'down' : 'up'}"
            style="width:${((Math.abs(g.net) / scale) * 50).toFixed(1)}%"></i></span></td>
          <td class="num ${tone(g.net)}">${money(g.net, { signed: true })}</td>
          <td class="num">${g.count}</td>
          <td class="num">${g.winRate === null ? '—' : `${Math.round(g.winRate * 100)}%`}</td>
          <td class="num">${g.avgR === null ? '—' : g.avgR.toFixed(2)}</td>
        </tr>`)}
      </tbody>
    </table>
    </div>`;
}

export const draw = (root, selector, fn) => { const host = $(selector, root); if (host) fn(host); };
