import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { chairName } from '../../utils/branches'
import { AlertTriangle, Armchair, Check, ChevronRight, MessagesSquare, Sparkles } from 'lucide-react'
import { api, REAL_SOURCES, type Conversation, type MenuSummary, type Order, type OrderStatus } from '../../api'
import { fetchAllOrders, isRealOrder, orderStatusLabel, paymentAlert, paymentName, usePolling } from '../../data/orders'

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
import type { Page } from '../../types'
import { timeLabel } from '../../utils/time'
import { helpDetail, helpTitle, needsHelp } from '../../utils/conversations'
import { desktopNotificationsOn, desktopNotificationsWanted } from '../profile/NotificationToggle'
import { playNotificationSound } from '../../utils/notificationSound'
import './attention.css'

/** Para onde o aviso leva: o pedido ou a conversa daquele aviso, ou a tela com o filtro certo. */
export type AttentionTarget = { page: Page; id?: string; chairStatus?: 'MAINTENANCE' }
type Alert = { key: string; level: 'urgent' | 'warning'; title: string; detail: string; target: AttentionTarget }

const zone = 'America/Fortaleza'
const notified = new Set<string>()

function todayIso() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: zone })
}

function addDays(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function shortDate(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))
}

function time(iso: string) {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(new Date(iso))
}

/** Pedidos que podem gerar um aviso (regras em buildAlerts). */
const attentionStatuses: OrderStatus[] = ['PENDING_PAYMENT', 'PAYMENT_REVIEW', 'PAYMENT_CONFIRMED', 'DELIVERY_PENDING', 'IN_USE', 'PICKUP_PENDING',
  'AWAITING_NEW_DATE']
/** Com o bloqueio da remarcação a até tantos dias de começar, a equipe é lembrada de confirmar a nova data. */
const RESCHEDULE_WARNING_DAYS = 7

/** Só os pedidos em andamento ou com problema em aberto, já filtrados no servidor. */
async function fetchAttentionOrders(credentials: string) {
  const [active, withIssues] = await Promise.all([
    fetchAllOrders(credentials, { source: REAL_SOURCES, statuses: attentionStatuses }),
    fetchAllOrders(credentials, { source: REAL_SOURCES, openIssues: true }),
  ])
  const byId = new Map(active.map(order => [order.id, order]))
  for (const order of withIssues) byId.set(order.id, order)
  return [...byId.values()]
}

