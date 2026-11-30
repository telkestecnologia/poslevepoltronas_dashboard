import { useMemo } from 'react'
import type { MenuSummary } from '../api'
import type { Page } from '../types'

/**
 * Números em vermelho no menu (os mesmos do app): conversas que precisam de resposta em Atendimento, entregas e
 * retiradas de hoje na Agenda e dúvidas sem resposta em O que a Isa sabe. Vêm do resumo do menu (useMenuSummary).
 */
export function useMenuCounts(summary: MenuSummary | null): Partial<Record<Page, number>> {
  return useMemo(() => summary ? {
    conversations: summary.conversationsNeedingAttention,
    agenda: summary.agendaToday,
    ai: summary.unanswered,
  } : {}, [summary])
}
