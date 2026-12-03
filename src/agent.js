// The agent: connects every piece into one pipeline.
//
//   user message
//     -> build system prompt (prompt.js) with current time + data (db.js)
//     -> ask the LLM (llm.js)
//     -> validate the plan (actions.js); if invalid, tell the model what was wrong and retry ONCE
//     -> safe actions: execute now (executor.js)
//        destructive actions: hold as "pending" until the user approves or denies
//     -> every step is written to the audit log (logger.js)
import { randomUUID } from 'node:crypto';
import { askLLM, LLMError } from './llm.js';
import { buildSystemPrompt } from './prompt.js';
import { parsePlan, DESTRUCTIVE } from './actions.js';
import { executeAction } from './executor.js';
import { load } from './db.js';
import { logEvent } from './logger.js';

const MAX_ATTEMPTS = 2;                  // first try + one retry with feedback
const PENDING_TTL_MS = 10 * 60 * 1000;   // pending confirmations expire after 10 minutes

const shortId = (prefix) => `${prefix}_${randomUUID().slice(0, 8)}`;

// Destructive actions waiting for the user's decision.
// Key: random pending id. Value: { action, description, requestId, createdAt }.
// Kept in memory: if the server restarts, pending confirmations are simply dropped,
// which is the safe direction to fail in (nothing gets deleted).
const pending = new Map();

function dropExpiredPending() {
  const cutoff = Date.now() - PENDING_TTL_MS;
  for (const [id, item] of pending) {
    if (item.createdAt < cutoff) pending.delete(id);
  }
}

// These LLM errors mean "the model answered, but badly", so retrying with feedback can help.
// Others (rate limit, outage, missing key) can't be fixed by rephrasing.
const FIXABLE_LLM_ERRORS = new Set(['BAD_JSON', 'EMPTY_RESPONSE']);

// Friendly text for the UI when the LLM call itself fails.
function llmFailureReply(err) {
  switch (err.code) {
    case 'RATE_LIMITED':
      return "I'm getting too many requests right now. Please wait a few seconds and try again.";
    case 'NO_API_KEY':
      return 'The server is missing its Gemini API key, so I can\'t process requests yet.';
    default:
      return 'The AI service had a problem. Please try again in a moment.';
  }
}

// Human-readable description of a destructive action for the confirmation prompt,
// e.g. 'Delete task "Read chapter 5"'. Returns null if the target doesn't exist.
function describeDestructive(action, db) {
  const { id } = action.args;
  if (action.action === 'delete_task') {
    const task = db.tasks.find((t) => t.id === id);
    return task ? `Delete task "${task.title}"` : null;
  }
  if (action.action === 'delete_event') {
    const event = db.events.find((e) => e.id === id);
    return event ? `Delete event "${event.title}" (${event.start})` : null;
  }
  return null;
}

const asText = (raw) => (typeof raw === 'string' ? raw : JSON.stringify(raw));

// A comparison key for an action that ignores capitalization and extra spaces,
// so {"title":"Buy milk"} and {"title":"buy milk "} count as the same action.
const actionKey = (action) =>
  JSON.stringify(action, (key, value) => (typeof value === 'string' ? value.trim().toLowerCase() : value));

// Models sometimes repeat an action within one plan (seen in live testing:
// "add a task to buy milk" produced two create_task actions). Drop the repeats.
function dropDuplicateActions(actions) {
  const seen = new Set();
  const unique = [];
  const dropped = [];
  for (const action of actions) {
    const key = actionKey(action);
    if (seen.has(key)) dropped.push(action);
    else {
      seen.add(key);
      unique.push(action);
    }
  }
  return { unique, dropped };
}

/**
 * Handle one chat message from the user.
 *
 * @param {string} message   the user's text
 * @param {object} [ctx]     { timezone?: string, now?: Date }
 * @param {Function} [llm]   (systemPrompt, messages) => Promise<object|string>.
 *                           Defaults to Gemini; tests pass a fake.
 * @returns {Promise<{
 *   requestId: string,
 *   status: 'done' | 'needs_confirmation' | 'error',
 *   reply: string,
 *   results: Array<{action: string, ok: boolean, message: string}>,
 *   pending: Array<{id: string, action: string, description: string}>,
 *   code?: string
 * }>}
 */
