import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, MessageCircle, RefreshCw, Unlink } from 'lucide-react'
import { api, type WhatsAppConnectionView } from '../../api'
import { announceSaved } from '../../components/SavedToast'
import { dateTimeLabel } from '../../data/orders'
import { getMessage } from '../../utils/errors'
import { loadMetaSdk, openMetaSignup } from './metaSignup'
import './whatsapp-connection.css'

const HISTORY_LABEL: Record<string, string> = {
  PENDING: 'aguardando a Meta',
  IN_PROGRESS: 'copiando',
  COMPLETED: 'copiado',
  DECLINED: 'não autorizado no celular',
}

/**
 * WhatsApp da Isa: o administrador conecta o número da locadora pela janela da Meta. Na Coexistência o número segue no
 * app WhatsApp Business do celular; o que a equipe responde por lá entra nas conversas e pausa a Isa naquele cliente.
 */
export function WhatsAppConnectionCard({ credentials }: { credentials: string }) {
  const [view, setView] = useState<WhatsAppConnectionView | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState<'' | 'connect' | 'sync' | 'disconnect'>('')
  const [error, setError] = useState('')
  // Trava no mesmo instante do clique: o botão desabilitado só vale depois de a tela redesenhar.
  const lock = useRef(false)

  useEffect(() => {
    let active = true
    api.whatsAppConnection(credentials)
      .then(result => {
        if (!active) return
        setView(result)
        // Deixa o SDK da Meta pronto antes do clique, para o navegador não bloquear a janela.
        if (result.available) loadMetaSdk().catch(() => undefined)
      })
      .catch(cause => { if (active) setLoadError(getMessage(cause)) })
    return () => { active = false }
  }, [credentials])

  async function run(kind: 'connect' | 'sync' | 'disconnect', action: () => Promise<WhatsAppConnectionView | null>) {
    if (lock.current) return
    lock.current = true
    setBusy(kind)
    setError('')
    try {
      const result = await action()
      if (result) setView(result)
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      lock.current = false
      setBusy('')
    }
  }

  const connect = () => run('connect', async () => {
    const [fb, start] = await Promise.all([loadMetaSdk(), api.startWhatsAppConnection(credentials)])
    const result = await openMetaSignup(fb, start)
    if (!result) {
      setError('A janela da Meta foi fechada antes de concluir. Clique em Conectar WhatsApp para tentar de novo.')
      return null
    }
    const saved = await api.completeWhatsAppConnection(credentials, { state: start.state, ...result })
    announceSaved('WhatsApp conectado.')
    return saved
  })

  const disconnect = () => {
    if (!window.confirm('Desconectar o WhatsApp do painel?\n\nA Isa para de responder e os avisos de pedido deixam de sair '
      + 'por este número. O número continua funcionando no app WhatsApp Business do celular.')) return
    void run('disconnect', async () => {
      const saved = await api.disconnectWhatsApp(credentials)
      announceSaved('WhatsApp desconectado.')
      return saved
    })
  }

  return <section className="panel whatsapp-connection" aria-labelledby="whatsapp-connection-title">
    <div className="whatsapp-connection-head">
      <h2 id="whatsapp-connection-title"><MessageCircle size={18} aria-hidden="true" /> WhatsApp da Isa</h2>
      {view?.connected && !view.problemCode && <span className="whatsapp-connection-tag ok"><CheckCircle2 size={14} /> Conectado</span>}
      {view?.connected && view.problemCode && <span className="whatsapp-connection-tag warn"><AlertTriangle size={14} /> Atenção</span>}
    </div>
    {loadError && <div className="form-error" role="alert">{loadError}</div>}
    {!view && !loadError && <p className="whatsapp-connection-muted" role="status">Consultando o WhatsApp...</p>}
    {view && <>
      {view.connected ? <dl className="whatsapp-connection-info">
        <div><dt>Número</dt><dd>{view.displayPhoneNumber ?? '—'}{view.verifiedName ? ` · ${view.verifiedName}` : ''}</dd></div>
        <div><dt>Forma</dt><dd>{view.businessApp ? 'Junto com o app WhatsApp Business do celular' : 'Só pela API'}</dd></div>
        {view.connectedAt && <div><dt>Conectado</dt><dd>{dateTimeLabel(view.connectedAt)}{view.connectedByName ? ` por ${view.connectedByName}` : ''}</dd></div>}
        {view.businessApp && view.historyStatus && <div><dt>Conversas do celular</dt>
          <dd>{HISTORY_LABEL[view.historyStatus] ?? view.historyStatus}{view.historyStatus === 'IN_PROGRESS' ? ` (${view.historyProgress}%)` : ''}</dd></div>}
      </dl> : <div className="whatsapp-connection-note" role="note">
        <p><strong>Conecte o número da loja.</strong> Na janela da Meta, escolha conectar o número que já usa no app
          WhatsApp Business: ele continua funcionando no celular, a Isa passa a responder os clientes e o que a equipe
          responder pelo celular aparece nas conversas e pausa a Isa naquele cliente.</p>
        {view.environmentNumber && <p className="whatsapp-connection-muted">Enquanto isso, a Isa usa o número configurado no servidor.</p>}
      </div>}
      {view.problemMessage && <div className="whatsapp-connection-warning" role="alert">
        <AlertTriangle size={18} aria-hidden="true" /><p>{view.problemMessage}</p></div>}
      {view.businessApp && view.connected && <p className="whatsapp-connection-muted">
        Para a conexão não cair, abra o app WhatsApp Business no celular pelo menos a cada 14 dias.</p>}
      {!view.available ? <p className="whatsapp-connection-muted">Este servidor ainda não está preparado para conectar o WhatsApp pelo painel.</p>
        : <div className="whatsapp-connection-actions">
          {view.connected && view.syncDeadline && <button type="button" className="button secondary" disabled={Boolean(busy)}
            onClick={() => void run('sync', () => api.retryWhatsAppSync(credentials))}>
            <RefreshCw size={15} /> {busy === 'sync' ? 'Pedindo...' : 'Tentar copiar as conversas de novo'}</button>}
          <button type="button" className={view.connected ? 'button secondary' : 'button primary'} disabled={Boolean(busy)}
            onClick={() => void connect()}>
            {busy === 'connect' ? 'Conectando...' : view.connected ? 'Conectar outro número' : 'Conectar WhatsApp'}</button>
          {view.connected && <button type="button" className="button secondary whatsapp-connection-danger" disabled={Boolean(busy)}
            onClick={disconnect}><Unlink size={15} /> {busy === 'disconnect' ? 'Desconectando...' : 'Desconectar'}</button>}
        </div>}
      {error && <div className="form-error" role="alert">{error}</div>}
    </>}
  </section>
}