/** Mesmas regras de "Precisa da sua atenção" do app. */
function buildAlerts({ orders, conversations, unanswered, maintenance }: {
  orders: Order[]; conversations: Conversation[]; unanswered: number; maintenance: number
}): Alert[] {
  const now = todayIso()
  const tomorrow = addDays(now, 1)
  const items: Alert[] = []
  const who = (order: Order) => `${order.customerName} (${order.municipalityName}/${order.municipalityUf}, ${order.address})`
  const toOrder = (order: Order): AttentionTarget => ({ page: 'orders', id: order.id })
  for (const order of orders.filter(item => isRealOrder(item))) {
    // Cliente mudou o horário pela Isa nas últimas 24 h.
    for (const event of order.history.filter(item => item.action === 'SCHEDULE_CHANGED' && item.actor === 'ai'
      && Date.now() - new Date(item.at).getTime() < 86_400_000)) {
      items.push({ key: `schedule-${order.id}-${event.at}`, level: 'urgent', title: 'Cliente mudou o horário', target: toOrder(order),
        detail: `${who(order)}: ${event.note}` })
    }
    if (order.status === 'PAYMENT_REVIEW') {
      items.push({ key: `review-${order.id}`, level: 'urgent', title: orderStatusLabel(order), target: toOrder(order),
        detail: `${who(order)}: confira o recebimento no Asaas antes de falar com o cliente.` })
    }
    for (const issue of order.issues.filter(item => item.status === 'OPEN')) {
      items.push({ key: `issue-${issue.id}`, level: 'urgent', title: `Problema em aberto: ${issue.title}`, target: toOrder(order),
        detail: `${who(order)} • ${chairName(order.chairCode, order.branchName)}` })
    }
    const waitingDelivery = order.status === 'PAYMENT_CONFIRMED' || order.status === 'DELIVERY_PENDING'
    const waitingPickup = order.status === 'IN_USE' || order.status === 'PICKUP_PENDING'
    if (waitingDelivery && (order.deliveryDate ?? order.start) < now) {
      items.push({ key: `late-delivery-${order.id}`, level: 'urgent', title: 'Entrega atrasada', target: toOrder(order),
        detail: `${who(order)}: estava prevista para ${shortDate((order.deliveryDate ?? order.start))}.` })
    } else if (waitingDelivery && (order.deliveryDate ?? order.start) <= tomorrow && !order.courierId) {
      items.push({ key: `courier-${order.id}`, level: 'warning', title: 'Entrega sem entregador', target: toOrder(order),
        detail: `${who(order)}: entrega ${(order.deliveryDate ?? order.start) === now ? 'hoje' : 'amanhã'}${order.deliveryTime ? ` ${timeLabel(order.deliveryTime)}` : ''}.` })
    } else if (waitingDelivery) {
      items.push({ key: `deliver-${order.id}`, level: 'warning', title: 'Entregar poltrona', target: toOrder(order),
        detail: `${who(order)}: entrega em ${shortDate((order.deliveryDate ?? order.start))}${order.deliveryTime ? ` ${timeLabel(order.deliveryTime)}` : ''}.` })
    }
    if (waitingPickup && (order.pickupDate ?? order.end) < now) {
      items.push({ key: `late-pickup-${order.id}`, level: 'urgent', title: 'Retirada atrasada', target: toOrder(order),
        detail: `${who(order)}: estava prevista para ${shortDate((order.pickupDate ?? order.end))}.` })
    } else if (order.status === 'PICKUP_PENDING') {
      items.push({ key: `pickup-${order.id}`, level: 'warning', title: 'Retirar poltrona', target: toOrder(order),
        detail: `${who(order)}: retirada em ${shortDate((order.pickupDate ?? order.end))}${order.pickupTime ? ` ${timeLabel(order.pickupTime)}` : ''}.` })
    }
    // Remarcação sem data confirmada: avisa quando o bloqueio está perto de começar, já começou ou venceu.
    if (order.status === 'AWAITING_NEW_DATE') {
      const hold = order.rescheduleHold
      if (!hold) {
        items.push({ key: `reschedule-${order.id}`, level: 'warning', title: 'Remarcação sem poltrona bloqueada', target: toOrder(order),
          detail: `${who(order)}: o pedido aguarda a nova data sem poltrona bloqueada. Marque a data quando a cliente tiver.` })
      } else if (hold.end < now) {
        items.push({ key: `reschedule-${order.id}`, level: 'urgent', title: 'Bloqueio da remarcação venceu', target: toOrder(order),
          detail: `${who(order)}: a poltrona ${hold.chairCode} ficou bloqueada até ${shortDate(hold.end)} e a nova data não foi marcada.` })
      } else if (hold.start <= addDays(now, RESCHEDULE_WARNING_DAYS)) {
        const started = hold.start <= now
        items.push({ key: `reschedule-${order.id}`, level: started ? 'urgent' : 'warning', title: 'Remarcação sem data definida', target: toOrder(order),
          detail: `${who(order)}: a poltrona ${hold.chairCode} está bloqueada ${started ? 'desde' : 'a partir de'} ${shortDate(hold.start)} `
            + `(até ${shortDate(hold.end)}) e a cliente ainda não confirmou a nova data.` })
      }
    }
    // Cadastro Manual com valor a receber e entrega amanhã: a cliente já recebeu os lembretes do restante pelo WhatsApp.
    const pending = paymentAlert(order, now)
    if (pending) {
      items.push({ key: `balance-${order.id}`, level: 'urgent', title: 'Pagamento pendente', target: toOrder(order),
        detail: `${order.customerName}: ${pending.text}.` })
    }
    if (order.status === 'PENDING_PAYMENT' && order.expiresAt) {
      const left = new Date(order.expiresAt).getTime() - Date.now()
      if (left > 0 && left < 2 * 60 * 60_000) {
        items.push({ key: `expiring-${order.id}`, level: 'warning', title: `${capitalized(paymentName(order))} perto de vencer`, target: toOrder(order),
          detail: `${who(order)}: a reserva vence às ${time(order.expiresAt)}.` })
      }
    }
  }
  for (const conversation of conversations.filter(needsHelp)) {
    items.push({ key: `help-${conversation.id}-${conversation.lastMessageAt}`, level: 'urgent',
      target: { page: 'conversations', id: conversation.id },
      title: helpTitle(conversation), detail: helpDetail(conversation) })
  }
  if (unanswered > 0) {
    items.push({ key: 'unanswered', level: 'warning', title: `${unanswered} ${unanswered === 1 ? 'dúvida' : 'dúvidas'} sem resposta`,
      detail: 'Clientes perguntaram e a Isa não soube responder.', target: { page: 'ai' } })
  }
  if (maintenance > 0) {
    items.push({ key: 'maintenance', level: 'warning', title: `${maintenance} ${maintenance === 1 ? 'poltrona' : 'poltronas'} em manutenção`,
      detail: 'Elas não aparecem para aluguel no site.', target: { page: 'chairs', chairStatus: 'MAINTENANCE' } })
  }
  return items.sort((a, b) => (a.level === b.level ? 0 : a.level === 'urgent' ? -1 : 1))
}


