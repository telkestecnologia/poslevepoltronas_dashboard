import { useEffect, useState } from 'react'
import { api, type MenuSummary } from '../api'

const POLL_MS = 30_000

/**
 * Uma consulta leve a cada 30 s (com a aba visível) para os contadores e os círculos do menu. Antes, os dois buscavam
 * a cada 30–45 s as listas completas de conversas, pedidos ativos e dúvidas da Isa, só para contar.
 */
export function useMenuSummary(credentials: string | null): MenuSummary | null {
  const [summary, setSummary] = useState<MenuSummary | null>(null)

  useEffect(() => {
    if (!credentials) { setSummary(null); return }
    const auth = credentials
    let active = true
    async function check() {
      try {
        const fresh = await api.menuSummary(auth)
        if (active) setSummary(fresh)
      } catch {
        // Mantém os últimos números; a próxima consulta tenta de novo.
      }
    }
    void check()
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') void check() }, POLL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [credentials])

  return summary
}
