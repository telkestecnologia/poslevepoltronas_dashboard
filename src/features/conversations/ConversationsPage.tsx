import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Paperclip, RefreshCw, Send, X, MessagesSquare } from 'lucide-react'
import { api, ApiError, sendConversationAttachment, type Conversation, type ConversationAnalysis, type ConversationMessage } from '../../api'
import { conversationState, customerLabel, customerNumber, nameColor, stageTone } from '../../utils/conversations'
import { MessageImages, WhatsAppText } from './WhatsAppText'
import { MessageAttachment } from './MessageAttachment'
import { VoiceRecorder } from './VoiceRecorder'
import { CustomerLinksCards } from './CustomerLinksCard'
import { conversationRecap } from './conversationRecap'
import { getMessage } from '../../utils/errors'
import './conversations.css'
import { LeadOriginChip } from '../leads/LeadOriginChip'
import { go } from '../../router'

type Filter = 'ALL' | 'HELP' | 'WHATSAPP' | 'SITE'

function hour(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

function timeLabel(iso: string) {
  const date = new Date(iso)
  const today = new Date().toDateString() === date.toDateString()
  return new Intl.DateTimeFormat('pt-BR', today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date)
}

/** Conversas do site e do WhatsApp (Isa no backend), as mesmas do app: a lista atualiza a cada 10 segundos. */
type Props = { credentials: string; selectedId: string | null; onSelect: (id: string | null) => void }

export function ConversationsPage({ credentials, selectedId, onSelect }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [whatsApp, setWhatsApp] = useState<'OK' | 'NOT_CONFIGURED' | 'ERROR' | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [listError, setListError] = useState('')
  const [selected, setSelected] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [chatError, setChatError] = useState('')
  /** A conversa aberta foi apagada: para de consultar (antes pedia o 404 a cada 5 s, até com a aba escondida). */
  const [chatMissing, setChatMissing] = useState(false)
  // Sem "Tudo": começa em Pediu ajuda, que vem primeiro e em destaque.
  const [filter, setFilter] = useState<Filter>('HELP')
  // No computador, a lista de contatos recolhe (igual ao menu) para a conversa ficar mais larga.
  const [listHidden, setListHidden] = useState(false)
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<ConversationMessage | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)
  // "Apagar conversa" só aparece no dev e para o administrador (o backend diz se está ligado).
  const [canReset, setCanReset] = useState(false)
  useEffect(() => {
    api.conversationResetAvailable(credentials).then(data => setCanReset(data.enabled), () => setCanReset(false))
  }, [credentials])
  const [analysis, setAnalysis] = useState<{ data?: ConversationAnalysis; error?: string; loading: boolean }>({ loading: false })
  // Abrir o resumo pede a análise da IA (o backend guarda a última até chegar mensagem nova).
  function openSummary() {
    if (!selected) return
    setSummaryOpen(true)
    setAnalysis(current => ({ ...current, loading: true, error: undefined }))
    api.conversationAnalysis(credentials, selected.id).then(data => setAnalysis({ data, loading: false }),
      failure => setAnalysis({ error: getMessage(failure), loading: false }))
  }
  const fileInput = useRef<HTMLInputElement>(null)
  const [voiceRecording, setVoiceRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const thread = useRef<HTMLDivElement>(null)
  const listRef = useRef<Conversation[]>([])
  useEffect(() => { listRef.current = conversations }, [conversations])

  // A conversa aberta vem da URL (/conversas/:id), então o aviso da Isa e o voltar do navegador funcionam.
  useEffect(() => {
    setSelected(selectedId ? listRef.current.find(item => item.id === selectedId) ?? null : null)
    setMessages([])
    setDraft('')
    setChatError('')
    setChatMissing(false)
  }, [selectedId])

  const loadList = useCallback(() => api.conversations(credentials)
    .then(page => { setConversations(page.items); setWhatsApp(page.whatsApp ?? null); setListError('') },
      failure => setListError(getMessage(failure)))
    .finally(() => setLoaded(true)), [credentials])

  const loadChat = useCallback((id: string) => Promise.all([api.conversation(credentials, id), api.conversationMessages(credentials, id)])
    .then(([detail, list]) => { setSelected(detail); setMessages(list); setChatError('') },
      failure => {
        if (failure instanceof ApiError && failure.status === 404) {
          setChatMissing(true)
          setChatError('Esta conversa não está mais disponível.')
        } else setChatError(getMessage(failure))
      }), [credentials])

  useEffect(() => {
    void loadList()
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void loadList() }, 10_000)
    return () => clearInterval(timer)
  }, [loadList])

  useEffect(() => {
    if (!selectedId || chatMissing) return
    void loadChat(selectedId)
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void loadChat(selectedId) }, 5_000)
    return () => clearInterval(timer)
  }, [selectedId, loadChat, chatMissing])

  // Pela última mensagem, não pela quantidade: o backend manda no máximo 300 e o total para de mudar.
  const atEnd = useRef(true)
  const lastTop = useRef(0)
  const lastMessageId = messages[messages.length - 1]?.id
  const scrollToEnd = useCallback(() => { thread.current?.scrollTo({ top: thread.current.scrollHeight }) }, [])
  useEffect(() => {
    atEnd.current = true
    scrollToEnd()
  }, [lastMessageId, selectedId, scrollToEnd])
  // Foto ou vídeo que termina de carregar aumenta a conversa: quem estava no fim continua no fim.
  const keepAtEnd = () => { if (atEnd.current) scrollToEnd() }

  const helpCount = conversations.filter(item => item.needsAttention).length
  const visible = conversations.filter(item => filter === 'ALL'
    || (filter === 'HELP' && item.needsAttention)
    // A conversa das proprietárias (Gestão Pós Leve) fica junto das do WhatsApp, com o nome delas (pedido da Aline).
    || (filter === 'WHATSAPP' && (item.channel === 'WHATSAPP' || item.channel === 'GESTAO'))
    || (filter === 'SITE' && item.channel === 'SITE'))

  function open(id: string) {
    if (id !== selectedId) onSelect(id)
  }

  async function toggleAssignment(item: Conversation) {
    const takingOver = item.state !== 'HUMAN'
    const text = takingOver ? 'A Isa para de responder e você passa a atender. A conversa fica com você até clicar em “Devolver para a Isa”.'
      : 'A Isa volta a responder este cliente sozinha.'
    if (!window.confirm(`${takingOver ? 'Assumir a conversa?' : 'Devolver para a Isa?'}\n\n${text}`)) return
    setBusy(true)
    try {
      setSelected(await api.setConversationState(credentials, item.id, takingOver ? 'HUMAN' : 'AI'))
      void loadList()
    } catch (failure) {
      setChatError(getMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  async function resetConversation(item: Conversation) {
    const who = customerNumber(item) || customerLabel(item)
    if (!window.confirm(`Apagar a conversa de ${who}?\n\nSó no ambiente de testes: apaga as mensagens, o rascunho de locação e as anotações deste número. A próxima mensagem começa uma conversa nova com a Isa. Não dá para desfazer.`)) return
    setBusy(true)
    try {
      await api.resetConversation(credentials, item.id)
      onSelect(null)
      setSelected(null)
      setMessages([])
      void loadList()
    } catch (failure) {
      setChatError(getMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  // Anexo: foto, vídeo, PDF ou o áudio gravado; a mensagem digitada vai como legenda.
  async function sendFile(file: File | undefined) {
    if (!file || !selected) return
    setBusy(true)
    try {
      const message = await sendConversationAttachment(credentials, selected.id, file, draft)
      setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message])
      setDraft('')
      setChatError('')
      await loadChat(selected.id)
      void loadList()
    } catch (failure) {
      setChatError(getMessage(failure))
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  async function send(event: React.FormEvent) {
    event.preventDefault()
    const typed = draft.trim()
    if (!typed || !selected) return
    // Resposta a uma mensagem escolhida: vai com a pergunta citada, como no WhatsApp (igual ao app).
    const text = replyTo?.content ? `_“${quoteOf(replyTo.content)}”_\n\n${typed}` : typed
    setBusy(true)
    try {
      const message = await api.replyConversation(credentials, selected.id, text)
      // A atualização automática pode ter trazido esta mensagem enquanto o envio respondia: não duplica.
      setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message])
      setDraft('')
      setReplyTo(null)
      setChatError('')
      await loadChat(selected.id)
      void loadList()
    } catch (failure) {
      setChatError(getMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  /** Contrato e pagamento do pedido manual, numa mensagem só; o erro aparece no cartão dos links. */
  async function sendLinks(id: string, text: string) {
    const message = await api.replyConversation(credentials, id, text)
    setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message])
    void loadChat(id)
    void loadList()
  }

  const state = selected ? conversationState(selected) : null
  const windowClosed = selected?.channel === 'WHATSAPP' && selected.windowOpen === false

  return <>
    <div className="page-heading with-action wa-page-heading">
      <div><span className="eyebrow">WHATSAPP E SITE • ISA</span><h1>Atendimento</h1></div>
      <button className="button secondary" type="button" onClick={() => void loadList()}><RefreshCw size={16} /> Atualizar</button>
    </div>

    <div className={`wa${selectedId ? ' wa-open' : ''}${listHidden ? ' wa-list-hidden' : ''}`}>
      <button type="button" className="wa-list-toggle" onClick={() => setListHidden(value => !value)}
        aria-label={listHidden ? 'Mostrar contatos' : 'Esconder contatos'} title={listHidden ? 'Mostrar contatos' : 'Esconder contatos'}>
        {listHidden ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}</button>
      <aside className="wa-list">
        {whatsApp === 'NOT_CONFIGURED' && <div className="wa-demo">As conversas do WhatsApp ainda não estão ligadas ao servidor. Por enquanto aparecem só as do site.</div>}
        {whatsApp === 'ERROR' && <div className="wa-demo wa-error">Não foi possível buscar as conversas do WhatsApp agora. Aparecem só as do site.</div>}
        {listError && <div className="wa-demo wa-error">{listError}</div>}
        <div className="wa-filters" role="tablist" aria-label="Filtrar conversas">
          {([['HELP', `Pediu ajuda${helpCount ? ` ${helpCount}` : ''}`],
            ['WHATSAPP', `WhatsApp ${conversations.filter(item => item.channel === 'WHATSAPP' || item.channel === 'GESTAO').length}`],
            ['SITE', `Site ${conversations.filter(item => item.channel === 'SITE').length}`]] as const)
            .map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={filter === value}
              className={`${filter === value ? 'selected' : ''}${value === 'HELP' ? ' wa-filter-help' : ''}`} onClick={() => setFilter(value)}>{label}</button>)}
        </div>
        {visible.length === 0 && <p className="wa-empty">{loaded ? (filter === 'HELP' ? 'Ninguém pediu ajuda agora. 🎉' : 'Nenhuma conversa neste filtro.') : 'Carregando conversas…'}</p>}
        {visible.map(item => {
          const rowState = conversationState(item)
          const whatsAppRow = item.channel === 'WHATSAPP' || item.channel === 'GESTAO'
          return <button key={item.id} type="button" className={`wa-row${item.id === selectedId ? ' active' : ''}`} onClick={() => open(item.id)}>
            <span className="wa-avatar" style={{ background: whatsAppRow ? '#25d366' : '#127a84' }}>
              {whatsAppRow ? <WhatsAppLogo /> : <MessagesSquare size={21} color="#fff" />}</span>
            <span className="wa-row-body">
              <span className="wa-row-top"><strong>{customerLabel(item)}{customerNumber(item) && <small className="wa-number"> {customerNumber(item)}</small>}</strong>
                <small className={item.needsAttention ? 'unread' : ''}>{timeLabel(item.lastMessageAt)}</small></span>
              <span className="wa-row-top"><span className="wa-preview">
                {item.lastMessageRole !== 'CUSTOMER' && <span className="wa-ticks">✓✓ </span>}
                {`${item.lastMessageRole === 'AI' ? 'Isa: ' : item.lastMessageRole === 'STAFF' ? `${item.staffName ?? 'Equipe'}: ` : ''}${item.lastMessagePreview ?? ''}`}</span>
                {item.needsAttention && <span className="wa-badge">!</span>}</span>
              <span className={`wa-state ${rowState.tone}`}>{item.channel === 'GESTAO' ? 'Proprietária • WhatsApp • particular' : `${rowState.label} • ${whatsAppRow ? 'WhatsApp' : 'Site'}`}</span>
              {item.channel !== 'GESTAO' && (() => {
                // Etapa do atendimento antes de abrir a conversa; sem pedido ainda, é o primeiro contato.
                const stage = item.stage ?? 'Primeiro contato'
                return stage && <span className={`wa-stage ${stageTone(stage).tone}`}>{stageTone(stage).icon} {stage}</span>
              })()}
              {item.needsAttention && <span className="wa-problem"><strong>⚠️ {item.state !== 'AI' ? 'Aguardando a equipe' : 'A Isa não soube responder'}</strong>
                {item.lastCustomerMessage && <span>“{item.lastCustomerMessage}”</span>}</span>}
            </span>
          </button>
        })}
      </aside>

      <section className="wa-chat" aria-label="Conversa selecionada">
        {!selected || !state ? <div className="wa-placeholder"><p>Escolha uma conversa para ler.</p></div> : <>
          <header className="wa-chat-head">
            <button type="button" className="wa-back" aria-label="Voltar para a lista" onClick={() => onSelect(null)}><ArrowLeft size={20} /></button>
            <div className="wa-chat-title"><strong>{customerLabel(selected)}{customerNumber(selected) && <small className="wa-number"> {customerNumber(selected)}</small>}</strong>
              {/* Topo enxuto (25/11/2026): situação, etapa e origem numa linha só; canal e data ficam no resumo (ⓘ). */}
              {selected.channel === 'GESTAO'
                ? <small className="wa-chat-meta"><span className="wa-stage">Gestão Pós Leve • conversa particular</span></small>
                : <small className="wa-chat-meta"><button type="button" className={`wa-state wa-state-link ${state.tone}`} onClick={() => openSummary()}
                title="Ver o resumo do atendimento">{state.label} ⓘ</button>
                <span className={`wa-stage ${stageTone(selected.stage ?? 'Primeiro contato').tone}`}>{stageTone(selected.stage ?? 'Primeiro contato').icon} {selected.stage ?? 'Primeiro contato'}</span>
              <LeadOriginChip credentials={credentials} conversationId={selected.id} phone={selected.customerPhone} /></small>}</div>
            {/* Venda fechada pela equipe (desconto, sinal, maquininha): pedido manual com o que a cliente já passou para a Isa. */}
            {selected.channel !== 'GESTAO' && <>
            <button type="button" className="wa-assign outline" title="Cadastro Manual com os dados desta conversa"
              onClick={() => go(`/pedido-manual?conversa=${encodeURIComponent(selected.id)}`)}>Cadastro Manual</button>
            <button type="button" className={`wa-assign${selected.state === 'HUMAN' ? ' outline' : ''}`} disabled={busy} onClick={() => void toggleAssignment(selected)}>
              {selected.state === 'HUMAN' ? 'Devolver para a Isa' : 'Assumir conversa'}</button></>}
            {canReset && selected.channel !== 'GESTAO' && <button type="button" className="wa-assign outline danger" disabled={busy} title="Só no ambiente de testes"
              onClick={() => void resetConversation(selected)}>Apagar conversa</button>}
          </header>
          {summaryOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setSummaryOpen(false) }}>
            <section className="modal wa-summary" role="dialog" aria-modal="true" aria-label="Resumo do atendimento">
              <div className="modal-head"><div><h2>Resumo do atendimento</h2></div>
                <button className="icon-button" aria-label="Fechar" onClick={() => setSummaryOpen(false)}><X size={20} /></button></div>
              <p className="wa-summary-meta">{[customerLabel(selected), customerNumber(selected), selected.channel === 'WHATSAPP' ? 'WhatsApp' : 'Chat do site',
                selected.state === 'HUMAN' ? `com ${selected.staffName ?? 'a equipe'}` : 'com a Isa',
                `desde ${summaryDate.format(new Date(selected.startedAt))}`].filter(Boolean).join(' • ')}</p>
              {/* O que aconteceu até agora, tirado das mensagens: não precisa ler a conversa toda. */}
              {(() => {
                const recap = conversationRecap(selected, messages)
                return <div className="wa-recap">
                  <div className="wa-ai"><h3>✨ Análise da IA</h3>
                    {analysis.loading ? <p className="wa-ai-loading">Analisando o atendimento...</p>
                      : analysis.error ? <p>{analysis.error}</p>
                      : analysis.data && <>
                        {([['Resumo', analysis.data.summary], ['Cliente', analysis.data.customer], ['Atendimento', analysis.data.service],
                          ['Sugestão', analysis.data.suggestion]] as const).filter(([, value]) => value)
                          .map(([label, value]) => <div key={label}><h4>{label}</h4><p>{value}</p></div>)}
                        {analysis.data.attention && <div className="wa-summary-alert"><h4>⚠️ Atenção</h4><p>{analysis.data.attention}</p></div>}
                      </>}
                  </div>
                  <div className="wa-recap-box"><h3>Até agora</h3><ul>{recap.facts.map(fact => <li key={fact}>{fact}</li>)}</ul></div>
                  {recap.lastQuestion && <div className={selected.needsAttention ? 'wa-summary-alert' : 'wa-recap-box'}>
                    <h3>{selected.needsAttention ? (selected.state !== 'AI' ? '⚠️ Aguardando a equipe' : '⚠️ A Isa não soube responder') : 'Última mensagem do cliente'}</h3><p>“{recap.lastQuestion}”</p></div>}
                  {recap.lastAnswer && <div className="wa-recap-box"><h3>Última resposta ({recap.lastAnswer.who})</h3><p>“{recap.lastAnswer.text}”</p></div>}
                  <div className="wa-recap-next"><h3>Próximo passo</h3><p>{recap.next}</p></div>
                </div>
              })()}
            </section>
          </div>}
          <div className="wa-thread" ref={thread} onLoadCapture={keepAtEnd} onLoadedMetadataCapture={keepAtEnd}
            onScroll={event => {
              const box = event.currentTarget
              // Só sai do fim quem rolou para cima: a foto que carrega também afasta o fim, sem ninguém rolar.
              if (box.scrollHeight - box.scrollTop - box.clientHeight < 80) atEnd.current = true
              else if (box.scrollTop < lastTop.current) atEnd.current = false
              lastTop.current = box.scrollTop
            }}>
            {messages.map((message, index) => {
              const customer = message.role === 'CUSTOMER'
              const previous = messages[index - 1]
              const first = !previous || previous.role !== message.role || previous.staffName !== message.staffName
              const unanswered = customer && isUnanswered(messages[index + 1])
              // Conversa passada para a equipe (ex.: pagamento combinado, entrega urgente) não é dúvida sem resposta.
              const handedOff = customer && !unanswered && selected.state !== 'AI' && selected.needsAttention
                && !!message.content && message.content === selected.lastCustomerMessage
              const missed = unanswered || handedOff
                || (customer && selected.state === 'AI' && selected.needsAttention && !!message.content
                  && message.content === selected.lastCustomerMessage)
              const chosen = replyTo?.id === message.id
              return <div key={message.id} className={`wa-bubble ${customer ? 'in' : 'out'}${first ? ' first' : ''}${missed ? ' missed' : ''}${chosen ? ' chosen' : ''}`}
                role={customer ? 'button' : undefined} tabIndex={customer ? 0 : undefined} title={customer ? 'Clique para responder a esta mensagem' : undefined}
                onClick={customer ? () => setReplyTo(chosen ? null : message) : undefined}>
                {missed && <span className="wa-missed-tag">{handedOff ? '⚠️ Aguardando a equipe' : '⚠️ A Isa não soube responder'}</span>}
                {!customer && first && <span className="wa-author" style={{ color: message.role === 'AI' ? '#06cf9c' : nameColor(message.staffName ?? '') }}>
                  {message.role === 'AI' ? 'Isa (assistente)' : message.staffName ?? 'Equipe Pós Leve'}</span>}
                <MessageImages images={message.images} />
                {message.attachments?.map((file, position) => <MessageAttachment key={position} file={file} />)}
                {message.content && <WhatsAppText text={message.content} />}
                <span className="wa-meta">{hour(message.createdAt)}{!customer && <span className="wa-ticks"> ✓✓</span>}</span>
              </div>
            })}
          </div>
          {selected.channel === 'GESTAO'
            ? <footer className="wa-composer"><p className="wa-note">Conversa particular da Gestão Pós Leve com a Isa pelo WhatsApp. Nada daqui vai para as clientes; só o que for salvo em “O que a Isa sabe”.</p></footer>
            : <footer className="wa-composer">
            {selected.channel === 'WHATSAPP' && selected.customerPhone && <CustomerLinksCards key={selected.id} credentials={credentials}
              phone={selected.customerPhone} canSend={selected.state === 'HUMAN' && !windowClosed} windowClosed={windowClosed}
              wasSent={url => messages.some(item => item.role !== 'CUSTOMER' && item.content?.includes(url))}
              onSend={text => sendLinks(selected.id, text)} />}
            {chatError && <p className="wa-note wa-error">{chatError}</p>}
            {windowClosed ? <p className="wa-note">Passaram 24 horas desde a última mensagem do cliente. O WhatsApp só libera nova mensagem quando ele escrever de novo.</p>
              : <p className="wa-note">{selected.state === 'HUMAN'
                ? 'Você está atendendo: a Isa não responde até você clicar em “Devolver para a Isa”.'
                : 'A Isa está atendendo. Para digitar, clique em “Assumir conversa”. Clique numa mensagem do cliente para responder a ela.'}</p>}
            {replyTo && <div className="wa-quote"><div><strong>Respondendo a</strong><span>{replyTo.content}</span></div>
              <button type="button" aria-label="Cancelar resposta" onClick={() => setReplyTo(null)}><X size={16} /></button></div>}
            <form className={`wa-input${selected.state === 'HUMAN' ? '' : ' locked'}`} onSubmit={event => void send(event)}>
              <input ref={fileInput} type="file" hidden accept="image/jpeg,image/png,video/mp4,video/3gpp,application/pdf"
                onChange={event => void sendFile(event.target.files?.[0])} />
              {!voiceRecording && <>
                <button type="button" className="wa-attach" aria-label="Enviar foto, vídeo ou PDF" title="Enviar foto, vídeo ou PDF"
                  disabled={selected.state !== 'HUMAN' || busy || windowClosed} onClick={() => fileInput.current?.click()}><Paperclip size={18} /></button>
                <input value={draft} onChange={event => setDraft(event.target.value)} maxLength={2000} aria-label="Mensagem"
                  disabled={selected.state !== 'HUMAN'}
                  placeholder={selected.state === 'HUMAN' ? 'Mensagem' : '🔒 Bloqueado enquanto a Isa atende'} />
              </>}
              {/* Sem texto digitado, o botão é o microfone para gravar e enviar áudio, como no WhatsApp. */}
              {draft.trim() && !voiceRecording
                ? <button type="submit" disabled={selected.state !== 'HUMAN' || busy} aria-label="Enviar mensagem"><Send size={18} /></button>
                : <VoiceRecorder disabled={selected.state !== 'HUMAN' || busy || windowClosed} onRecordingChange={setVoiceRecording}
                  onRecorded={file => void sendFile(file)} onError={setChatError} />}
            </form>
          </footer>}
        </>}
      </section>
    </div>
  </>
}

/** A pergunta que a Isa não soube responder: a que recebeu a frase de "vou confirmar com a equipe". */
function isUnanswered(next?: ConversationMessage) {
  return !!next && next.role === 'AI' && /vou confirmar com a nossa equipe/i.test(next.content ?? '')
}

function quoteOf(text: string) {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 120 ? `${line.slice(0, 117)}...` : line
}

const summaryDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Logo do WhatsApp (balão com o telefone), em branco sobre o verde do avatar. */
function WhatsAppLogo() {
  return <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="#fff">
    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2zm0 18.15h-.01a8.23 8.23 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.22-8.23 8.22zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.11-.22-.17-.47-.29z" />
  </svg>
}
