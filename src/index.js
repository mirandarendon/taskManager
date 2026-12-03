// Entry point for the backend server.
// Loads environment variables from .env, creates the Express app,
// defines the API routes, and starts listening for HTTP requests.
import 'dotenv/config';
import express from 'express';
import { handleRequest, resolvePending } from './agent.js';
import { load } from './db.js';
import { readLog } from './logger.js';

const app = express();
const PORT = process.env.PORT || 3000;
const MAX_MESSAGE_LENGTH = 500;

// Parse JSON request bodies. The size limit stops someone from sending a giant payload.
app.use(express.json({ limit: '10kb' }));

// Maps agent error codes to HTTP status codes, so the frontend (and anyone using
// the API) can tell "slow down" apart from "server broken".
const STATUS_FOR_CODE = {
  RATE_LIMITED: 429,   // Gemini says we're sending too much: tell the client to wait
  NO_API_KEY: 500,     // server is misconfigured
  INVALID_PLAN: 422,   // the model's answer failed validation twice
};

// Health check: proves the server is running. Render can use it too.
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// Current tasks and events, so the UI can display them.
app.get('/api/state', async (req, res) => {
  const db = await load();
  res.json(db);
});

// Recent audit log entries (default 100, max 500).
app.get('/api/log', async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
  res.json({ entries: await readLog(limit) });
});

// Main endpoint: the user's chat message goes through the agent pipeline.
// Body: { message: string, timezone?: string }
app.post('/api/chat', async (req, res) => {
  const { message, timezone } = req.body ?? {};

  if (typeof message !== 'string' || message.trim() === '') {
    return res.status(400).json({ status: 'error', code: 'BAD_REQUEST', reply: 'Please type a message.' });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({
      status: 'error', code: 'MESSAGE_TOO_LONG',
      reply: `Messages can be at most ${MAX_MESSAGE_LENGTH} characters (yours is ${message.length}).`,
    });
  }
  const tz = typeof timezone === 'string' && timezone.length <= 64 ? timezone : 'UTC';

  const result = await handleRequest(message.trim(), { timezone: tz });

  if (result.status === 'error') {
    const httpStatus = STATUS_FOR_CODE[result.code] ?? 502; // 502 = upstream (Gemini) problem
    if (httpStatus === 429) res.set('Retry-After', '10');  // standard header: "try again in 10s"
    return res.status(httpStatus).json(result);
  }
  res.json(result);
});

// Approve or deny a pending destructive action.
// Body: { id: string, approve: boolean }
app.post('/api/confirm', async (req, res) => {
  const { id, approve } = req.body ?? {};
  if (typeof id !== 'string' || typeof approve !== 'boolean') {
    return res.status(400).json({ ok: false, status: 'bad_request', message: 'Expected { id: string, approve: boolean }.' });
  }
  const result = await resolvePending(id, approve);
  const httpStatus = result.status === 'not_found' ? 404 : 200;
  res.status(httpStatus).json(result);
});

// Unknown /api routes get a JSON 404 instead of an HTML page.
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, message: `No route for ${req.method} ${req.originalUrl}` });
});

// Last-resort error handler: anything that throws (e.g. malformed JSON body, corrupted db.json)
// becomes a JSON error instead of crashing the server or leaking a stack trace.
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[server]', err);
  res.status(status).json({
    status: 'error',
    code: status === 400 ? 'BAD_REQUEST' : 'SERVER_ERROR',
    reply: status === 400 ? 'The request body was not valid JSON.' : 'Something went wrong on the server.',
  });
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
