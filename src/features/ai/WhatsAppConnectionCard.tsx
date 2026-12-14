import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bot, CheckCircle2, MessageCircle, RefreshCw, Smartphone, Unlink, UserCheck } from 'lucide-react'
import { api, type WhatsAppConnectionView, type WhatsAppTemplateStatus } from '../../api'
import { announceSaved } from '../../components/SavedToast'
import { dateTimeLabel } from '../../data/orders'
import { getMessage } from '../../utils/errors'
import { loadMetaSdk, openMetaSignup } from './metaSignup'
import { WhatsAppSpending } from './WhatsAppSpending'
import './whatsapp-connection.css'

const HISTORY_LABEL: Record<string, string> = {
  PENDING: 'aguardando a Meta',
  IN_PROGRESS: 'copiando',
  COMPLETED: 'copiado',
  DECLINED: 'não autorizado no celular',
}

const TEMPLATE_LABEL: Record<string, { text: string; tone: 'ok' | 'wait' | 'bad' }> = {
  APPROVED: { text: 'Aprovado', tone: 'ok' },
  PENDING: { text: 'Em análise na Meta', tone: 'wait' },
  WAITING: { text: 'Aguardando', tone: 'wait' },
  IN_APPEAL: { text: 'Em recurso', tone: 'wait' },
  REJECTED: { text: 'Recusado pela Meta', tone: 'bad' },
  FAILED: { text: 'Não foi criado', tone: 'bad' },
  PAUSED: { text: 'Pausado pela Meta', tone: 'bad' },
  DISABLED: { text: 'Desativado pela Meta', tone: 'bad' },
}

/** Modelos de mensagem (código de acesso, recibo, avisos do pedido): o sistema cria e a Meta analisa. */
function TemplateList({ templates, busy, onRetry }: { templates: WhatsAppTemplateStatus[]; busy: boolean; onRetry: () => void }) {
  const approved = templates.filter(item => item.status === 'APPROVED').length
  const failed = templates.some(item => TEMPLATE_LABEL[item.status]?.tone === 'bad')
  return <div className="wa-templates">
    <div className="wa-templates-head">
      <div>
        <h3>Mensagens automáticas</h3>
        <p>{approved === templates.length ? 'Todas aprovadas pela Meta: código de acesso, recibo e avisos do pedido já saem por este número.'
          : `${approved} de ${templates.length} aprovadas. O sistema criou as mensagens na conta e a Meta costuma aprovar em algumas horas.`}</p>
      </div>
      {failed && <button type="button" className="wa-link" disabled={busy} onClick={onRetry}>
        <RefreshCw size={14} /> {busy ? 'Conferindo...' : 'Tentar de novo'}</button>}
    </div>
    <ul>
      {templates.map(item => {
        const label = TEMPLATE_LABEL[item.status] ?? { text: item.status, tone: 'wait' as const }
        return <li key={item.name}>
          <span>{item.label}</span>
          <span className={`wa-template-status ${label.tone}`}>{label.text}</span>
          {item.reason && label.tone === 'bad' && <small>{item.reason}</small>}
        </li>
      })}
    </ul>
  </div>
}

/**
 * WhatsApp da Isa: o administrador conecta o número da locadora pela janela da Meta. Na Coexistência o número segue no
 * app WhatsApp Business do celular; o que a equipe responde por lá entra nas conversas e pausa a Isa naquele cliente.
 */
