import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_APP=tasks builds the standalone task-board site: a neutral title and icon, and none of the
// community site's public files (manifest, service worker, icons, banner).
function tasksSite(): Plugin {
  return {
    name: 'tasks-site',
    // A minimal service worker, only so phones can show notifications (they refuse `new Notification`).
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'task-sw.js',
        source: `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || self.registration.scope);
  }));
});
`,
      });
    },
    transformIndexHtml(html) {
      return html
        .replace(/<title>[^<]*<\/title>/, '<title>לוח משימות</title>')
        .replace(/\s*<link rel="manifest"[^>]*>/, '')
        .replace(/\s*<link rel="apple-touch-icon"[^>]*>/, '')
        .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='6' fill='%230b57d0'/%3E%3Cpath d='M10 15.2 6.8 12l-1.1 1.1 4.3 4.3 8.6-8.6-1.1-1.1z' fill='white'/%3E%3C/svg%3E" />`);
    },
  };
}

// Relative base so the build works on GitHub Pages under /<repo>/ and on any other host.
export default defineConfig(({ mode }) => {
  // loadEnv also picks up VITE_* variables set in the shell (e.g. on the host's build settings).
  const tasks = loadEnv(mode, '.', 'VITE_').VITE_APP === 'tasks';
  return {
    plugins: [react(), ...(tasks ? [tasksSite()] : [])],
    base: './',
    publicDir: tasks ? false : 'public',
  };
});
