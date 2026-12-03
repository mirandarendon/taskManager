// Validation layer: turns the LLM's raw output into a trusted, well-typed "plan",
// or a clear error. Nothing reaches the executor without passing through here.
import { z } from 'zod';

export const MAX_ACTIONS = 10;

// Actions that permanently remove data. The app must ask the user to confirm these.
export const DESTRUCTIVE = new Set(['delete_task', 'delete_event']);

// ---------------------------------------------------------------------------
// Reusable field schemas
// ---------------------------------------------------------------------------
const Id = z.string().trim().min(1).max(100);
const Title = z.string().trim().min(1, 'title cannot be empty').max(200);
const Notes = z.string().max(2000);
const Location = z.string().max(200);
const Priority = z.enum(['low', 'medium', 'high']);

// Datetimes MUST include a timezone offset ("...-08:00" or "...Z"), so a time
// like "15:00" is never ambiguous about which timezone it means.
const DateTime = z.iso.datetime({ offset: true });

// A due date can be a plain date ("2026-12-04") or a full datetime.
const Due = z.union([z.iso.date(), DateTime]);

// For update_* actions: "id" plus at least one field to change.
const hasChange = (args) => Object.keys(args).some((k) => k !== 'id');
const NOTHING_TO_UPDATE = 'update must change at least one field besides id';

// ---------------------------------------------------------------------------
// One strict schema per action. "strict" = unknown keys are rejected,
// so the model can't sneak in fields we never asked for.
// ---------------------------------------------------------------------------
const action = (name, args) => z.strictObject({ action: z.literal(name), args });

export const ActionSchema = z.discriminatedUnion('action', [
  action('create_task', z.strictObject({
    title: Title,
    notes: Notes.optional(),
    due: Due.optional(),
    priority: Priority.optional(),
  })),
  action('update_task', z.strictObject({
    id: Id,
    title: Title.optional(),
    notes: Notes.optional(),
    due: Due.nullable().optional(), // null = remove the due date
    priority: Priority.optional(),
  }).refine(hasChange, NOTHING_TO_UPDATE)),
  action('complete_task', z.strictObject({ id: Id })),
  action('delete_task', z.strictObject({ id: Id })),
  action('create_event', z.strictObject({
    title: Title,
    start: DateTime,
    end: DateTime,
    location: Location.optional(),
    notes: Notes.optional(),
  })),
  action('update_event', z.strictObject({
    id: Id,
    title: Title.optional(),
    start: DateTime.optional(),
    end: DateTime.optional(),
    location: Location.optional(),
    notes: Notes.optional(),
  }).refine(hasChange, NOTHING_TO_UPDATE)),
  action('delete_event', z.strictObject({ id: Id })),
]);

export const PlanSchema = z.strictObject({
  reply: z.string().max(2000),
  actions: z.array(ActionSchema).max(MAX_ACTIONS, `too many actions (max ${MAX_ACTIONS})`),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Models sometimes wrap JSON in markdown fences (```json ... ```) despite instructions.
export function stripCodeFences(text) {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/);
  return match ? match[1].trim() : trimmed;
}

// Turn zod's issue list into one readable line, e.g.
// "actions.0.args.end: Invalid ISO datetime; actions.1.action: Invalid discriminator value"
export function formatIssues(error) {
  return error.issues
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ');
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * Parse and validate the LLM's output.
 * Accepts the raw text, or an already-parsed object (askLLM() in llm.js already
 * calls JSON.parse, so either can be passed in).
 *
 * @param {string|object} rawText
 * @returns {{ok: true, plan: {reply: string, actions: Array}} | {ok: false, error: string}}
 */
export function parsePlan(rawText) {
  let data = rawText;

  if (typeof rawText === 'string') {
    try {
      data = JSON.parse(stripCodeFences(rawText));
    } catch {
      return { ok: false, error: 'Response was not valid JSON.' };
    }
  }

  const result = PlanSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: `Invalid plan: ${formatIssues(result.error)}` };
  }
  return { ok: true, plan: result.data };
}
