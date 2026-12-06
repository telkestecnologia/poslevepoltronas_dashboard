// Envia os erros do painel para o backend (/api/client-errors), que os grava no Error Reporting do GCP e avisa a equipe
// por e-mail. Sem isso, um erro no pagamento deixava a tela branca e ninguém ficava sabendo.
const APP = 'painel'
const MAX_REPORTS_PER_PAGE = 10

const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
const release = import.meta.env.VITE_RELEASE || 'local'
const seen = new Set<string>()

/** Caminho da página sem query string e sem tokens (links de contrato e pagamento levam um token pessoal no caminho). */
function pagePath() {
  return window.location.origin + window.location.pathname.replace(/[A-Za-z0-9_-]{20,}/g, ':token')
}

function asError(value: unknown): Error {
  if (value instanceof Error) return value
  if (typeof value === 'string') return new Error(value)
  try {
    return new Error(JSON.stringify(value))
  } catch {
    return new Error(String(value))
  }
}

export function reportError(value: unknown, kind: string, extraStack?: string) {
  const error = asError(value)
  if (import.meta.env.DEV) {
    console.error(`[${kind}]`, error)
    return
  }
  // Erro de script de outro domínio chega sem detalhe nenhum: não ajuda a corrigir.
  if (!baseUrl || error.message === 'Script error.') return
  const key = `${kind}|${error.message}`
  if (seen.has(key) || seen.size >= MAX_REPORTS_PER_PAGE) return
  seen.add(key)
  const body = JSON.stringify({
    app: APP,
    release,
    kind,
    message: `${error.name}: ${error.message}`,
    stack: [error.stack, extraStack].filter(Boolean).join('\n').slice(0, 8000),
    url: pagePath(),
  })
  try {
    // keepalive: o envio continua mesmo se a pessoa fechar ou recarregar a página.
    void fetch(`${baseUrl}/api/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Monitoramento nunca pode quebrar a página.
  }
}

/** Erros fora da renderização do React: eventos, timers e promessas sem catch. */
export function installGlobalErrorHandlers() {
  window.addEventListener('error', (event) => reportError(event.error ?? event.message, 'window'))
  window.addEventListener('unhandledrejection', (event) => reportError(event.reason, 'promise'))
}
