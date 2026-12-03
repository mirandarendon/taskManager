// End-to-end tests for the agent pipeline, using a FAKE LLM.
// A fake LLM returns scripted answers, so tests are fast, free, repeatable,
// and can simulate bad model behavior on purpose.
//
// Run with:  npm test
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Point the DB and audit log at a temporary folder BEFORE importing app code,
// because db.js and logger.js read these env vars when they load.
const tmp = await mkdtemp(path.join(tmpdir(), 'taskmgr-test-'));
process.env.DB_PATH = path.join(tmp, 'db.json');
process.env.LOG_PATH = path.join(tmp, 'audit.log');

const { handleRequest, resolvePending } = await import('../src/agent.js');
const { load, save } = await import('../src/db.js');
const { readLog } = await import('../src/logger.js');
const { executeAction } = await import('../src/executor.js');
const { LLMError } = await import('../src/llm.js');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a fake LLM that returns the given responses in order.
 * A response can be an object, a string (raw text), or an Error (thrown).
 * fake.calls records what the agent sent on each call.
 */
function fakeLLM(...responses) {
  const fake = async (systemPrompt, messages) => {
    fake.calls.push({ systemPrompt, messages: structuredClone(messages) });
    if (responses.length === 0) throw new Error('fake LLM called more times than expected');
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  fake.calls = [];
  return fake;
}

const plan = (reply, ...actions) => ({ reply, actions });
const CTX = { timezone: 'America/Los_Angeles', now: new Date('2026-12-03T17:00:00Z') };
const logTypes = async () => (await readLog(1000)).map((e) => e.type);

async function seedTask(title) {
  await executeAction({ action: 'create_task', args: { title } });
  return (await load()).tasks.find((t) => t.title === title);
}

// Fresh, empty database and log before every test.
beforeEach(async () => {
  await save({ tasks: [], events: [] });
  await writeFile(process.env.LOG_PATH, '');
});

after(async () => {
  await rm(tmp, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('valid create: executes immediately and logs every step', async () => {
  const llm = fakeLLM(plan("I'll add it.", { action: 'create_task', args: { title: 'Read chapter 5', priority: 'high' } }));

  const res = await handleRequest('add read chapter 5, high priority', CTX, llm);

  assert.equal(res.status, 'done');
  assert.equal(res.reply, "I'll add it.");
  assert.deepEqual(res.results.map((r) => r.ok), [true]);
  assert.equal(llm.calls.length, 1);

  const { tasks } = await load();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, 'Read chapter 5');
  assert.equal(tasks[0].priority, 'high');

  // The prompt the model saw included the user's timezone.
  assert.match(llm.calls[0].systemPrompt, /America\/Los_Angeles/);
  assert.deepEqual(await logTypes(), ['request', 'model_output', 'action_executed']);
});

test('invalid JSON twice: gives up after one retry, changes nothing', async () => {
  const llm = fakeLLM('Sure! I added your task.', '```json\n{ broken json\n```');

  const res = await handleRequest('add a task', CTX, llm);

  assert.equal(res.status, 'error');
  assert.equal(res.code, 'INVALID_PLAN');
  assert.equal(llm.calls.length, 2);
  assert.equal((await load()).tasks.length, 0);
  const types = await logTypes();
  assert.equal(types.filter((t) => t === 'validation_failed').length, 2);
});

test('unknown action is rejected and never executed', async () => {
  const evil = plan('ok', { action: 'drop_database', args: {} });
  const llm = fakeLLM(evil, evil);

  const res = await handleRequest('wipe everything', CTX, llm);

  assert.equal(res.status, 'error');
  assert.equal(res.code, 'INVALID_PLAN');
  assert.match(res.error, /Invalid discriminator value/);
  assert.ok(!(await logTypes()).includes('action_executed'));
});

test('retry with feedback: model fixes its mistake on the second try', async () => {
  const task = await seedTask('Read chapter 5');
  const llm = fakeLLM(
    // The real mistake Gemini made in Step 2: "id" outside "args".
    { reply: 'Done.', actions: [{ action: 'complete_task', id: task.id }] },
    plan("I'll mark it done.", { action: 'complete_task', args: { id: task.id } })
  );

  const res = await handleRequest('I finished chapter 5', CTX, llm);

  assert.equal(res.status, 'done');
  assert.equal(llm.calls.length, 2);
  assert.equal((await load()).tasks[0].completed, true);

  // Second call = original message + model's bad answer + validator feedback.
  const retryMessages = llm.calls[1].messages;
  assert.equal(retryMessages.length, 3);
  assert.deepEqual(retryMessages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(retryMessages[0].content, 'I finished chapter 5');
  assert.match(retryMessages[2].content, /rejected by the validator/);
  assert.match(retryMessages[2].content, /Unrecognized key: "id"/);
});

test('BAD_JSON error from the LLM layer also triggers a retry', async () => {
  const llm = fakeLLM(
    new LLMError('The AI returned invalid JSON.', { code: 'BAD_JSON' }),
    plan("I'll add it.", { action: 'create_task', args: { title: 'Laundry' } })
  );

  const res = await handleRequest('add laundry', CTX, llm);

  assert.equal(res.status, 'done');
  assert.equal(llm.calls.length, 2);
  // No fake "assistant" turn is invented when we never got the model's text.
  assert.deepEqual(llm.calls[1].messages.map((m) => m.role), ['user', 'user']);
});

test('delete needs confirmation: nothing is deleted yet', async () => {
  const task = await seedTask('Old task');
  const llm = fakeLLM(plan("I'll delete it.", { action: 'delete_task', args: { id: task.id } }));

  const res = await handleRequest('delete old task', CTX, llm);

  assert.equal(res.status, 'needs_confirmation');
  assert.equal(res.pending.length, 1);
  assert.equal(res.pending[0].action, 'delete_task');
  assert.equal(res.pending[0].description, 'Delete task "Old task"');
  assert.equal((await load()).tasks.length, 1, 'task must still exist');
  assert.ok((await logTypes()).includes('confirmation_requested'));
});

test('safe actions run while deletes in the same message wait', async () => {
  const task = await seedTask('Old task');
  const llm = fakeLLM(plan('ok',
    { action: 'create_task', args: { title: 'New task' } },
    { action: 'delete_task', args: { id: task.id } }
  ));

  const res = await handleRequest('replace old task with new task', CTX, llm);

  assert.equal(res.status, 'needs_confirmation');
  assert.equal(res.results.length, 1);
  assert.equal((await load()).tasks.length, 2, 'new task created, old one not yet deleted');
});

test('deny: cancels the delete, and the id cannot be reused', async () => {
  const task = await seedTask('Keep me');
  const llm = fakeLLM(plan('ok', { action: 'delete_task', args: { id: task.id } }));
  const { pending } = await handleRequest('delete keep me', CTX, llm);

  const denied = await resolvePending(pending[0].id, false);
  assert.equal(denied.status, 'cancelled');
  assert.equal((await load()).tasks.length, 1);

  const again = await resolvePending(pending[0].id, true);
  assert.equal(again.status, 'not_found', 'a denied confirmation cannot be approved later');
  assert.equal((await load()).tasks.length, 1);
});

test('approve: deletes, and the id is single use', async () => {
  const task = await seedTask('Delete me');
  const llm = fakeLLM(plan('ok', { action: 'delete_task', args: { id: task.id } }));
  const { pending } = await handleRequest('delete it', CTX, llm);

  const approved = await resolvePending(pending[0].id, true);
  assert.equal(approved.status, 'executed');
  assert.equal(approved.ok, true);
  assert.equal((await load()).tasks.length, 0);

  const again = await resolvePending(pending[0].id, true);
  assert.equal(again.status, 'not_found');

  const types = await logTypes();
  assert.ok(types.includes('confirmation'));
  assert.equal(types.at(-1), 'confirmation_invalid');
});

test('bad id: delete of a missing item is rejected without asking for confirmation', async () => {
  const llm = fakeLLM(plan('ok', { action: 'delete_task', args: { id: 'task_doesnotexist' } }));

  const res = await handleRequest('delete ghost', CTX, llm);

  assert.equal(res.status, 'done');
  assert.equal(res.pending.length, 0);
  assert.equal(res.results[0].ok, false);
  assert.match(res.results[0].message, /No task found/);
});

test('bad id: update of a missing item fails cleanly', async () => {
  const llm = fakeLLM(plan('ok', { action: 'complete_task', args: { id: 'task_nope' } }));

  const res = await handleRequest('finish ghost', CTX, llm);

  assert.equal(res.results[0].ok, false);
  assert.match(res.results[0].message, /No task found/);
});

test('made-up pending id is rejected', async () => {
  const res = await resolvePending('pend_fake', true);
  assert.equal(res.status, 'not_found');
});

test('duplicate actions in one plan run only once (real Gemini bug)', async () => {
  const llm = fakeLLM(plan("I'll add it.",
    { action: 'create_task', args: { title: 'Buy milk', due: '2026-12-04' } },
    { action: 'create_task', args: { title: 'buy milk', due: '2026-12-04' } }
  ));

  const res = await handleRequest('Add a task to buy milk tomorrow', CTX, llm);

  assert.equal(res.results.length, 1);
  assert.equal((await load()).tasks.length, 1);
  assert.ok((await logTypes()).includes('duplicates_dropped'));
});

test('rate limit from the LLM: returns a friendly error, no retry with feedback', async () => {
  const llm = fakeLLM(new LLMError('rate limited', { code: 'RATE_LIMITED', status: 429 }));

  const res = await handleRequest('add a task', CTX, llm);

  assert.equal(res.status, 'error');
  assert.equal(res.code, 'RATE_LIMITED');
  assert.match(res.reply, /wait/);
  assert.equal(llm.calls.length, 1);
  assert.ok((await logTypes()).includes('llm_error'));
});
