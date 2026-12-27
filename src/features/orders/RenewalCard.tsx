import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, FileSignature, MessageCircle, RefreshCw, Send, X } from 'lucide-react'
import { api, type Conversation, type Order, type OrderRenewal } from '../../api'
import { DateField } from '../../components/DateField'
import { announceSaved } from '../../components/SavedToast'
import { currency, dateLabel, paidCents } from '../../data/orders'
import { getMessage } from '../../utils/errors'
import { toCents, todayIso } from '../../utils/money'
import { formatCpf } from './CustomerDetails'
import { renewalLinks } from './customerLinks'
import { SignedContract } from './ManualLinks'
import { addDays, findPlan, OTHER_PERIOD, planLabel, rentalDays } from './planCheck'
import { centsText, usePricingPlans } from './SaleDetailsCard'
import './manual-links.css'
import './renewal-card.css'

const POLL_MS = 10_000
const ACTIVE = ['PAYMENT_CONFIRMED', 'DELIVERY_PENDING', 'IN_USE', 'PICKUP_PENDING']
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Fortaleza' })
const daysText = (days: number) => `${days} ${days === 1 ? 'dia' : 'dias'}`
const open = (renewal?: OrderRenewal) => renewal?.status === 'READY' || renewal?.status === 'DECLINED'

/**
 * Novo contrato e novo pagamento de um pedido já confirmado, quantas vezes precisar: a cliente quer mais dias, o valor
 * mudou, ou só os dados do contrato. Gera os dois links juntos (só o contrato, se não faltar nada a pagar) e envia numa
 * mensagem só, pela conversa do Atendimento. Os contratos aceitos antes continuam aqui para consulta.
 */
export function RenewalCard({ credentials, order, onChange }: { credentials: string; order: Order; onChange: (order: Order) => void }) {
  const [renewals, setRenewals] = useState<OrderRenewal[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = ACTIVE.includes(order.status)
  // O envio atual: o mais novo que não foi cancelado. Aceito e quitado, vira só histórico.
  const current = renewals?.find(item => item.status !== 'CANCELLED')
  const waiting = active && !!current && (current.status !== 'ACCEPTED' || current.missingCents > 0)
  const signed = (renewals ?? []).filter(item => item.status === 'ACCEPTED')

  const latest = useRef({ onChange, seen: '' })
  latest.current.onChange = onChange
  const load = useCallback(async () => {
    const found = await api.orderRenewals(credentials, order.id)
    const first = found.find(item => item.status !== 'CANCELLED')
    const seen = first ? `${first.id}:${first.status}:${first.missingCents}` : 'none'
    // A cliente assinou ou pagou: o resto da tela acompanha.
    if (latest.current.seen && latest.current.seen !== seen) latest.current.onChange(await api.order(credentials, order.id))
    latest.current.seen = seen
    setRenewals(found)
  }, [credentials, order.id])

  // Também quando a equipe muda data, valor ou pagamento em outro cartão desta tela.
  useEffect(() => { void load().catch(cause => setError(getMessage(cause))) },
    [load, order.status, order.totalCents, order.totalPaidCents, order.deliveryDate, order.start, order.pickupDate, order.end])
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load().catch(() => undefined) }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [waiting, load])

  async function cancel(renewal: OrderRenewal) {
    if (!window.confirm('Cancelar este envio? O link do contrato deixa de valer. As datas e os valores do pedido ficam como estão agora.')) return
    setBusy(true); setError('')
    try { await api.cancelOrderRenewal(credentials, order.id, renewal.id); await load() }
    catch (cause) { setError(getMessage(cause)) } finally { setBusy(false) }
  }

  if (!active && !signed.length) return null
  return <section className="panel od-card ml-card rn-card" aria-labelledby="rn-title">
    <h2 id="rn-title" className="od-side-title"><RefreshCw size={16} /> Novo contrato e pagamento</h2>
    {editing ? <RenewalForm credentials={credentials} order={order} onCancel={() => setEditing(false)}
      onDone={async () => { setEditing(false); await load() }} />
      : waiting && current ? <>
        <p className="ml-help"><strong>{dateLabel(current.start)} a {dateLabel(current.end)}</strong> • total {currency(current.totalCents)}
          {current.missingCents > 0 ? <> • falta pagar <strong>{currency(current.missingCents)}</strong></> : ' • nada a pagar'}</p>
        {current.status === 'OUTDATED' && <p className="ml-warn">O pedido mudou depois que este contrato foi gerado, então a cliente não consegue mais aceitá-lo. Gere outro.</p>}
        {current.status === 'DECLINED' && <p className="ml-warn">A cliente tocou em “Não aceito”{current.declinedAt ? ` em ${when(current.declinedAt)}` : ''}. O link continua valendo se ela mudar de ideia.</p>}
        {current.status === 'READY' && <p className="ml-wait"><span className="ml-pulse" /> Aguardando a cliente aceitar o contrato. Esta tela atualiza sozinha.</p>}
        {current.status === 'ACCEPTED' && <p className="ml-wait"><span className="ml-pulse" /> Contrato aceito; aguardando o pagamento. Esta tela atualiza sozinha.</p>}
        {current.status !== 'OUTDATED' && <SendLinks key={`${current.id}:${current.status}:${current.missingCents}`} credentials={credentials}
          order={order} renewal={current} />}
        {open(current) && <ContractText renewal={current} />}
        <div className="ml-share-actions">
          <button type="button" className="button secondary ml-small" disabled={busy} onClick={() => setEditing(true)}>
            {current.status === 'ACCEPTED' || current.status === 'OUTDATED' ? 'Gerar outro contrato' : 'Mudar os dados'}</button>
          {(open(current) || current.status === 'OUTDATED') && <button type="button" className="button secondary ml-small" disabled={busy}
            onClick={() => void cancel(current)}><X size={14} /> Cancelar envio</button>}
        </div>
      </> : active && <>
        <p className="ml-help">Mudou o período, o valor ou algum dado depois do pedido confirmado? Gere outro contrato e o link do que falta pagar, e envie os dois juntos pelo chat.</p>
        <button type="button" className="button primary" disabled={!renewals} onClick={() => setEditing(true)}>
          <FileSignature size={16} /> Gerar novo contrato e pagamento</button>
      </>}
    {!editing && signed.map(item => <div key={item.id} className="rn-signed">
      <small>{dateLabel(item.start)} a {dateLabel(item.end)} • {currency(item.totalCents)}{item.reason ? ` • ${item.reason}` : ''}</small>
      <SignedContract state={{ ...item, phone: order.customerPhone }} /></div>)}
    {error && <p className="ml-error" role="alert">{error}</p>}
  </section>
}

