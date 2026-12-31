import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { handleApiRequest } from './server/router.ts';

const apiMiddleware = () => {
  return async (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    next: () => void,
  ) => {
    try {
      const handled = await handleApiRequest(req, res, { rootDir: process.cwd() });
      if (!handled) next();
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message.slice(0, 200) : 'API error' }));
      }
    }
  };
};

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'agentshield-audit-api',
      configureServer(server) {
        server.middlewares.use(apiMiddleware());
      },
      configurePreviewServer(server) {
        server.middlewares.use(apiMiddleware());
      },
    },
  ],
  build: {
    target: 'es2020',
    // Three.js + drei are lazy-loaded in a dedicated chunk (~1.05 MB raw, ~297 kB gzip).
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three', '@react-three/fiber', '@react-three/drei'],
          motion: ['framer-motion'],
        },
      },
    },
  },
});