function iconOf(alert: Alert) {
  if (alert.target.page === 'conversations') return <MessagesSquare size={17} />
  if (alert.target.page === 'ai') return <Sparkles size={17} />
  if (alert.target.page === 'chairs') return <Armchair size={17} />
  return <AlertTriangle size={17} />
}

/** Sem mudança no resumo do menu, a lista de conversas ainda é conferida a cada 2 min e os pedidos a cada 5. */
const CONVERSATIONS_IDLE_MS = 120_000
const ORDERS_IDLE_MS = 5 * 60_000

/**
 * "Precisa da sua atenção" da Visão geral. A lista de conversas é buscada quando o resumo do menu mostra mensagem nova
 * de cliente ou mudança nas conversas pedindo atenção (e a cada 2 min); antes vinha a cada 10 s (30/11/2026). Os
 * pedidos dos avisos só são baixados de novo quando a assinatura deles no resumo muda (e a cada 5 min); antes, todas as
 * páginas a cada 30 s. Backend sem a assinatura: continua a cada 30 s. As dúvidas da Isa vêm do resumo. Com as notificações do navegador ligadas, cada
 * aviso urgente novo vira uma notificação que abre o pedido ou a conversa.
 */
export function AttentionPanel({ credentials, summary, onOpen }: {
  credentials: string; summary: MenuSummary | null; onOpen: (target: AttentionTarget) => void
}) {
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const unanswered = summary?.unanswered ?? 0
  const [maintenance, setMaintenance] = useState(0)
  const [showAll, setShowAll] = useState(false)
  // Ligadas por padrão (só o Perfil desliga). Na primeira vez, o navegador pede a permissão.
  const [notifyOn, setNotifyOn] = useState(desktopNotificationsOn)
  useEffect(() => {
    if (notifyOn || !desktopNotificationsWanted() || typeof Notification === 'undefined' || Notification.permission !== 'default') return
    void Notification.requestPermission().then(permission => setNotifyOn(permission === 'granted'), () => {})
  }, [notifyOn])
  const primed = useRef(false)
  const onOpenRef = useRef(onOpen)
  useEffect(() => { onOpenRef.current = onOpen }, [onOpen])

  const loadConversations = useCallback(() => api.conversations(credentials)
    .then(page => setConversations(page.items), () => {}), [credentials])

  // Uma falha aqui só esconde o aviso correspondente.
  const loadOrders = useCallback(() => Promise.all([
    fetchAttentionOrders(credentials).then(setOrders, () => setOrders(current => current ?? [])),
    api.chairs(credentials, { page: 0, size: 1, search: '', status: 'MAINTENANCE', branchId: 'ALL' })
      .then(page => setMaintenance(page.total), () => {}),
  ]), [credentials])

  usePolling(loadConversations, CONVERSATIONS_IDLE_MS)
  const version = summary?.attentionOrdersVersion ?? null
  usePolling(loadOrders, version ? ORDERS_IDLE_MS : 30_000)

  // Mensagem nova de cliente ou mudança no número de conversas pedindo atenção: busca a lista na hora.
  const signature = summary ? `${summary.conversationsNeedingAttention}|${summary.lastCustomerActivityAt ?? ''}` : null
  const lastSignature = useRef<string | null>(null)
  useEffect(() => {
    if (!signature) return
    const previous = lastSignature.current
    lastSignature.current = signature
    if (previous !== null && previous !== signature) void loadConversations()
  }, [signature, loadConversations])

  // Algum pedido dos avisos mudou (entrou, saiu, mudou de status, ganhou evento ou problema): busca os pedidos na hora.
  const lastVersion = useRef<string | null>(null)
  useEffect(() => {
    if (!version) return
    const previous = lastVersion.current
    lastVersion.current = version
    if (previous !== null && previous !== version) void loadOrders()
  }, [version, loadOrders])

  const alerts = useMemo(() => orders === null ? null
    : buildAlerts({ orders, conversations, unanswered, maintenance }), [orders, conversations, unanswered, maintenance])

  useEffect(() => {
    if (!notifyOn || !alerts) return
    // Os avisos que já estavam lá ao abrir a tela não viram notificação; só os que chegarem depois.
    if (!primed.current) {
      primed.current = true
      alerts.forEach(alert => notified.add(alert.key))
      return
    }
    const fresh = alerts.filter(item => item.level === 'urgent' && !notified.has(item.key))
    if (fresh.length > 0) playNotificationSound()
    for (const alert of fresh) {
      notified.add(alert.key)
      const notification = new Notification(`🚨 URGENTE • ${alert.title}`, { body: alert.detail, icon: '/logo-pos-leve-icon.webp', tag: alert.key, requireInteraction: true, silent: false })
      notification.onclick = () => { window.focus(); onOpenRef.current(alert.target) }
    }
  }, [alerts, notifyOn])

  const list = alerts ?? []
  const shown = showAll ? list : list.slice(0, 3)
  const urgent = list.filter(alert => alert.level === 'urgent').length

  return <section className="glass-backdrop" aria-label="Notificações">
    <span className="glass-blob teal" /><span className="glass-blob coral" />
    <div className="attention-head"><h2>Precisa da sua atenção</h2>
      {list.length > 0 && <span className={`attention-count${urgent ? ' urgent' : ''}`}>{list.length}</span>}
      {urgent > 0 && <span className="attention-urgent-label">⚠ {urgent} {urgent === 1 ? 'urgente' : 'urgentes'}</span>}</div>
    {alerts === null ? <div className="glass-card attention-empty"><p>Carregando avisos…</p></div>
      : list.length === 0 ? <div className="glass-card attention-empty"><span className="attention-ok"><Check size={18} /></span>
        <div><strong>Tudo em dia</strong></div></div>
        : <div className={`glass-card attention-list${urgent ? ' has-urgent' : ''}`}>
          {shown.map(alert => <button type="button" key={alert.key} className={`attention-row ${alert.level}`} onClick={() => onOpen(alert.target)}>
            <span className={`attention-icon ${alert.level}`}>{iconOf(alert)}</span>
            <span className="attention-text">{alert.level === 'urgent' && <em className="attention-tag">URGENTE</em>}<strong>{alert.title}</strong><small>{alert.detail}</small></span>
            <ChevronRight size={16} />
          </button>)}
          {list.length > 3 && <button type="button" className="attention-more" onClick={() => setShowAll(value => !value)}>
            {showAll ? 'Mostrar menos' : `Ver todos os ${list.length} avisos`}</button>}
        </div>}
  </section>
}