export async function handleRequest(message, ctx = {}, llm = askLLM) {
  const requestId = shortId('req');
  const timezone = ctx.timezone || 'UTC';
  dropExpiredPending();
  await logEvent('request', { requestId, message, timezone });

  // 1. Build the prompt from the CURRENT data, so the model sees real ids.
  const db = await load();
  const systemPrompt = buildSystemPrompt({ now: ctx.now ?? new Date(), timezone, tasks: db.tasks, events: db.events });
  const messages = [{ role: 'user', content: message }];

  // 2. Ask the model, validate, and retry once with feedback if invalid.
  let plan = null;
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let raw;      // what the model returned (undefined if askLLM threw)
    let parsed;   // result of validation
    try {
      raw = await llm(systemPrompt, messages);
      await logEvent('model_output', { requestId, attempt, output: raw });
      parsed = parsePlan(raw);
    } catch (err) {
      const fixable = err instanceof LLMError && FIXABLE_LLM_ERRORS.has(err.code);
      if (!fixable) {
        await logEvent('llm_error', { requestId, attempt, code: err.code ?? 'UNKNOWN', error: err.message });
        return {
          requestId, status: 'error', code: err.code ?? 'LLM_ERROR',
          reply: llmFailureReply(err), results: [], pending: [],
        };
      }
      // The model answered, but with unusable output (e.g. not JSON). Treat it as a
      // validation failure so it gets one retry with feedback.
      await logEvent('model_output', { requestId, attempt, output: null, llmError: err.code });
      parsed = { ok: false, error: `${err.message} (${err.code})` };
    }

    if (parsed.ok) {
      plan = parsed.plan;
      break;
    }

    lastError = parsed.error;
    await logEvent('validation_failed', { requestId, attempt, error: parsed.error });

    // Feedback loop: show the model its own answer (if we have it) and exactly what was wrong.
    if (raw !== undefined) messages.push({ role: 'assistant', content: asText(raw) });
    messages.push({
      role: 'user',
      content:
        `Your previous response was rejected by the validator: ${parsed.error}\n` +
        'Respond again with ONLY a valid JSON object in the required format, fixing these problems. ' +
        'Use only the allowed actions and args.',
    });
  }

  if (!plan) {
    return {
      requestId, status: 'error', code: 'INVALID_PLAN',
      reply: "Sorry, I couldn't turn that into a valid action. Could you rephrase it?",
      results: [], pending: [], error: lastError,
    };
  }

  // 3. Remove repeated actions, then execute safe ones now and hold destructive ones.
  const { unique, dropped } = dropDuplicateActions(plan.actions);
  if (dropped.length > 0) {
    await logEvent('duplicates_dropped', { requestId, dropped });
  }

  const results = [];
  const held = [];

  for (const action of unique) {
    if (DESTRUCTIVE.has(action.action)) {
      const description = describeDestructive(action, await load());
      if (!description) {
        // Don't ask the user to confirm deleting something that doesn't exist.
        const result = { ok: false, message: `No ${action.action === 'delete_task' ? 'task' : 'event'} found with id "${action.args.id}".` };
        results.push({ action: action.action, ...result });
        await logEvent('action_rejected', { requestId, action, result });
        continue;
      }
      const id = shortId('pend');
      pending.set(id, { action, description, requestId, createdAt: Date.now() });
      held.push({ id, action: action.action, description });
      await logEvent('confirmation_requested', { requestId, pendingId: id, action, description });
      continue;
    }

    const result = await executeAction(action);
    results.push({ action: action.action, ...result });
    await logEvent('action_executed', { requestId, action, result });
  }

  return {
    requestId,
    status: held.length > 0 ? 'needs_confirmation' : 'done',
    reply: plan.reply,
    results,
    pending: held,
  };
}

/**
 * Approve or deny a pending destructive action. Each pending id works only once.
 *
 * @param {string} id        pending id from handleRequest()
 * @param {boolean} approve  true = run it, false = cancel it
 * @returns {Promise<{ok: boolean, status: 'executed'|'failed'|'cancelled'|'not_found', message: string}>}
 */
export async function resolvePending(id, approve) {
  dropExpiredPending();
  const item = pending.get(id);
  if (!item) {
    await logEvent('confirmation_invalid', { pendingId: id, approve });
    return { ok: false, status: 'not_found', message: 'This confirmation has expired or was already used.' };
  }

  // Remove it BEFORE executing: single use, even if the user double-clicks.
  pending.delete(id);
  await logEvent('confirmation', { requestId: item.requestId, pendingId: id, approve, description: item.description });

  if (!approve) {
    return { ok: true, status: 'cancelled', message: `Cancelled: ${item.description}.` };
  }

  const result = await executeAction(item.action);
  await logEvent('action_executed', { requestId: item.requestId, pendingId: id, action: item.action, result });
  return { ...result, status: result.ok ? 'executed' : 'failed' };
}
