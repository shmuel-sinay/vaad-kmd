import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ErrorBoundary from './components/ErrorBoundary';
import { FeedbackProvider } from './components/Feedback';
import TaskBoardPage from './pages/TaskBoardPage';
import Icon from './components/Icon';
import './styles.css';

// The task-board-only site (VITE_APP=tasks): no community app, no login, no service worker, no site name anywhere.
// The home page is the board in VITE_TASK_BOARD; #/t/<token> opens any other board.
const DEFAULT_BOARD = (import.meta.env.VITE_TASK_BOARD as string | undefined) ?? '';

function boardFromHash() {
  return /^#\/t\/([\w-]{16,})$/.exec(window.location.hash)?.[1] ?? DEFAULT_BOARD;
}

function TasksApp() {
  const [token, setToken] = useState(boardFromHash);
  useEffect(() => {
    const on = () => setToken(boardFromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  if (!token) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <span className="status-icon"><Icon name="checklist" size={32} /></span>
          <h1 className="auth-title">לוח משימות</h1>
          <p className="auth-sub">כדי להיכנס צריך קישור ללוח.</p>
        </div>
      </div>
    );
  }
  return <TaskBoardPage key={token} token={token} />;
}

// Only for showing notifications (see vite.config.ts); nothing is cached.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./task-sw.js').catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <FeedbackProvider>
        <TasksApp />
      </FeedbackProvider>
    </ErrorBoundary>
  </StrictMode>,
);
