import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_APP=tasks builds the standalone task-board site: a neutral title and icon, and none of the
// community site's public files (manifest, service worker, icons, banner).
function tasksSite(): Plugin {
  return {
    name: 'tasks-site',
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
