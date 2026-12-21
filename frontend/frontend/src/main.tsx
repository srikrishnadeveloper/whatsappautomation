import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import './index.css'
import { startBrowserLogger } from './services/browserLogger'

// Mirror every backend console.log into browser DevTools → Console.
// Development-only: in production builds this would stream server-internal
// pipeline logs (potentially carrying message-derived diagnostics) into
// every user's browser console and hold an SSE connection open for no
// product reason. Dev harnesses run vite dev, so demo debugging is unaffected.
if (import.meta.env.DEV) {
  startBrowserLogger()
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)

// Register the service worker in production only — in dev it would cache
// stale bundles and confuse HMR.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service worker registration failed:', err)
    })
  })
}
