import { useEffect, useRef, useState } from 'react';

const MAX_LENGTH = 500; // matches the server's limit

const EXAMPLES = [
  'Add a task to finish my essay by Friday, high priority',
  'Schedule a study group tomorrow at 4pm',
  "What's on my calendar this week?",
  'I finished the essay',
];

// One line per action result: green check for success, red cross for failure,
// gray dash for cancelled. The icon AND the text carry the meaning, so it
// doesn't rely on color alone (important for color-blind users).
function ResultLine({ result }) {
  const icon = { success: '✓', error: '✗', info: '–' }[result.kind];
  const label = { success: 'Success', error: 'Failed', info: 'Note' }[result.kind];
  return (
    <li className={`result result-${result.kind}`}>
      <span className="result-icon" aria-hidden="true">{icon}</span>
      <span className="visually-hidden">{label}: </span>
      {result.text}
    </li>
  );
}

function Message({ message }) {
  return (
    <li className={`message message-${message.role}${message.tone === 'error' ? ' message-error' : ''}`}>
      <span className="visually-hidden">{message.role === 'user' ? 'You said:' : 'Assistant:'}</span>
      {message.text && <p>{message.text}</p>}
      {message.results?.length > 0 && (
        <ul className="results">
          {message.results.map((r, i) => <ResultLine key={i} result={r} />)}
        </ul>
      )}
    </li>
  );
}

/**
 * The chat: message history, example chips, input box.
 * `children` is rendered between the history and the input (used for the confirm box).
 */
export default function ChatPanel({ messages, busy, onSend, children }) {
  const [input, setInput] = useState('');
  const inputRef = useRef(null);
  const endRef = useRef(null);

  // Keep the newest message in view.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, busy]);

  function submit(event) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    onSend(text);
    setInput('');
  }

  // Chips fill the input (rather than sending right away) so the user can edit first.
  function pickExample(text) {
    setInput(text);
    inputRef.current?.focus();
  }

  const remaining = MAX_LENGTH - input.length;

  return (
    <section className="panel chat" aria-labelledby="chat-heading">
      <h2 id="chat-heading">Assistant</h2>

      {/* role="log" makes screen readers announce new messages as they arrive. */}
      <ol className="messages" role="log" aria-live="polite" aria-label="Conversation">
        {messages.map((m) => <Message key={m.id} message={m} />)}
        {busy && (
          <li className="message message-assistant thinking">
            <span className="dots" aria-hidden="true" />
            Thinking…
          </li>
        )}
        <li ref={endRef} aria-hidden="true" className="scroll-anchor" />
      </ol>

      {children}

      <div className="chips" role="group" aria-label="Example prompts">
        {EXAMPLES.map((text) => (
          <button key={text} type="button" className="chip" onClick={() => pickExample(text)} disabled={busy}>
            {text}
          </button>
        ))}
      </div>

      <form className="composer" onSubmit={submit}>
        <label htmlFor="chat-input" className="visually-hidden">Message</label>
        <input
          id="chat-input"
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={MAX_LENGTH}
          placeholder="e.g. Move my dentist appointment to Friday"
          autoComplete="off"
          aria-describedby={remaining < 100 ? 'char-count' : undefined}
        />
        <button type="submit" className="button-primary" disabled={busy || !input.trim()}>
          {busy ? 'Sending…' : 'Send'}
        </button>
      </form>
      {remaining < 100 && (
        <p id="char-count" className="char-count">{remaining} characters left</p>
      )}
    </section>
  );
}
