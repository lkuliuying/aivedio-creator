import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

const el = document.getElementById('root');
if (!el) throw new Error('页面缺少 #root');
const Director = lazy(() => import('./director/Director.tsx'));
createRoot(el).render(
  <StrictMode>
    {window.studio ? <Suspense fallback={null}><Director /></Suspense> : <App />}
  </StrictMode>,
);
