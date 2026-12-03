# Task & Calendar Agent

An AI agent that manages your tasks and calendar from plain-English messages. You type something like
*"Move my dentist appointment to Friday and mark the essay done"*, Google Gemini turns it into structured
actions, and the server validates and executes them against your data.

**Live deployment:** _add your Render URL here after deploying_

---

## Features

- **Chat-driven task and calendar management:** create, update, complete, and delete tasks; create, move, and delete events.
- **Understands relative dates** ("tomorrow at 3pm", "next Friday") in your own timezone.
- **Answers questions** about your schedule without changing anything.
- **Confirmation before deleting:** deletes are held until you click **Yes**.
- **Result feedback:** a green ✓ or red ✗ line for every action, a "Thinking…" state, and friendly error messages.
- **Audit log** of every request, model output, validation failure, confirmation, and executed action.
- **Refuses off-topic requests and prompt-injection attempts**, including instructions hidden inside task titles.

## How it works

```
You type a message
  │
  ▼
POST /api/chat ── message limited to 500 chars; browser sends its time + timezone
  │
  ▼
Agent (src/agent.js)
  1. Build the system prompt with the current time, your tasks/events, rules, and examples   (prompt.js)
  2. Ask Gemini for JSON; retry on 429/5xx with exponential backoff                         (llm.js)
  3. Validate the JSON with strict zod schemas                                               (actions.js)
       └─ invalid? Send the exact error back to the model and retry once
  4. Drop duplicate actions
  5. Safe actions (create/update/complete) → executed now                                    (executor.js → db.js)
     Deletes → held as "pending" until you approve or cancel                                 (POST /api/confirm)
  6. Every step is written to the audit log                                                  (logger.js)
  │
  ▼
UI shows the reply, ✓/✗ results, and any confirmation box
```

### Why the model's output isn't trusted

The model only **proposes** actions. Code decides what actually happens:

| Layer | Protection |
|---|---|
| Prompt | Fixed list of allowed actions; data is marked "not instructions"; refusal examples |
| Validation | Strict schemas reject unknown actions and fields, missing timezones, more than 10 actions, and made-up ids |
| Retry with feedback | One chance for the model to fix its own mistake, with the validator's exact error |
| Confirmation | Deletes never run without the user clicking **Yes**; each confirmation id works once and expires after 10 minutes |
| Executor | Validates every action again, checks that an event's end is after its start, never crashes the server |
| Audit log | Append-only record of everything that happened |

## Tech stack