function ContractText({ renewal }: { renewal: OrderRenewal }) {
  return <details className="ml-contract"><summary><FileSignature size={16} /> Ver o contrato gerado</summary>
    <div className="ml-contract-text">{renewal.title && <h3>{renewal.title}</h3>}
      {renewal.sections?.map((section, index) => <section key={index}>{section.title && <h4>{section.title}</h4>}
        {section.paragraphs.map((paragraph, line) => <p key={line}>{paragraph}</p>)}</section>)}</div>
  </details>
}

/** Como o pedido fica: entrega (até a poltrona ser entregue), retirada, aluguel e frete totais. Só o que mudar é alterado. */
function RenewalForm({ credentials, order, onCancel, onDone }: {
  credentials: string; order: Order; onCancel: () => void; onDone: () => Promise<void>
}) {
  const plans = usePricingPlans(credentials)
  const delivery = order.deliveryDate ?? order.start
  const pickup = order.pickupDate ?? order.end
  const delivered = order.status === 'IN_USE' || order.status === 'PICKUP_PENDING'
  const [start, setStart] = useState(delivery)
  const [end, setEnd] = useState(pickup)
  const [plan, setPlan] = useState('')
  const [rental, setRental] = useState(centsText(order.rentalCents))
  const [freight, setFreight] = useState(centsText(order.freightCents))
  const [reason, setReason] = useState('')
  const [cpf, setCpf] = useState('')
  const [needsCpf, setNeedsCpf] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const paid = paidCents(order)
  const days = rentalDays(start, end)
  const total = toCents(rental) + toCents(freight)
  const minimum = start && todayIso() < addDays(start, 1) ? addDays(start, 1) : todayIso()
  const problem = !days ? 'A retirada precisa ser depois da entrega.'
    : start !== delivery && start < todayIso() ? 'A nova entrega precisa ser a partir de hoje.'
    : end !== pickup && end < todayIso() ? 'A nova retirada precisa ser a partir de hoje.'
      : total <= 0 ? 'Informe o valor do aluguel ou do frete.'
        : total < paid ? `O total fica abaixo do que já foi pago (${currency(paid)}).` : ''

  const changes = [
    start !== delivery && `a entrega passa para ${dateLabel(start)}`,
    end !== pickup && `a retirada passa para ${dateLabel(end)}`,
    (start < delivery || end > pickup) && 'a poltrona fica reservada nos dias a mais',
    end < pickup && 'os dias depois da retirada são liberados',
    total !== order.totalCents && `o total do pedido passa para ${currency(total)}`,
  ].filter(Boolean)

  // Com plano escolhido, a retirada acompanha a entrega.
  function changeStart(value: string) {
    setStart(value)
    const found = findPlan(plans, plan)
    if (value && found) setEnd(addDays(value, found.days))
  }

  function choosePlan(label: string) {
    setPlan(label)
    const found = findPlan(plans, label)
    if (!found) return
    if (start) setEnd(addDays(start, found.days))
    setRental(centsText(found.priceCents))
  }

  async function generate() {
    setBusy(true); setError('')
    try {
      if (needsCpf) {
        const digits = cpf.replace(/\D/g, '')
        if (digits.length !== 11) { setError('O CPF precisa ter 11 números.'); return }
        const ficha = await api.customerDetails(credentials, order.id)
        await api.saveCustomerDetails(credentials, order.id, {
          cpf: digits, email: ficha?.email ?? null, recipientName: ficha?.recipientName ?? null, recipientPhone: ficha?.recipientPhone ?? null,
          recipientName2: ficha?.recipientName2 ?? null, recipientPhone2: ficha?.recipientPhone2 ?? null,
          placeType: ficha?.placeType ?? null, parking: ficha?.parking ?? null, floor: ficha?.floor ?? null,
        })
      }
      await api.prepareOrderRenewal(credentials, order.id, { start, end, rentalCents: toCents(rental), freightCents: toCents(freight),
        plan: plan || undefined, reason: reason.trim() || undefined })
      await onDone()
    } catch (cause) {
      const message = getMessage(cause)
      if (/CPF/i.test(message)) setNeedsCpf(true)
      setError(message)
    } finally { setBusy(false) }
  }

  return <div className="rn-form">
    <p className="ml-help">Informe como o pedido <strong>fica</strong>, com os valores totais. O que já foi pago é descontado sozinho.</p>
    {plans.length > 0 && <label className="ml-field">Plano <span className="optional">(opcional: preenche a data e o aluguel)</span>
      <select value={plan} onChange={event => choosePlan(event.target.value)}>
        <option value="">Não mudar</option>
        {plans.map(planLabel).map(label => <option key={label} value={label}>{label}</option>)}
        <option value={OTHER_PERIOD}>{OTHER_PERIOD}</option>
      </select></label>}
    <div className="rn-values">
      {delivered ? <div className="ml-field">Entrega<span className="rn-fixed">{dateLabel(delivery)}<small>já entregue</small></span></div>
        : <label className="ml-field">Entrega<DateField label="Entrega" value={start} min={todayIso()} onChange={changeStart} /></label>}
      <label className="ml-field">Retirada<DateField label="Retirada" value={end} min={minimum} onChange={setEnd} /></label>
    </div>
    <div className="rn-values">
      <label className="ml-field">Aluguel total (R$)<input inputMode="decimal" value={rental} onChange={event => setRental(event.target.value)} /></label>
      <label className="ml-field">Frete (R$)<input inputMode="decimal" value={freight} onChange={event => setFreight(event.target.value)} /></label>
    </div>
    <label className="ml-field">Motivo <span className="optional">(opcional, só para a equipe)</span>
      <input maxLength={200} value={reason} placeholder="Ex.: cliente pediu mais dias" onChange={event => setReason(event.target.value)} /></label>
    {needsCpf && <label className="ml-field">CPF da cliente (vai no contrato)
      <input inputMode="numeric" value={formatCpf(cpf)} maxLength={14} placeholder="000.000.000-00" onChange={event => setCpf(event.target.value)} /></label>}
    {problem ? <p className="ml-warn">{problem}</p> : <dl className="rn-summary">
      <div><dt>Período</dt><dd>{dateLabel(start)} a {dateLabel(end)} ({daysText(days!)})</dd></div>
      <div><dt>Total</dt><dd>{currency(total)}</dd></div>
      <div><dt>Já pago</dt><dd>{currency(paid)}</dd></div>
      <div className="due"><dt>A cliente vai pagar</dt><dd>{currency(total - paid)}</dd></div>
    </dl>}
    {!problem && changes.length > 0 && <p className="ml-help">Ao gerar, {changes.join('; ')}.</p>}
    <div className="ml-share-actions">
      <button type="button" className="button primary" disabled={busy || !!problem} onClick={() => void generate()}>
        <FileSignature size={16} /> {busy ? 'Gerando...' : total > paid ? 'Gerar contrato e pagamento' : 'Gerar contrato'}</button>
      <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>Voltar</button>
    </div>
    {error && <p className="ml-error" role="alert">{error}</p>}
  </div>
}

