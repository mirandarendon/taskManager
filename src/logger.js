// Audit log: an append-only record of everything the agent does.
// Format is JSONL ("JSON Lines"): one JSON object per line, e.g.
//   {"ts":"2026-12-03T18:00:00.000Z","type":"request","requestId":"req_1a2b3c4d","message":"..."}
// Append-only means we only ever ADD lines, never edit or delete them,
// so the log is a trustworthy history of what happened.
import { appendFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

// LOG_PATH can be overridden (tests use a temporary file).
const LOG_PATH = process.env.LOG_PATH || path.resolve('data', 'audit.log');

/**
 * Append one entry to the audit log. Never throws: a logging problem
 * should never break the user's request, so failures go to the console instead.
 *
 * @param {string} type     e.g. "request", "model_output", "validation_failed"
 * @param {object} details  any extra JSON-serializable data
 */
export async function logEvent(type, details = {}) {
  const entry = { ts: new Date().toISOString(), type, ...details };
  try {
    await mkdir(path.dirname(LOG_PATH), { recursive: true });
    await appendFile(LOG_PATH, JSON.stringify(entry) + '\n', 'utf8');
  } catch (err) {
    console.error('[logger] failed to write audit log:', err.message, entry);
  }
}

/**
 * Read the most recent log entries (oldest first).
 * @param {number} limit  how many entries to return (default 100)
 */
export async function readLog(limit = 100) {
  let text;
  try {
    text = await readFile(LOG_PATH, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return []; // nothing logged yet
    throw err;
  }
  return text
    .split('\n')
    .filter(Boolean)
    .slice(-limit)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return { type: 'unreadable_line', raw: line }; // don't let one bad line hide the rest
      }
    });
}
