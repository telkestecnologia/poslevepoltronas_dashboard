import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reportError } from './reportError'

type Props = { children: ReactNode }
type State = { failed: boolean }

/** Um erro de renderização mostra esta tela (em vez da página branca) e é enviado para a equipe. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, 'render', info.componentStack ?? undefined)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, fontFamily: 'system-ui, sans-serif', textAlign: 'center' }}>
        <div style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Algo deu errado nesta página</h1>
          <p style={{ margin: '0 0 20px', color: '#555' }}>A equipe já foi avisada. Recarregue para tentar de novo.</p>
          <button type="button" onClick={() => window.location.reload()}
            style={{ padding: '12px 24px', fontSize: 16, borderRadius: 8, border: 0, background: '#1f4fa3', color: '#fff', cursor: 'pointer' }}>
            Recarregar
          </button>
        </div>
      </div>
    )
  }
}
