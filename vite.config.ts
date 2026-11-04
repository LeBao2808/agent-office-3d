import { defineConfig } from 'vitest/config';

// During `npm run dev`, forward live-mode requests to a bridge started with `npm run bridge`.
const bridge = `http://127.0.0.1:${process.env.AGENT_OFFICE_PORT ?? 4317}`;

export default defineConfig({
  build: { chunkSizeWarningLimit: 1000 },
  server: {
    proxy: {
      '/events': { target: bridge, changeOrigin: true },
      '/hook': { target: bridge, changeOrigin: true },
      '/api': { target: bridge, changeOrigin: true },
    },
  },
  // `vite preview` would inherit the proxy; keep it a plain static server (demo mode).
  preview: { proxy: {} },
  test: { include: ['tests/**/*.test.{ts,mjs}'] },
});
