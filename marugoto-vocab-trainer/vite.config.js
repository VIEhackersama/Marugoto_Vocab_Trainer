import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { supervisorBridgePlugin } from './scripts/supervisorBridge.js';

export default defineConfig({
  plugins: [react(), supervisorBridgePlugin()],
  server: {
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        configure(proxy) {
          proxy.on('error', (_err, _req, res) => {
            if (res && typeof res.writeHead === 'function' && !res.headersSent && !res.writableEnded) {
              res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                error: 'Máy chủ backend đang ngoại tuyến hoặc đang khởi động lại.',
                backendOffline: true,
              }));
            }
          });
        },
      },
    },
  },
});