/** Os links numa mensagem só, pela conversa do Atendimento. Sem conversa ou fora das 24 horas, pelo WhatsApp da equipe. */
function SendLinks({ credentials, order, renewal }: { credentials: string; order: Order; renewal: OrderRenewal }) {
  const [conversation, setConversation] = useState<Conversation | null | undefined>(undefined)
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const links = renewalLinks(order, renewal)
  useEffect(() => {
    let active = true
    // Já enviado antes (aqui ou no Atendimento): os links aparecem nas mensagens da conversa.
    void api.conversationByPhone(credentials, order.customerPhone).then(async found => {
      if (!active) return
      setConversation(found)
      const messages = await api.conversationMessages(credentials, found.id)
      const urls = [renewal.contractUrl, renewal.paymentUrl].filter((url): url is string => !!url)
      if (active && urls.length) setSent(urls.every(url => messages.some(item => item.role !== 'CUSTOMER' && item.content?.includes(url))))
    }).catch(() => { if (active) setConversation(value => value ?? null) })
    return () => { active = false }
  }, [credentials, order.customerPhone, renewal.contractUrl, renewal.paymentUrl])

  if (!links.text) return links.notice ? <p className="ml-help">{links.notice}</p> : null
  const closed = !conversation || conversation.windowOpen === false
  const isa = conversation?.state !== 'HUMAN'

  async function send() {
    if (!conversation) return
    setBusy(true); setError('')
    try {
      if (isa) setConversation(await api.setConversationState(credentials, conversation.id, 'HUMAN'))
      await api.replyConversation(credentials, conversation.id, links.text)
      setSent(true)
      announceSaved('Enviado pelo chat.')
    } catch (cause) { setError(getMessage(cause)) } finally { setBusy(false) }
  }

  return <div className="ml-share">
    <p className="rn-message">{links.text}</p>
    {links.notice && <p className="ml-help">{links.notice}</p>}
    {sent && <p className="ml-ok"><Check size={16} /> Já enviado nesta conversa.</p>}
    <div className="ml-share-actions">
      {conversation === undefined ? <button type="button" className="button primary" disabled>Procurando a conversa...</button>
        : closed ? <a className="button primary" target="_blank" rel="noopener noreferrer"
          href={`https://wa.me/${order.customerPhone.replace(/\D/g, '')}?text=${encodeURIComponent(links.text)}`}>
          <MessageCircle size={16} /> Enviar pelo seu WhatsApp</a>
          : <button type="button" className={`button ${sent ? 'secondary' : 'primary'}`} disabled={busy} onClick={() => void send()}>
            <Send size={16} /> {busy ? 'Enviando...' : sent ? 'Enviar de novo' : links.contractUrl && links.paymentUrl ? 'Enviar os dois pelo chat' : 'Enviar pelo chat'}</button>}
      <button type="button" className="button secondary" onClick={() => void navigator.clipboard.writeText(links.text)
        .then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000) })}>
        {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copiado' : 'Copiar mensagem'}</button>
    </div>
    {conversation !== undefined && closed && <p className="ml-help">{conversation
      ? 'Passaram 24 horas desde a última mensagem da cliente, então o WhatsApp não deixa enviar pelo chat até ela escrever de novo.'
      : 'Esta cliente ainda não tem conversa no Atendimento.'}</p>}
    {!closed && isa && !sent && <p className="ml-help">A Isa está atendendo esta conversa: ao enviar, você assume o atendimento.</p>}
    {error && <p className="ml-error" role="alert">{error}</p>}
  </div>
}
