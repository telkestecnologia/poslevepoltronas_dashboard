import { useEffect, useState } from 'react'
import { FileSignature, MessageCircle, Send } from 'lucide-react'
import { api, type Order, type OrderRenewal } from '../../api'
import { currency, dateLabel } from '../../data/orders'
import { getMessage } from '../../utils/errors'
import { go } from '../../router'
import { WhatsAppText } from './WhatsAppText'
import { existingCustomerLinks, missingCents, pendingOrdersOf, prepareCustomerLinks, renewalLinks, type CustomerLinks } from '../orders/customerLinks'

type Props = {
  credentials: string
  phone: string
  /** A equipe assumiu a conversa e o WhatsApp ainda aceita mensagem. */
  canSend: boolean
  windowClosed: boolean
  /** O link já foi enviado nesta conversa. */
  wasSent: (url: string) => boolean
  /** Envia na conversa; lança o erro se não foi. */
  onSend: (text: string) => Promise<void>
}

/** Pedido desta cliente esperando contrato ou pagamento (do cadastro, ou de um novo contrato): os dois links numa mensagem pronta, é só enviar. */
export function CustomerLinksCards({ phone, ...props }: Props) {
  const { credentials } = props
  const [orders, setOrders] = useState<Order[]>([])
  const [renewals, setRenewals] = useState<{ order: Order; renewal: OrderRenewal }[]>([])
  useEffect(() => {
    let active = true
    const load = () => {
      void pendingOrdersOf(credentials, phone).then(found => { if (active) setOrders(found) }, () => undefined)
      void api.pendingRenewals(credentials, phone).then(found => { if (active) setRenewals(found) }, () => undefined)
    }
    load()
    // A cliente assina ou paga com a conversa aberta: o cartão acompanha.
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load() }, 20_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [credentials, phone])
  return <>
    {orders.map(order => <LinksCard key={`${order.id}:${order.status}`} {...props} order={order} />)}
    {renewals.map(({ order, renewal }) => <LinksCard key={`${renewal.id}:${renewal.status}:${renewal.missingCents}`} {...props}
      order={order} renewal={renewal} />)}
  </>
}

function LinksCard({ credentials, order, renewal, canSend, windowClosed, wasSent, onSend }: Omit<Props, 'phone'> & { order: Order; renewal?: OrderRenewal }) {
  const [links, setLinks] = useState<CustomerLinks | null>(renewal ? renewalLinks(order, renewal) : null)
  const [busy, setBusy] = useState(false)
  const [resend, setResend] = useState(false)
  const [error, setError] = useState('')

  // Links já gerados (no cadastro manual, por exemplo): a mensagem já aparece pronta.
  useEffect(() => {
    if (renewal) return
    let active = true
    existingCustomerLinks(credentials, order).then(found => { if (active && found) setLinks(current => current ?? found) }, () => undefined)
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [credentials, order.id])

  async function run(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action() } catch (cause) { setError(getMessage(cause)) } finally { setBusy(false) }
  }
  async function latest() {
    if (!renewal) return prepareCustomerLinks(credentials, order)
    const found = (await api.pendingRenewals(credentials, order.customerPhone)).find(item => item.order.id === order.id)
    if (!found || (!found.renewal.contractUrl && !found.renewal.paymentUrl))
      throw new Error('O pedido mudou e este contrato não vale mais. Abra o pedido para gerar outro.')
    return renewalLinks(found.order, found.renewal)
  }
  const prepare = () => run(async () => setLinks(await latest()))
  const send = () => run(async () => {
    // Confere na hora: se o pedido mudou, o contrato antigo já não vale e a equipe revê a mensagem nova.
    const fresh = await latest()
    if (fresh.text !== links?.text) {
      setLinks(fresh)
      setError('Os dados do pedido mudaram e a mensagem foi atualizada. Confira e envie.')
      return
    }
    await onSend(fresh.text)
    setResend(false)
  })

  const sent = !!links && !resend && [links.contractUrl, links.paymentUrl].every(url => !url || wasSent(url))
  // Data ou valor do pedido mudou depois do envio: o contrato antigo não pode ser aceito.
  const outdated = renewal?.status === 'OUTDATED'
  const waiting = renewal ? renewal.status === 'ACCEPTED' ? 'pagamento' : `novo contrato${renewal.missingCents > 0 ? ' e pagamento' : ''}`
    : order.status === 'PENDING_CONTRACT'
    ? missingCents(order) > 0 ? 'contrato e pagamento' : 'contrato' : 'pagamento'
  return <div className="wa-links">
    <div className="wa-links-head"><FileSignature size={18} aria-hidden="true" />
      <span><strong>Falta {waiting}</strong><small>{renewal ? 'Pedido' : 'Pedido manual'} de {dateLabel(order.start)} a {dateLabel(renewal?.end ?? order.end)}
        {missingCents(order) > 0 ? ` • falta pagar ${currency(missingCents(order))}` : ''}</small></span>
      <button type="button" className="wa-links-open" onClick={() => go(`/pedidos/${encodeURIComponent(order.id)}`)}>Abrir pedido</button></div>
    {outdated ? <p className="wa-links-note">O pedido mudou depois que este contrato foi gerado. Abra o pedido para gerar outro.</p>
      : sent ? <p className="wa-links-note" role="status">✓ Enviado nesta conversa. Quando a cliente assinar ou pagar, o pedido atualiza sozinho.{' '}
      <button type="button" className="wa-links-open" onClick={() => setResend(true)}>Enviar de novo</button></p>
      : !links ? <button type="button" className="button primary" disabled={busy} onClick={() => void prepare()}>
        {busy ? 'Preparando...' : `Preparar ${waiting}`}</button>
      : <>
        <div className="wa-links-text"><WhatsAppText text={links.text} /></div>
        {links.notice && <p className="wa-links-note">{links.notice}</p>}
        {windowClosed
          ? <a className="button primary" href={`https://wa.me/${order.customerPhone.replace(/\D/g, '')}?text=${encodeURIComponent(links.text)}`}
            target="_blank" rel="noopener noreferrer"><MessageCircle size={16} /> Enviar pelo seu WhatsApp</a>
          : <button type="button" className="button primary" disabled={busy || !canSend} onClick={() => void send()}>
            <Send size={16} /> {busy ? 'Enviando...' : links.contractUrl && links.paymentUrl ? 'Enviar os dois' : 'Enviar'}</button>}
        {!windowClosed && !canSend && <p className="wa-links-note">Para enviar, clique em “Assumir conversa”.</p>}
      </>}
    {error && <p className="wa-links-error" role="alert">{error}{/CPF/i.test(error) ? ' Use “Abrir pedido” para preencher.' : ''}</p>}
  </div>
}
