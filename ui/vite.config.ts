import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev-/Preview-Proxy: /api geht an das lokale Steuer-Backend (im LXC 127.0.0.1:3000).
// Für lokale Tests: VITE_API_TARGET=http://10.120.1.20:3101 npm run preview
const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:3000';
const proxy = {
  '/api': {
    target: apiTarget,
    changeOrigin: true,
    // Optionaler Basic-Auth-Header für Tests gegen eine geschützte Instanz
    headers: process.env.VITE_API_AUTH ? { Authorization: process.env.VITE_API_AUTH } : undefined,
  },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 4173, host: '127.0.0.1', proxy },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
  },
});
