// Two builds from one codebase: the community site, or (VITE_APP=tasks) a standalone task-board site.
// The condition is fixed at build time, so the other app is dropped from the bundle entirely.
if (import.meta.env.VITE_APP === 'tasks') import('./tasksMain');
else import('./fullMain');
