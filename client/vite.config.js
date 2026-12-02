import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // During development, forward any request starting with /api
    // to the Express backend so the frontend can call it without CORS issues.
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
