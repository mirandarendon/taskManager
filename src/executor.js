// Executor: performs ONE validated action against the database.
// Each action name maps to a handler function (a "handler table").
// executeAction() never throws: it always returns {ok, message}.
import { randomUUID } from 'node:crypto';
import { ActionSchema, formatIssues } from './actions.js';
import { mutate } from './db.js';

const newId = (prefix) => `${prefix}_${randomUUID().slice(0, 8)}`;
const now = () => new Date().toISOString();

// Copy only the fields that were actually provided (skip undefined).
function applyFields(target, fields) {
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (value === null) delete target[key]; // null means "clear this field"
    else target[key] = value;
  }
}

// Returns an error message if end isn't after start, otherwise null.
function checkTimes(start, end) {
  if (Date.parse(end) <= Date.parse(start)) {
    return `Event end time (${end}) must be after its start time (${start}).`;
  }
  return null;
}

const fail = (message) => ({ ok: false, message });
const notFound = (kind, id) => fail(`No ${kind} found with id "${id}".`);

// ---------------------------------------------------------------------------
// Handler table: action name -> function(args) returning {ok, message}
// ---------------------------------------------------------------------------
const handlers = {
  create_task: (args) =>
    mutate((db) => {
      const task = {
        id: newId('task'),
        title: args.title,
        priority: 'medium',
        completed: false,
        createdAt: now(),
        updatedAt: now(),
      };
      applyFields(task, { notes: args.notes, due: args.due, priority: args.priority });
      db.tasks.push(task);
      return { ok: true, message: `Created task "${task.title}".` };
    }),

  update_task: ({ id, ...fields }) =>
    mutate((db) => {
      const task = db.tasks.find((t) => t.id === id);
      if (!task) return notFound('task', id);
      applyFields(task, fields);
      task.updatedAt = now();
      return { ok: true, message: `Updated task "${task.title}".` };
    }),

  complete_task: ({ id }) =>
    mutate((db) => {
      const task = db.tasks.find((t) => t.id === id);
      if (!task) return notFound('task', id);
      if (task.completed) return { ok: true, message: `Task "${task.title}" was already completed.` };
      task.completed = true;
      task.completedAt = now();
      task.updatedAt = now();
      return { ok: true, message: `Completed task "${task.title}".` };
    }),

  delete_task: ({ id }) =>
    mutate((db) => {
      const index = db.tasks.findIndex((t) => t.id === id);
      if (index === -1) return notFound('task', id);
      const [removed] = db.tasks.splice(index, 1);
      return { ok: true, message: `Deleted task "${removed.title}".` };
    }),

  create_event: (args) =>
    mutate((db) => {
      const timeError = checkTimes(args.start, args.end);
      if (timeError) return fail(timeError);
      const event = { id: newId('evt'), createdAt: now(), updatedAt: now() };
      applyFields(event, args);
      db.events.push(event);
      return { ok: true, message: `Created event "${event.title}".` };
    }),

  update_event: ({ id, ...fields }) =>
    mutate((db) => {
      const event = db.events.find((e) => e.id === id);
      if (!event) return notFound('event', id);
      // Check the times the event WILL have: a new start with the old end, or vice versa.
      const timeError = checkTimes(fields.start ?? event.start, fields.end ?? event.end);
      if (timeError) return fail(timeError);
      applyFields(event, fields);
      event.updatedAt = now();
      return { ok: true, message: `Updated event "${event.title}".` };
    }),

  delete_event: ({ id }) =>
    mutate((db) => {
      const index = db.events.findIndex((e) => e.id === id);
      if (index === -1) return notFound('event', id);
      const [removed] = db.events.splice(index, 1);
      return { ok: true, message: `Deleted event "${removed.title}".` };
    }),
};

/**
 * Execute one action. Never throws.
 * The action is validated again here (defense in depth), so the executor is safe
 * even if it's called with data that didn't come through parsePlan().
 *
 * @param {{action: string, args: object}} action
 * @returns {Promise<{ok: boolean, message: string}>}
 */
export async function executeAction(action) {
  const parsed = ActionSchema.safeParse(action);
  if (!parsed.success) {
    return fail(`Rejected invalid action: ${formatIssues(parsed.error)}`);
  }

  const { action: name, args } = parsed.data;
  try {
    return await handlers[name](args);
  } catch (err) {
    // e.g. disk full, corrupted db.json. Report it instead of crashing the server.
    console.error(`[executor] ${name} failed:`, err);
    return fail(`Could not ${name.replace('_', ' ')}: ${err.message}`);
  }
}
