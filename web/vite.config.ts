import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 3001,
    // Same-origin in dev so the httpOnly refresh cookie works without CORS gymnastics.
    proxy: Object.fromEntries(['/api', '^/r/', '/sitemap.xml', '/robots.txt'].map((p) => [p, process.env.API_PROXY ?? 'http://localhost:3000'])),
  },
  preview: { port: 4173, proxy: Object.fromEntries(['/api', '^/r/', '/sitemap.xml', '/robots.txt'].map((p) => [p, process.env.API_PROXY ?? 'http://localhost:3000'])) },
  build: {
    sourcemap: true,
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks cache across deploys; app code splits per route via lazy().
        codeSplitting: { groups: [
          { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/, priority: 30 },
          { name: 'vendor-data', test: /node_modules[\\/](@tanstack|axios|zod|react-hook-form|@hookform)[\\/]/, priority: 20 },
          { name: 'vendor-ui', test: /node_modules[\\/](motion|framer-motion|@radix-ui|lucide-react|sonner|react-helmet-async)[\\/]/, priority: 10 },
        ] },
      },
    },
  },
  test: { environment: 'jsdom', globals: true, setupFiles: ['./src/test/setup.ts'], css: false, exclude: ['e2e/**', 'node_modules/**'] },
});
