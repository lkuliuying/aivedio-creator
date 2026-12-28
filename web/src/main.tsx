import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { App } from './App.tsx';
import './styles.css';

const el = document.getElementById('root');
if (!el) throw new Error('页面缺少 #root');
const Director = lazy(() => import('./director/Director.tsx'));
const DevAgentation = import.meta.env.DEV
  ? lazy(() => import('agentation').then((m) => ({ default: m.Agentation })))
  : null;

createRoot(el).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      {window.studio ? <Suspense fallback={null}><Director /></Suspense> : <App />}
      {DevAgentation ? (
        <Suspense fallback={null}>
          <DevAgentation />
        </Suspense>
      ) : null}
    </MotionConfig>
  </StrictMode>,
);
