/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * The Content-Security-Policy of the built site (security review H1). It is written into
 * index.html at build time because it must name the Supabase origin exactly, and that differs per
 * environment (VITE_SUPABASE_URL). Build only: the dev server needs inline scripts for hot reload.
 * frame-ancestors, HSTS and the other response headers cannot be set from a <meta>; they are in
 * vercel.json.
 */
export function contentSecurityPolicy(supabaseUrl: string): string {
  const supabase = new URL(supabaseUrl).origin;
  return [
    "default-src 'self'",
    // No inline or remote scripts: an injected <script> or event handler does not run.
    "script-src 'self'",
    // Tailwind is a stylesheet; React sets a few style attributes (progress bars).
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    // Product pictures and receipts come from Supabase Storage.
    `img-src 'self' data: blob: ${supabase}`,
    // The API is same-origin; Auth and the signed upload links are on Supabase.
    `connect-src 'self' ${supabase}`,
    // A PDF receipt is shown in an <object> from a signed Storage link.
    `object-src ${supabase}`,
    `frame-src ${supabase}`,
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

function cspPlugin(supabaseUrl: string): Plugin {
  return {
    name: 'wonwoo-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: contentSecurityPolicy(supabaseUrl),
        },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [react(), tailwindcss(), cspPlugin(env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321')],
    build: {
      // No source maps in the production bundle.
      sourcemap: false,
      rollupOptions: {
        output: {
          // Libraries in their own files: they change less often than the shop's code, so a
          // returning visitor keeps them cached across deploys. (The admin area is split off by
          // the router's lazy routes.)
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/]node_modules[\\/]@supabase[\\/]/.test(id)) return 'supabase';
            if (/[\\/]node_modules[\\/]zod[\\/]/.test(id)) return 'zod';
            return 'vendor';
          },
        },
      },
    },
    server: {
      port: 5173,
      // Same-origin in production (Vercel Services); mimic it in dev.
      proxy: { '/api': { target: 'http://localhost:3001', changeOrigin: true } },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      css: false,
    },
  };
});
