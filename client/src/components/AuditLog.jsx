// Collapsible view of the server's audit log (newest first).
// Uses the native <details>/<summary> element: keyboard and screen-reader
// support for expand/collapse comes built in, no extra code needed.

const truncate = (text, max = 160) => (text.length > max ? `${text.slice(0, max)}…` : text);

// One readable line per log entry type.
function summarize(entry) {
  switch (entry.type) {
    case 'request':
      return `“${entry.message}” (${entry.timezone})`;
    case 'model_output':
      return entry.output === null
        ? `attempt ${entry.attempt}: unusable output (${entry.llmError})`
        : `attempt ${entry.attempt}: ${truncate(JSON.stringify(entry.output))}`;
    case 'validation_failed':
      return `attempt ${entry.attempt}: ${entry.error}`;
    case 'llm_error':
      return `${entry.code}: ${entry.error}`;
    case 'action_executed':
    case 'action_rejected':
      return `${entry.action?.action}: ${entry.result?.message}`;
    case 'confirmation_requested':
      return entry.description;
    case 'confirmation':
      return `${entry.approve ? 'Approved' : 'Denied'}: ${entry.description}`;
    case 'confirmation_invalid':
      return `unknown or used id ${entry.pendingId}`;
    case 'duplicates_dropped':
      return `${entry.dropped?.length} duplicate action(s) removed`;
    default:
      return truncate(JSON.stringify(entry));
  }
}

// Mark entries that represent problems so they stand out.
const PROBLEM_TYPES = new Set(['validation_failed', 'llm_error', 'action_rejected', 'confirmation_invalid']);

export default function AuditLog({ entries }) {
  const newestFirst = [...entries].reverse();

  return (
    <details className="panel audit">
      <summary>
        <h2>Audit log</h2>
        <span className="count">{entries.length} entries</span>
      </summary>
      {entries.length === 0 ? (
        <p className="empty">Nothing logged yet.</p>
      ) : (
        <ol className="log-list">
          {newestFirst.map((entry, i) => {
            const failed =
              PROBLEM_TYPES.has(entry.type) || (entry.type === 'action_executed' && entry.result?.ok === false);
            return (
              <li key={`${entry.ts}-${i}`} className={failed ? 'log-entry log-problem' : 'log-entry'}>
                <time dateTime={entry.ts}>{new Date(entry.ts).toLocaleTimeString()}</time>
                <span className="log-type">{entry.type}</span>
                <span className="log-summary">{summarize(entry)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </details>
  );
}
