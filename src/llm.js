// LLM wrapper: the ONLY file that talks to Gemini.
// Everything else in the app calls askLLM() and gets back a parsed JSON object,
// or a clear LLMError explaining what went wrong.
import { GoogleGenAI } from '@google/genai';

const MAX_RETRIES = 3;        // retries AFTER the first attempt (so up to 4 calls total)
const BASE_DELAY_MS = 1000;   // backoff: ~1s, ~2s, ~4s
const TEMPERATURE = 0.2;      // low = more predictable, consistent JSON

// A custom error type so callers (routes, UI) can tell failure kinds apart
// using `err.code` instead of parsing error messages.
export class LLMError extends Error {
  constructor(message, { code, status, cause } = {}) {
    super(message);
    this.name = 'LLMError';
    this.code = code;     // e.g. 'RATE_LIMITED', 'BAD_JSON'
    this.status = status; // HTTP status from Gemini, if there was one
    this.cause = cause;   // the original error, for debugging
  }
}

// Create the Gemini client lazily (on first use) instead of at import time.
// That way the server can still start even if GEMINI_API_KEY isn't set yet;
// only LLM calls will fail, with a clear message.
let client = null;
function getClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw new LLMError('GEMINI_API_KEY is not set. Add it to your .env file.', {
      code: 'NO_API_KEY',
    });
  }
  if (!client) {
    client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return client;
}

// 429 = rate limited / quota exceeded; 5xx = Google's server had a problem.
// Both are usually temporary, so trying again later can succeed.
// 4xx errors like 400 (bad request) or 403 (bad key) will fail every time, so we don't retry them.
function isRetryable(status) {
  return status === 429 || (status >= 500 && status < 600);
}

// Exponential backoff with jitter: 1s, 2s, 4s, plus up to 250ms of randomness
// so that many clients that failed together don't all retry at the same instant.
function backoffDelay(attempt) {
  return BASE_DELAY_MS * 2 ** attempt + Math.floor(Math.random() * 250);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Convert our simple chat format into the shape Gemini expects.
//   ours:   { role: 'user' | 'assistant', content: 'text' }
//   Gemini: { role: 'user' | 'model',     parts: [{ text: 'text' }] }
function toGeminiContents(messages) {
  return messages.map((m) => ({
    role: m.role === 'assistant' || m.role === 'model' ? 'model' : 'user',
    parts: [{ text: String(m.content) }],
  }));
}

/**
 * Send a conversation to Gemini and get back a parsed JSON object.
 *
 * @param {string} systemPrompt  Instructions that tell the model how to behave and what JSON to return.
 * @param {Array<{role: 'user'|'assistant', content: string}>} messages  The conversation so far.
 * @returns {Promise<any>} The model's reply, already parsed from JSON.
 * @throws {LLMError} with code NO_API_KEY | RATE_LIMITED | UPSTREAM_ERROR | REQUEST_FAILED | EMPTY_RESPONSE | BAD_JSON
 */
export async function askLLM(systemPrompt, messages) {
  const ai = getClient();
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

  const request = {
    model,
    contents: toGeminiContents(messages),
    config: {
      systemInstruction: systemPrompt,
      responseMimeType: 'application/json', // forces the model to reply with JSON only
      temperature: TEMPERATURE,
    },
  };

  let response;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await ai.models.generateContent(request);
      break; // success, leave the retry loop
    } catch (err) {
      const status = err?.status;

      if (isRetryable(status) && attempt < MAX_RETRIES) {
        const delay = backoffDelay(attempt);
        console.warn(
          `[llm] Gemini returned ${status}; retry ${attempt + 1}/${MAX_RETRIES} in ${delay}ms`
        );
        await sleep(delay);
        continue;
      }

      // Out of retries, or an error that retrying won't fix.
      if (status === 429) {
        throw new LLMError('The AI service is rate-limited right now. Please wait a moment and try again.', {
          code: 'RATE_LIMITED', status, cause: err,
        });
      }
      if (isRetryable(status)) {
        throw new LLMError('The AI service is temporarily unavailable. Please try again shortly.', {
          code: 'UPSTREAM_ERROR', status, cause: err,
        });
      }
      throw new LLMError(`AI request failed: ${err?.message ?? 'unknown error'}`, {
        code: 'REQUEST_FAILED', status, cause: err,
      });
    }
  }

  const text = response.text;
  if (!text) {
    // Can happen if the reply was blocked by safety filters or cut off.
    throw new LLMError('The AI returned an empty response.', { code: 'EMPTY_RESPONSE' });
  }

  try {
    return JSON.parse(text);
  } catch (err) {
    throw new LLMError('The AI returned invalid JSON.', { code: 'BAD_JSON', cause: err });
  }
}
