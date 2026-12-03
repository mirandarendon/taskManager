// Tiny JSON-file "database". All tasks and events live in one file:
//   data/db.json  ->  { "tasks": [...], "events": [...] }
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';

// DB_PATH can be overridden (useful for tests, so they never touch your real data).
const DB_PATH = process.env.DB_PATH || path.resolve('data', 'db.json');

const emptyDb = () => ({ tasks: [], events: [] });

/** Read the whole database from disk. Returns an empty DB if the file doesn't exist yet. */
export async function load() {
  let text;
  try {
    text = await readFile(DB_PATH, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return emptyDb(); // first run: no file yet
    throw err;
  }

  // If the file is corrupted, stop with an error rather than silently
  // starting fresh, which would overwrite (and lose) the user's data on the next save.
  const db = JSON.parse(text);
  return { tasks: db.tasks ?? [], events: db.events ?? [] };
}

/**
 * Write the whole database to disk.
 * Writes to a temporary file first, then renames it over the real one. A rename is
 * atomic, so a crash mid-write can't leave a half-written, corrupted db.json.
 */
export async function save(db) {
  await mkdir(path.dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  await writeFile(tmp, JSON.stringify(db, null, 2), 'utf8');
  await rename(tmp, DB_PATH);
}

// A simple lock: each mutate() waits for the previous one to finish.
// Without this, two requests at the same time could both load the old data,
// each make a change, and the second save would erase the first one's change.
let queue = Promise.resolve();

/**
 * Safely change the database: load -> run fn(db) -> save, one at a time.
 * fn can modify db directly and return any value; mutate() returns that value.
 * If fn throws, nothing is saved.
 */
export function mutate(fn) {
  const run = queue.then(async () => {
    const db = await load();
    const result = await fn(db);
    await save(db);
    return result;
  });
  // Keep the queue going even if this run failed.
  queue = run.catch(() => {});
  return run;
}
