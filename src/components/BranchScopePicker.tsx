import { useEffect, useState } from 'react'
import { MapPin, X } from 'lucide-react'
import { api, type Branch } from '../api'
import { branchLabel, onlyOfficialBranches } from '../utils/branches'
import { setBranchScope, useBranchScope } from '../utils/branchScope'
import './branch-scope.css'

/**
 * Seletor da Visão geral (só administrador): escolhe a filial que o painel inteiro mostra. Ao trocar, todas as telas
 * recarregam já filtradas; volta para "Todas as filiais" quando o painel é fechado.
 */
export function BranchScopePicker({ credentials }: { credentials: string }) {
  const scope = useBranchScope()
  const [branches, setBranches] = useState<Branch[]>([])
  useEffect(() => {
    let active = true
    void api.allBranches(credentials).then(data => { if (active) setBranches(data) }).catch(() => {})
    return () => { active = false }
  }, [credentials])
  const options = onlyOfficialBranches(branches, branch => branch.name)
  return <label className={`branch-scope-picker${scope ? ' is-scoped' : ''}`}>
    <MapPin size={16} aria-hidden="true" /><span className="sr-only">Filial do painel</span>
    <select value={scope?.id ?? ''} onChange={event => {
      const picked = options.find(branch => branch.id === event.target.value)
      setBranchScope(picked ? { id: picked.id, name: branchLabel(picked.name) } : null)
    }}>
      <option value="">Todas as filiais</option>
      {scope && !options.some(branch => branch.id === scope.id) && <option value={scope.id}>{scope.name}</option>}
      {options.map(branch => <option key={branch.id} value={branch.id}>{branchLabel(branch.name)}</option>)}
    </select>
  </label>
}

/** Aviso em todas as telas enquanto o painel mostra uma filial só. */
export function BranchScopeBanner() {
  const scope = useBranchScope()
  if (!scope) return null
  return <div className="branch-scope-banner" role="status">
    <MapPin size={16} aria-hidden="true" />
    <span>Mostrando só a filial <strong>{scope.name}</strong></span>
    <button type="button" onClick={() => setBranchScope(null)}><X size={14} /> Ver todas</button>
  </div>
}

/** "Todas as filiais" dos seletores das telas: some enquanto o painel mostra uma filial só. */
export function AllBranchesOption({ value }: { value: string }) {
  const scope = useBranchScope()
  return scope ? null : <option value={value}>Todas as filiais</option>
}
