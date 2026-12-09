import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { SavedToast } from './components/SavedToast'
import { autoRequestNotifications } from './features/profile/NotificationToggle'
import { ErrorBoundary } from './monitoring/ErrorBoundary'
import { installGlobalErrorHandlers } from './monitoring/reportError'
import './styles.css'
import './styles-partner.css'
// Tema só do computador (a partir de 901px); o celular continua igual.
import './desktop-theme.css'

installGlobalErrorHandlers()

// Notificações já ativadas: pede a permissão no primeiro clique no painel.
autoRequestNotifications()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
      <SavedToast />
    </ErrorBoundary>
  </React.StrictMode>,
)
