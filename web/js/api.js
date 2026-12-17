async function call(method, url, body, headers = {}) {
  let response;
  try {
    response = await fetch(url, { method, body, headers: { 'X-Journal': '1', ...headers } });
  } catch {
    throw new Error('Cannot reach the journal. Is the black server window still open?');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

const json = (method, url, value) =>
  call(method, url, JSON.stringify(value), { 'Content-Type': 'application/json' });

export const api = {
  state: () => call('GET', '/api/state'),
  addTrades: (trades) => json('POST', '/api/trades', trades),
  updateTrade: (id, trade) => json('PUT', `/api/trades/${id}`, trade),
  deleteTrade: (id) => call('DELETE', `/api/trades/${id}`),
  addChart: (tradeId, file, label) =>
    call('POST', `/api/trades/${tradeId}/charts`, file, { 'X-Label': encodeURIComponent(label || '') }),
  labelChart: (id, label) => json('PUT', `/api/charts/${id}`, { label }),
  deleteChart: (id) => call('DELETE', `/api/charts/${id}`),
  saveNote: (day, note) => json('PUT', `/api/notes/${day}`, note),
  saveSettings: (settings) => json('PUT', '/api/settings', settings),
  restore: (file) => call('POST', '/api/restore', file),
};
