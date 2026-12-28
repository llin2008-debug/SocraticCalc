import React from 'react';
import ReactDOM from 'react-dom/client';
import 'katex/dist/katex.min.css';
import App from './App';
import { AppErrorBoundary } from './components/common/AppErrorBoundary';
import { installVitePreloadErrorGuard } from './lib/pwa/preloadGuard';
import './index.css';

installVitePreloadErrorGuard();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);
