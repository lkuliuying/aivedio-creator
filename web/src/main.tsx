import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import './styles/layers.css';
import './styles/tokens.css';
import './styles.css';

const el = document.getElementById('root');
if (!el) throw new Error('页面缺少 #root');
const Director = lazy(() => import('./director/Director.tsx'));
const LegacyApp = lazy(() => import('./App.tsx').then((m) => ({ default: m.App })));
const DevAgentation = import.meta.env.DEV
  ? lazy(() => import('agentation').then((m) => ({ default: m.Agentation })))
  : null;

createRoot(el).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <Suspense fallback={null}>
        {window.studio ? <Director /> : <LegacyApp />}
      </Suspense>
      {DevAgentation ? (
        <Suspense fallback={null}>
          <DevAgentation />
        </Suspense>
      ) : null}
    </MotionConfig>
  </StrictMode>,
);