- **Frontend:** React 19 + Vite
- **Backend:** Node.js 22 + Express 5 (ES modules)
- **LLM:** Google Gemini via [`@google/genai`](https://www.npmjs.com/package/@google/genai)
- **Validation:** [zod](https://zod.dev)
- **Storage:** JSON file (`data/db.json`) and JSONL audit log (`data/audit.log`)
- **Hosting:** Render

## Project structure

```
├── src/                    Backend
│   ├── index.js            Express server: API routes + serves the built frontend
│   ├── agent.js            The pipeline: prompt → LLM → validate → execute / hold for confirmation
│   ├── llm.js              Gemini client: JSON output, retries with backoff, typed errors
│   ├── prompt.js           System prompt builder (rules, allowed actions, few-shot examples)
│   ├── actions.js          zod schemas + parsePlan(); list of destructive actions
│   ├── executor.js         Runs one validated action against the database
│   ├── db.js               JSON file store (atomic writes, one change at a time)
│   └── logger.js           Append-only audit log
├── client/                 Frontend (Vite + React)
│   ├── public/favicon.svg
│   └── src/
│       ├── App.jsx         Owns app state; talks to the API
│       ├── api.js          fetch helpers (never throw)
│       ├── format.js       Date/time formatting
│       ├── styles.css
│       └── components/     ChatPanel, ConfirmBox, TaskList, CalendarView
├── test/
│   └── pipeline.test.js    End-to-end tests with a fake LLM
└── data/                   Created at runtime (gitignored): db.json, audit.log
```

## Running locally

**Requirements:** Node.js 22 or newer, and a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

1. **Install dependencies**
   ```bash
   npm install
   cd client && npm install && cd ..
   ```

2. **Create a `.env` file** in the project root:
   ```
   GEMINI_API_KEY=your-key-here
   GEMINI_MODEL=gemini-3.5-flash-lite
   ```
   `.env` is gitignored. Never commit your API key.

3. **Start the app.** For development, use two terminals:
   ```bash
   npm run dev                 # Terminal 1: backend on http://localhost:3000 (restarts on save)
   cd client && npm run dev    # Terminal 2: frontend (open the URL Vite prints)
   ```
   The Vite dev server forwards `/api` requests to the backend.

   **Or run it the way production does**, as one server on one port:
   ```bash
   npm run build && npm start  # then open http://localhost:3000
   ```

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Backend with auto-restart on file changes |
| `npm start` | Backend in production mode (also serves `client/dist`) |
| `npm run build` | Installs client dependencies and builds the frontend into `client/dist` |
| `npm test` | Runs the pipeline tests (no API key needed) |

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | Yes | Your Gemini API key |
| `GEMINI_MODEL` | No | Model name (default `gemini-3.5-flash-lite`) |
| `PORT` | No | Server port (default `3000`; Render sets it automatically) |
| `DB_PATH` | No | Path to the database file (default `data/db.json`) |
| `LOG_PATH` | No | Path to the audit log (default `data/audit.log`) |

## Testing

```bash
npm test
```

14 end-to-end tests run the whole agent pipeline with a **fake LLM** that returns scripted answers.
They're fast and free, don't need an API key, and can simulate bad model behavior on purpose.
They cover:

- a valid create
- invalid JSON
- an unknown action being rejected
- retry with validator feedback
- deletes waiting for confirmation, including approve, deny, and single-use ids
- bad ids
- duplicate actions
- rate-limit handling

Tests use a temporary folder, so they never touch your real data.

## Deploying to Render

1. Push the repository to GitHub.
2. In the [Render dashboard](https://dashboard.render.com), click **New → Web Service** and connect the repo.
3. Configure the service:

   | Setting | Value |
   |---|---|
   | Runtime | Node |
   | Build Command | `npm install && npm run build` |
   | Start Command | `npm start` |
   | Instance Type | Free |

4. Under **Environment**, add:

   | Key | Value |
   |---|---|
   | `GEMINI_API_KEY` | your key |
   | `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
   | `NODE_VERSION` | `22` |

5. Under **Advanced**, set **Health Check Path** to `/api/health`.
6. Click **Create Web Service**. When the build finishes, the app is live at your `onrender.com` URL.

Express serves both the API and the built React app, so everything runs at one URL.

## API reference

| Method | Route | Body | Returns |
|---|---|---|---|
| `GET` | `/api/health` | none | `{ ok: true }` |
| `GET` | `/api/state` | none | `{ tasks: [...], events: [...] }` |
| `GET` | `/api/log?limit=100` | none | `{ entries: [...] }`, the most recent audit log entries (max 500) |
| `POST` | `/api/chat` | `{ message, timezone?, now? }` | `{ status, reply, results, pending }` |
| `POST` | `/api/confirm` | `{ id, approve }` | `{ ok, status, message }` |

`status` from `/api/chat` is `done`, `needs_confirmation`, or `error`. Possible error responses:

| HTTP status | Meaning |
|---|---|
| `400` | Bad input, such as an empty message or one over 500 characters |
| `422` | The model's answer failed validation twice |
| `429` | Gemini rate limit, with a `Retry-After` header |
| `502` | Gemini problem |

Example:

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message":"Schedule a study group tomorrow at 4pm","timezone":"America/Los_Angeles"}'
```
```json
{
  "status": "done",
  "reply": "I'll schedule \"Study group\" for tomorrow from 4:00 to 5:00 PM.",
  "results": [{ "action": "create_event", "ok": true, "message": "Created event \"Study group\"." }],
  "pending": []
}
```

## Known limitations

- **Data doesn't persist on Render's free tier.** The filesystem is reset on every redeploy and restart, so `db.json` and `audit.log` start empty. A real deployment would use a database or a Render persistent disk.
- **Free instances sleep after about 15 minutes idle.** The first request after that can take up to a minute.
- **Single user with no login.** Anyone with the URL can view and change the data and read `/api/log`, which includes every message typed.
- **Pending confirmations live in memory.** A server restart drops them, which fails safely because nothing gets deleted.
- **Gemini free-tier rate limits** can return a "please wait" message during heavy use.
- **Daylight saving time:** dates are written with the timezone offset in effect *now*, so an event created across a daylight saving change can end up off by one hour.