export function WhatsAppConnectionCard({ credentials }: { credentials: string }) {
  const [view, setView] = useState<WhatsAppConnectionView | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState<'' | 'connect' | 'sync' | 'templates' | 'disconnect'>('')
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

  async function run(kind: 'connect' | 'sync' | 'templates' | 'disconnect', action: () => Promise<WhatsAppConnectionView | null>) {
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

  const connected = Boolean(view?.connected)
  const attention = Boolean(view?.connected && view.problemCode)
  return <section className={`whatsapp-connection${connected ? ' is-connected' : ''}`} aria-labelledby="whatsapp-connection-title">
    <div className="wa-card-main">
      <div className="wa-card-icon" aria-hidden="true"><MessageCircle size={26} strokeWidth={2.2} /></div>
      <div className="wa-card-copy">
        <div className="wa-card-title-row">
          <h2 id="whatsapp-connection-title">WhatsApp da Isa</h2>
          {connected && !attention && <span className="wa-pill ok"><CheckCircle2 size={14} /> Conectado</span>}
          {attention && <span className="wa-pill warn"><AlertTriangle size={14} /> Atenção</span>}
          {view && !connected && <span className="wa-pill off">Não conectado</span>}
        </div>
        {!view && !loadError && <p className="wa-card-lead" role="status">Consultando o WhatsApp...</p>}
        {view && !connected && <p className="wa-card-lead">Conecte o número que a loja já usa no <strong>WhatsApp Business</strong>.
          Ele continua no celular e a Isa passa a atender junto com a equipe.</p>}
        {view && connected && <p className="wa-card-lead"><strong>{view.displayPhoneNumber ?? 'Número conectado'}</strong>
          {view.verifiedName ? ` · ${view.verifiedName}` : ''}</p>}
      </div>
      {view?.available && <div className="wa-card-cta">
        <button type="button" className={connected ? 'wa-button ghost' : 'wa-button'} disabled={Boolean(busy)}
          onClick={() => void connect()}>
          {!connected && <MessageCircle size={17} />}
          {busy === 'connect' ? 'Abrindo a Meta...' : connected ? 'Trocar número' : 'Conectar WhatsApp'}</button>
      </div>}
    </div>

    {view && !connected && <ol className="wa-steps">
      <li><span><Smartphone size={18} /></span><div><strong>Continua no celular</strong><small>A equipe segue usando o app normalmente</small></div></li>
      <li><span><Bot size={18} /></span><div><strong>A Isa responde</strong><small>Atende os clientes a qualquer hora</small></div></li>
      <li><span><UserCheck size={18} /></span><div><strong>A equipe assume</strong><small>Respondeu pelo celular, a Isa pausa naquele cliente</small></div></li>
    </ol>}

    {view && connected && <dl className="wa-facts">
      <div><dt>Forma</dt><dd>{view.businessApp ? 'Junto com o app do celular' : 'Só pela API'}</dd></div>
      {view.connectedAt && <div><dt>Conectado em</dt><dd>{dateTimeLabel(view.connectedAt)}{view.connectedByName ? ` · ${view.connectedByName}` : ''}</dd></div>}
      {view.businessApp && view.historyStatus && <div><dt>Conversas do celular</dt>
        <dd>{HISTORY_LABEL[view.historyStatus] ?? view.historyStatus}{view.historyStatus === 'IN_PROGRESS' ? ` (${view.historyProgress}%)` : ''}</dd></div>}
    </dl>}

    {view && connected && <WhatsAppSpending key={view.connectedAt ?? ''} credentials={credentials} />}

    {view && connected && view.templates && view.templates.length > 0 && <TemplateList templates={view.templates}
      busy={busy === 'templates'} onRetry={() => void run('templates', () => api.retryWhatsAppTemplates(credentials))} />}

    {loadError && <div className="wa-alert error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><p>{loadError}</p></div>}
    {view?.problemMessage && <div className="wa-alert warn" role="alert"><AlertTriangle size={17} aria-hidden="true" /><p>{view.problemMessage}</p></div>}
    {error && <div className="wa-alert error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><p>{error}</p></div>}

    {view && <div className="wa-card-foot">
      <p>{!view.available ? 'Este servidor ainda não está preparado para conectar o WhatsApp pelo painel.'
        : connected && view.businessApp ? 'Abra o app WhatsApp Business no celular pelo menos a cada 14 dias para a conexão não cair.'
          : view.environmentNumber && !connected ? 'Enquanto isso, a Isa responde pelo número configurado no servidor.'
            : 'Só o administrador vê e altera esta conexão.'}</p>
      {connected && view.available && <div className="wa-foot-actions">
        {view.syncDeadline && <button type="button" className="wa-link" disabled={Boolean(busy)}
          onClick={() => void run('sync', () => api.retryWhatsAppSync(credentials))}>
          <RefreshCw size={14} /> {busy === 'sync' ? 'Pedindo...' : 'Copiar as conversas de novo'}</button>}
        <button type="button" className="wa-link danger" disabled={Boolean(busy)} onClick={disconnect}>
          <Unlink size={14} /> {busy === 'disconnect' ? 'Desconectando...' : 'Desconectar'}</button>
      </div>}
    </div>}
  </section>
}
