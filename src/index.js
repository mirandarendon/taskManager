// Entry point for the backend server.
// Loads environment variables from .env, creates the Express app,
// and starts listening for HTTP requests.
import 'dotenv/config';
import express from 'express';

const app = express();
const PORT = process.env.PORT || 3000;

// Parse JSON request bodies (we'll need this once the frontend sends requests).
app.use(express.json());

// Health check: a simple route that proves the server is running.
// Render (and we) can hit this to confirm the app is up.
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
