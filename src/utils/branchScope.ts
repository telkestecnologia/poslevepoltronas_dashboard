import { useEffect, useState } from 'react'

/**
 * Filial escolhida pelo administrador na Visão geral: o painel inteiro passa a mostrar só ela (o backend recebe o
 * cabeçalho X-Filial em toda chamada). Fica só nesta aba do navegador: ao fechar o painel e voltar, começa com todas.
 */
export type BranchScope = { id: string; name: string } | null

const KEY = 'posleve.branchScope'
const EVENT = 'posleve:branch-scope'
export const BRANCH_HEADER = 'X-Filial'

export function readBranchScope(): BranchScope {
  try {
    const raw = sessionStorage.getItem(KEY)
    const parsed = raw ? JSON.parse(raw) as BranchScope : null
    return parsed && typeof parsed.id === 'string' && parsed.id ? parsed : null
  } catch {
    return null
  }
}

export function setBranchScope(scope: BranchScope) {
  try {
    if (scope) sessionStorage.setItem(KEY, JSON.stringify(scope))
    else sessionStorage.removeItem(KEY)
  } catch { /* sem armazenamento: vale só até recarregar */ }
  window.dispatchEvent(new Event(EVENT))
}

/** Cabeçalho das chamadas à API (vazio quando são todas as filiais). */
export function branchScopeHeaders(): Record<string, string> {
  const scope = readBranchScope()
  return scope ? { [BRANCH_HEADER]: scope.id } : {}
}

export function useBranchScope(): BranchScope {
  const [scope, setScope] = useState(readBranchScope)
  useEffect(() => {
    const update = () => setScope(readBranchScope())
    window.addEventListener(EVENT, update)
    return () => window.removeEventListener(EVENT, update)
  }, [])
  return scope
}
