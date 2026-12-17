import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, CheckCircle2, Link2, Unlink } from 'lucide-react'
import { api, type AsaasAccountView } from '../../api'
import { PasswordInput } from '../../components/PasswordInput'
import { announceSaved } from '../../components/SavedToast'
import { dateTimeLabel } from '../../data/orders'
import { getMessage } from '../../utils/errors'
import './branch-asaas.css'

/**
 * Recebimentos (Asaas) da filial: a conta onde caem o Pix e o cartão dos pedidos dela. O administrador cuida de
 * qualquer filial e o parceiro, das dele (o backend confere). A chave vai uma vez para o servidor e nunca volta.
 */
export function BranchAsaasCard({ credentials, branchId, branchName }: { credentials: string; branchId: string; branchName: string }) {
  const [view, setView] = useState<AsaasAccountView | null>(null)
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Trava no mesmo instante do clique: o botão desabilitado só vale depois de a tela redesenhar.
  const busy = useRef(false)

  useEffect(() => {
    let active = true
    setView(null)
    setLoadError('')
    setEditing(false)
    setApiKey('')
    setError('')
    api.asaasAccount(credentials, branchId)
      .then(result => { if (active) setView(result) })
      .catch(cause => { if (active) setLoadError(getMessage(cause)) })
    return () => { active = false }
  }, [credentials, branchId])

  async function connect(event: FormEvent) {
    event.preventDefault()
    if (busy.current || !apiKey.trim()) return
    busy.current = true
    setSaving(true)
    setError('')
    const key = apiKey.trim()
    // O campo esvazia na hora: a chave não fica na tela, nem se der erro (é só colar de novo).
    setApiKey('')
    try {
      const saved = await api.connectAsaasAccount(credentials, branchId, key)
      setView(saved)
      setEditing(false)
      announceSaved('Conta Asaas conectada.')
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  async function disconnect() {
    if (busy.current) return
    if (!window.confirm(`Desconectar a conta Asaas de ${branchName}?\n\nOs pedidos novos desta filial ficam sem pagamento online `
      + '(a equipe combina o pagamento com o cliente). As cobranças já criadas continuam valendo.')) return
    busy.current = true
    setSaving(true)
    setError('')
    try {
      setView(await api.disconnectAsaasAccount(credentials, branchId))
      setEditing(false)
      announceSaved('Conta Asaas desconectada.')
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const sandbox = view?.environment === 'sandbox'
  // Servidor de homologação que também aceita chave real: deixa claro qual das duas está ligada.
  const mixed = (view?.acceptedEnvironments?.length ?? 0) > 1
  const realOnTestServer = mixed && view?.connected && view.environment === 'production'
  return <section className="panel branch-section branch-asaas" aria-labelledby="branch-asaas-title">
    <div className="branch-asaas-head">
      <h2 id="branch-asaas-title">Recebimentos (Asaas)</h2>
      {view?.connected && <span className="branch-asaas-tag ok"><CheckCircle2 size={14} /> Conectada{sandbox ? ' (TESTE)' : realOnTestServer ? ' (REAL)' : ''}</span>}
    </div>
    {loadError && <div className="form-error" role="alert">{loadError}</div>}
    {!view && !loadError && <p className="branch-muted" role="status">Consultando a conta...</p>}
    {view && <>
      {view.connected ? <dl className="branch-asaas-info">
        <div><dt>Conta no Asaas</dt><dd>{view.accountName || '—'}</dd></div>
        {view.documentEnding && <div><dt>CPF/CNPJ</dt><dd>final {view.documentEnding}</dd></div>}
        {view.connectedAt && <div><dt>Conectada</dt><dd>{dateTimeLabel(view.connectedAt)}{view.connectedByName ? ` por ${view.connectedByName}` : ''}</dd></div>}
      </dl> : <div className="branch-asaas-warning" role="note">
        <AlertTriangle size={18} aria-hidden="true" />
        <div><strong>Filial sem recebimento online</strong>
          <p>O site e a Isa não cobram Pix nem cartão nesta filial: a equipe combina o pagamento com o cliente.
            Conecte a conta Asaas da filial para receber online.</p></div>
      </div>}
      {view.connected && view.shared && <p className="branch-asaas-note">Esta conta Asaas também recebe por outra filial.</p>}
      {realOnTestServer && <p className="branch-asaas-note">Chave real neste ambiente de testes: as cobranças desta filial são de verdade.</p>}
      {!view.available ? <p className="branch-asaas-note">Este servidor ainda não está preparado para guardar chaves do Asaas.</p>
        : view.connected && !editing ? <div className="branch-asaas-actions">
          <button type="button" className="button secondary" disabled={saving} onClick={() => { setEditing(true); setError('') }}>
            <Link2 size={15} /> Trocar chave</button>
          <button type="button" className="button secondary branch-asaas-danger" disabled={saving} onClick={() => void disconnect()}>
            <Unlink size={15} /> {saving ? 'Desconectando...' : 'Desconectar'}</button>
        </div>
        : <form className="branch-asaas-form" onSubmit={event => void connect(event)}>
          <label htmlFor="branch-asaas-key">Chave de API do Asaas {view.connected ? '(nova)' : 'da filial'}</label>
          <PasswordInput id="branch-asaas-key" value={apiKey} onChange={event => setApiKey(event.target.value)} autoComplete="off"
            spellCheck={false} placeholder="$aact_..." disabled={saving} maxLength={600} />
          <small className="branch-muted">No Asaas da filial: Integrações → Chaves de API. A chave fica guardada cifrada e não aparece de novo aqui.
            {mixed && ' Este ambiente de testes aceita chave de sandbox ($aact_hmlg_...) ou chave real; com a real, a cobrança é de verdade.'}</small>
          <div className="branch-asaas-actions">
            {view.connected && <button type="button" className="button secondary" disabled={saving}
              onClick={() => { setEditing(false); setApiKey(''); setError('') }}>Cancelar</button>}
            <button type="submit" className="button primary" disabled={saving || !apiKey.trim()}>
              {saving ? 'Conferindo no Asaas...' : 'Testar e conectar'}</button>
          </div>
        </form>}
      {error && <div className="form-error" role="alert">{error}</div>}
    </>}
  </section>
}
