// All communication with the backend goes through these functions.
// They NEVER throw: they always resolve to { ok, status, body }, so components
// can handle success and failure with simple if-statements.

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
  } catch {
    // fetch only throws when the server can't be reached at all.
    return { ok: false, status: 0, body: { reply: 'Could not reach the server. Is it running?' } };
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    // Response wasn't JSON (rare, e.g. a proxy error page).
  }
  return { ok: res.ok, status: res.status, body: body ?? {} };
}

export const getState = () => request('/api/state');

export const getLog = (limit = 100) => request(`/api/log?limit=${limit}`);

// Sends the user's local time and timezone, so "tomorrow at 3pm" means
// tomorrow at 3pm where the USER is, not where the server is.
export const sendChat = (message) =>
  request('/api/chat', {
    method: 'POST',
    body: JSON.stringify({
      message,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      now: new Date().toISOString(),
    }),
  });

export const confirmAction = (id, approve) =>
  request('/api/confirm', {
    method: 'POST',
    body: JSON.stringify({ id, approve }),
  });
