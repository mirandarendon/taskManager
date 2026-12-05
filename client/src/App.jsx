// Top-level component. It OWNS all the app's state and talks to the API;
// the child components only display what they're given and report clicks back up.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getState, getLog, sendChat, confirmAction } from './api.js';
import ChatPanel from './components/ChatPanel.jsx';
import ConfirmBox from './components/ConfirmBox.jsx';
import TaskList from './components/TaskList.jsx';
import CalendarView from './components/CalendarView.jsx';
import AuditLog from './components/AuditLog.jsx';

const WELCOME = {
  id: 'welcome',
  role: 'assistant',
  text: "Hi! Tell me what to add, change, or remove from your tasks and calendar, or ask what's coming up.",
};

// Convert the server's action results into display lines for the chat.
const toResultLines = (results = []) =>
  results.map((r) => ({ kind: r.ok ? 'success' : 'error', text: r.message }));

export default function App() {
  const [messages, setMessages] = useState([WELCOME]);
  const [pending, setPending] = useState([]);            // deletes waiting for Yes/Cancel
  const [data, setData] = useState({ tasks: [], events: [] });
  const [log, setLog] = useState([]);                    // audit log entries
  const [busy, setBusy] = useState(false);               // true while waiting for the AI
  const [loadError, setLoadError] = useState(null);
  const nextId = useRef(0);

  const addMessage = (message) =>
    setMessages((prev) => [...prev, { id: `m${nextId.current++}`, ...message }]);

  // Reload tasks, events and the audit log from the server.
  // Called on startup and after anything that might have changed them.
  const refresh = useCallback(async () => {
    const [state, logRes] = await Promise.all([getState(), getLog(100)]);
    if (state.ok) {
      setData(state.body);
      setLoadError(null);
    } else {
      setLoadError(state.body.reply || state.body.message || 'Could not load your data.');
    }
    if (logRes.ok) setLog(logRes.body.entries ?? []);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // User sends a chat message.
  async function handleSend(text) {
    addMessage({ role: 'user', text });
    setBusy(true);
    const res = await sendChat(text);
    setBusy(false);

    const body = res.body;
    if (!res.ok) {
      // Error statuses (400, 422, 429, 5xx) still come with a friendly `reply` from the server.
      let errorText = body.reply || body.message || `Request failed (HTTP ${res.status}).`;
      if (res.status === 429) errorText += ' (rate limited)';
      addMessage({ role: 'assistant', tone: 'error', text: errorText });
    } else {
      addMessage({ role: 'assistant', text: body.reply, results: toResultLines(body.results) });
      if (body.pending?.length) setPending((prev) => [...prev, ...body.pending]);
    }
    refresh();
  }

  // User clicks Yes or Cancel on a pending delete.
  async function handleResolve(item, approve) {
    // Remove it from the box right away so it can't be clicked twice.
    setPending((prev) => prev.filter((p) => p.id !== item.id));
    const res = await confirmAction(item.id, approve);
    const body = res.body;

    let line;
    if (res.ok && body.status === 'cancelled') line = { kind: 'info', text: body.message };
    else if (res.ok && body.ok) line = { kind: 'success', text: body.message };
    else line = { kind: 'error', text: body.message || body.reply || 'Could not complete that action.' };

    addMessage({ role: 'assistant', results: [line] });
    refresh();
  }

  return (
    <div className="app">
      <header className="app-header">
        <h1>Task &amp; Calendar Agent</h1>
        <p className="subtitle">Manage your tasks and schedule in plain English.</p>
      </header>

      {loadError && (
        <p className="banner-error" role="alert">{loadError}</p>
      )}

      <main className="layout">
        <ChatPanel messages={messages} busy={busy} onSend={handleSend}>
          <ConfirmBox pending={pending} onResolve={handleResolve} />
        </ChatPanel>

        <div className="side">
          <TaskList tasks={data.tasks} />
          <CalendarView events={data.events} />
        </div>
      </main>

      <footer className="app-footer">
        <AuditLog entries={log} />
      </footer>
    </div>
  );
}
