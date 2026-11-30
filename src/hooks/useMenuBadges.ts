import { useEffect, useRef, useState } from 'react'
import type { MenuSummary } from '../api'
import type { Page } from '../types'

/** Menus que recebem novidades sozinhos (o resto só muda quando alguém da equipe altera). */
export type BadgePage = Extract<Page, 'orders' | 'conversations' | 'ai'>
const BADGE_PAGES: BadgePage[] = ['orders', 'conversations', 'ai']

type Seen = Partial<Record<BadgePage, string>>

function storageKey(user: string) {
  return `posleve:menu-seen:${user}`
}

function readSeen(user: string): Seen {
  try { return JSON.parse(localStorage.getItem(storageKey(user)) ?? '{}') as Seen } catch { return {} }
}

function writeSeen(user: string, seen: Seen) {
  try { localStorage.setItem(storageKey(user), JSON.stringify(seen)) } catch { /* navegador sem armazenamento */ }
}

/**
 * Círculo vermelho nos menus com algo que chegou depois da última vez que a pessoa abriu aquele menu neste navegador:
 * pedido novo, mensagem de cliente (ou conversa pedindo atenção) e pergunta que a Isa não soube responder.
 * Na primeira vez neste navegador, tudo o que já existe conta como visto. As datas vêm do resumo do menu.
 */
export function useMenuBadges(summary: MenuSummary | null, credentials: string | null, user: string, page: Page): ReadonlySet<Page> {
  const [badges, setBadges] = useState<Set<BadgePage>>(new Set())
  const pageRef = useRef(page)
  pageRef.current = page

  // Abrir (ou estar em) um menu marca tudo dele como visto.
  useEffect(() => {
    if (!credentials || !BADGE_PAGES.includes(page as BadgePage)) return
    const seen = readSeen(user)
    writeSeen(user, { ...seen, [page]: new Date().toISOString() })
    setBadges(current => {
      if (!current.has(page as BadgePage)) return current
      const next = new Set(current)
      next.delete(page as BadgePage)
      return next
    })
  }, [credentials, page, user])

  useEffect(() => {
    if (!credentials || !summary) { if (!credentials) setBadges(new Set()); return }
    const now = new Date().toISOString()
    const seen = readSeen(user)
    const first = BADGE_PAGES.filter(key => !seen[key])
    if (first.length > 0) {
      first.forEach(key => { seen[key] = now })
      writeSeen(user, seen)
    }
    const after = (key: BadgePage, at?: string | null) => !!at && Date.parse(at) > Date.parse(seen[key] ?? now)
    const next = new Set<BadgePage>()
    if (after('orders', summary.lastOrderCreatedAt)) next.add('orders')
    if (after('conversations', summary.lastCustomerActivityAt)) next.add('conversations')
    if (after('ai', summary.lastUnansweredAt)) next.add('ai')
    // O menu aberto agora não ganha círculo: a pessoa já está vendo.
    if (BADGE_PAGES.includes(pageRef.current as BadgePage)) {
      next.delete(pageRef.current as BadgePage)
      writeSeen(user, { ...readSeen(user), [pageRef.current]: now })
    }
    setBadges(next)
  }, [summary, credentials, user])

  return badges
}
