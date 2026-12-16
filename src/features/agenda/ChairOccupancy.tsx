import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Building2, ChevronLeft, ChevronRight, ClipboardPlus, X } from 'lucide-react'
import { api, REAL_SOURCES, type Branch, type Chair, type ManualBlock, type Order, type OrderStatus } from '../../api'
import { balanceCents, currency, fetchAllOrders, usePolling } from '../../data/orders'
import { branchLabel, chairName, onlyOfficialBranches } from '../../utils/branches'
import { getMessage } from '../../utils/errors'
import './chair-occupancy.css'
import '../orders/manual-order.css'
import { ManualOrderWizard } from '../orders/ManualOrderWizard'
import { AllBranchesOption } from '../../components/BranchScopePicker'

// Pedidos que seguram a poltrona (mesma regra do Cadastro Manual) e os concluídos, para os dias que já passaram.
const HOLDING: OrderStatus[] = ['PAYMENT_CONFIRMED', 'DELIVERY_PENDING', 'IN_USE', 'PICKUP_PENDING', 'COMPLETED']
const WITH_CLIENT: OrderStatus[] = ['IN_USE', 'PICKUP_PENDING']
// Pedidos ainda em andamento (de hoje em diante), sem limite de data: dizem até quando a poltrona livre continua livre.
const ACTIVE: OrderStatus[] = ['PAYMENT_CONFIRMED', 'DELIVERY_PENDING', 'IN_USE', 'PICKUP_PENDING', 'AWAITING_NEW_DATE']
// Quantos dias antes do mês olhar para saber desde quando a poltrona está livre.
const LOOKBACK_DAYS = 120
const weekdayInitials = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const monthOnly = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' })
// Cores das barras: alugada em verde jade; vermelho para quem ainda falta pagar e roxo para a data
// pendente (cirurgia remarcada, aguardando a cliente confirmar a nova data).
const COLOR = { rented: '#3fc79a', noMassage: '#5b9bd5', due: '#ef5350', pending: '#8e24aa' }

/** Poltrona sem massagem: marcada no cadastro (modelo ou observação com "sem massagem"). */
export function withoutMassage(chair: { model?: string | null; notes?: string | null }) {
  return /sem\s+massag/i.test(`${chair.model ?? ''} ${chair.notes ?? ''}`)
}

/**
 * Bairro da entrega, tirado do endereço ("Rua X, 101, Novo Maranguape II, Maranguape/CE" → "Novo Maranguape II"). Sem
 * bairro reconhecível, a cidade.
 */
function districtOf(order: Order) {
  const city = order.municipalityName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const parts = (order.address ?? '').split(/\s*[,–-]\s*/).map(part => part.trim()).filter(Boolean)
  const candidates = parts.slice(1).filter(part => {
    const plain = part.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    return !/^\d/.test(part) && !/^(s\/?n|sn|cep|apto?|ap\b|casa|bloco|bl\b|lote|qd|quadra)/.test(plain)
      && !plain.startsWith(city) && !/\/[a-z]{2}$/.test(plain) && plain !== 'ce'
  })
  return candidates.at(-1) ?? order.municipalityName
}

/** Dias do aluguel (do primeiro ao último dia, contando os dois). */
function rentalDays(order: Order) {
  return Math.round((Date.parse(`${order.end}T12:00:00Z`) - Date.parse(`${order.start}T12:00:00Z`)) / 86_400_000) // o dia da entrega não conta
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name
}

/** "08:00" ou a faixa "08:00–12:00". */
function timeOf(value: string | null) {
  if (!value) return ''
  return value.length >= 11 ? `${value.slice(0, 5)}–${value.slice(6, 11)}` : value.slice(0, 5)
}

type Busy = { start: string; end: string; label: string; orderId?: string; order?: Order; blocked?: boolean; pending?: boolean }
/** Trecho da linha: dias seguidos no mesmo estado (livre, o mesmo aluguel, o mesmo bloqueio ou manutenção). */
/** period: o período inteiro do aluguel ou do bloqueio, mesmo quando passa do mês na tela (ex.: 25/11 a 15/12). */
type Segment = { from: number; length: number; free: boolean; label: string; orderId?: string; period?: string; order?: Order; blocked?: boolean; pending?: boolean }
/** agendaBranchId: filial escolhida no topo da Agenda. admin: o administrador também escolhe a filial no próprio gráfico. */
type Props = { credentials: string; branches: Branch[]; agendaBranchId: string; admin: boolean; today: string; onOpenOrder: (id: string) => void }

/** Dia (Fortaleza) em que o pedido foi concluído, pelo histórico. */
function completedOn(order: Order) {
  const at = [...(order.history ?? [])].reverse().find(event => event.action === 'STATUS_COMPLETED')?.at
  return at ? new Date(at).toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' }) : null
}

/** Dias em que cada poltrona está ocupada: do estoque bloqueado (ou do aluguel) até a retirada, e os bloqueios manuais. */
export function busyByChair(orders: Order[], blocks: ManualBlock[], today: string) {
  const busy = new Map<string, Busy[]>()
  const add = (chairId: string, item: Busy) => busy.set(chairId, [...busy.get(chairId) ?? [], item])
  // Pedidos em andamento primeiro: no dia em que um concluído e outro ainda se cruzam, a barra mostra o que está com a poltrona.
  const ordered = [...orders.filter(order => order.status !== 'COMPLETED'), ...orders.filter(order => order.status === 'COMPLETED')]
  for (const order of ordered) {
    // Aguardando a nova data: a poltrona fica ocupada pelo bloqueio da remarcação, não pelo período pago antes.
    if (order.status === 'AWAITING_NEW_DATE') {
      const hold = order.rescheduleHold
      if (hold) add(hold.chairId, { start: hold.start, end: hold.end, label: `Data a confirmar • ${order.customerName}`, orderId: order.id, order, pending: true })
      continue
    }
    if (!order.chairId) continue
    const planned = order.stockEnd ?? order.end
    let end = order.pickupDate && order.pickupDate > planned ? order.pickupDate : planned
    // Retirada atrasada: a poltrona continua com a cliente até hoje.
    if (WITH_CLIENT.includes(order.status) && end < today) end = today
    // Devolvida antes do fim do aluguel: a poltrona fica livre a partir do dia em que o pedido foi concluído.
    if (order.status === 'COMPLETED' && end > today) end = completedOn(order) ?? end
    add(order.chairId, { start: order.stockStart ?? order.start, end, label: `Alugada • ${order.customerName}`, orderId: order.id, order })
  }
  for (const block of blocks) add(block.chairId, { start: block.start, end: block.end, label: `Bloqueada • ${block.reason}`, blocked: true })
  return busy
}

/** Junta os dias seguidos no mesmo estado num trecho só da linha. */
function segmentsOf(days: string[], busy: Busy[], maintenance: boolean): Segment[] {
  const segments: Segment[] = []
  let last: Busy | null | undefined
  days.forEach((day, index) => {
    const found = maintenance ? null : busy.find(item => item.start <= day && day <= item.end) ?? null
    const previous = segments[segments.length - 1]
    if (previous && found === last) { previous.length += 1; return }
    last = found
    segments.push(maintenance ? { from: index, length: 1, free: false, label: 'Em manutenção', blocked: true }
      : found ? { from: index, length: 1, free: false, label: found.label, orderId: found.orderId, order: found.order, blocked: found.blocked, pending: found.pending,
        period: found.start === found.end ? dayLabel(found.start) : `${dayLabel(found.start)} a ${dayLabel(found.end)}` }
      : { from: index, length: 1, free: true, label: 'Livre' })
  })
  // Trecho livre: o período inteiro, mesmo passando do mês (do dia depois do aluguel anterior ao dia antes do próximo).
  for (const segment of segments) {
    if (!segment.free) continue
    const first = days[segment.from]
    const lastDay = days[segment.from + segment.length - 1]
    const before = busy.filter(item => item.end < first).map(item => item.end).sort().pop()
    const after = busy.filter(item => item.start > lastDay).map(item => item.start).sort()[0]
    const start = before ? shiftDay(before, 1) : null
    const end = after ? shiftDay(after, -1) : null
    segment.period = start && end ? (start === end ? dayLabel(start) : `${dayLabel(start)} a ${dayLabel(end)}`)
      : start ? `a partir de ${dayLabel(start)}` : end ? `até ${dayLabel(end)}` : 'sem aluguel marcado'
  }
  return segments
}

/** Segunda-feira da semana do dia (a semana vai de segunda a domingo, como na agenda do celular). */
function mondayOf(iso: string) {
  const weekday = new Date(`${iso}T12:00:00Z`).getUTCDay()
  return shiftDay(iso, weekday === 0 ? -6 : 1 - weekday)
}

function weekDays(monday: string) {
  return Array.from({ length: 7 }, (_, index) => shiftDay(monday, index))
}

/** Todos os dias do mês da data. */
function monthDays(iso: string) {
  const [year, month] = iso.split('-').map(Number)
  return Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, index) => shiftDay(`${iso.slice(0, 7)}-01`, index))
}

type View = 'week' | 'month'
const VIEW_KEY = 'posleve-ocupacao-visao'
/** A última visão escolhida neste navegador (semana, se nunca escolheu). */
function savedView(): View {
  try { return localStorage.getItem(VIEW_KEY) === 'month' ? 'month' : 'week' } catch { return 'week' }
}

function shiftDay(iso: string, offset: number) {
  const date = new Date(`${iso}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

function dayLabel(iso: string) {
  return `${iso.slice(8)}/${iso.slice(5, 7)}`
}

/**
 * Ocupação das poltronas no estilo da agenda do celular: a semana com os dias no topo (hoje num círculo azul), uma linha
 * por poltrona com uma barra colorida para cada aluguel ("3 Juliana - 30 dias - Fortaleza"), bloqueio ou manutenção, e
 * embaixo as entregas (verde) e retiradas (laranja) de cada dia. O espaço vazio na linha é a poltrona livre. Na visão do
 * mês, as mesmas barras com todos os dias do mês; as entregas e retiradas viram a quantidade, e clicar no dia abre a semana.
 */
export function ChairOccupancy({ credentials, branches, agendaBranchId, admin, today, onOpenOrder }: Props) {
  // Filial do gráfico: segue o filtro do topo da Agenda até o administrador escolher outra aqui (trocar o do topo volta a
  // seguir). O parceiro só recebe do servidor as filiais dele.
  const [picked, setPicked] = useState<{ from: string; id: string } | null>(null)
  const branchId = admin && picked && picked.from === agendaBranchId ? picked.id : agendaBranchId
  const [view, setView] = useState<View>(savedView)
  // Um dia dentro da semana ou do mês na tela.
  const [anchor, setAnchor] = useState(today)
  const [data, setData] = useState<{ key: string; days: string[]; chairs: Chair[]; orders: Order[]; blocks: ManualBlock[] } | null>(null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const request = useRef(0)
  const start = view === 'month' ? `${anchor.slice(0, 7)}-01` : mondayOf(anchor)
  const days = useMemo(() => view === 'month' ? monthDays(start) : weekDays(start), [view, start])
  const from = days[0]
  const to = days[days.length - 1]
  const key = JSON.stringify({ branchId, from, to })

  const load = useCallback(async () => {
    const id = ++request.current
    const branch = branchId === 'ALL' ? undefined : branchId
    try {
      const chairs: Chair[] = []
      for (let page = 0; page < 20; page += 1) {
        const result = await api.chairs(credentials, { page, size: 100, search: '', status: 'ALL', branchId })
        chairs.push(...result.items)
        if (result.items.length < 100 || chairs.length >= result.total) break
      }
      const [inRange, withClient, blocks] = await Promise.all([
        // O período na tela e alguns meses antes (para saber desde quando a poltrona livre está livre).
        fetchAllOrders(credentials, { source: REAL_SOURCES, statuses: HOLDING, branchId: branch, from: shiftDay(from, -LOOKBACK_DAYS), to }),
        // Pedidos em andamento de qualquer data: retiradas atrasadas e os próximos aluguéis depois do período na tela.
        fetchAllOrders(credentials, { source: REAL_SOURCES, statuses: ACTIVE, branchId: branch }),
        api.blocks(credentials),
      ])
      if (id !== request.current) return
      const orders = new Map([...inRange, ...withClient].map(order => [order.id, order]))
      setData({ key, days, chairs, orders: [...orders.values()], blocks })
      setError('')
    } catch (cause) {
      if (id === request.current) setError(getMessage(cause))
    }
  }, [credentials, branchId, from, to, key, days])

  usePolling(load, 30_000)

  // Trocando o período (ou a filial), o anterior continua na tela, apagado, até o novo chegar: o cartão não muda de
  // tamanho e a página não pula para cima.
  const current = data
  const stale = !!data && data.key !== key
  const shownDays = current?.days ?? days
  // Pelo que está na tela: ao trocar de visão, a antiga fica até os dados da nova chegarem.
  const monthly = shownDays.length > 7
  const groups = useMemo(() => {
    if (!current) return []
    const busy = busyByChair(current.orders, current.blocks, today)
    return branches.filter(branch => branchId === 'ALL' || branch.id === branchId).map(branch => ({
      branch,
      rows: current.chairs.filter(chair => chair.branchId === branch.id && chair.status !== 'INACTIVE')
        .sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true }))
        .map(chair => ({ chair, name: chairName(chair.code, branch.name), segments: segmentsOf(current.days, busy.get(chair.id) ?? [], chair.status === 'MAINTENANCE') })),
    })).filter(group => group.rows.length > 0)
  }, [current, branches, branchId, today])

  const rows = groups.flatMap(group => group.rows)
  const numberOf = (code: string) => String(Number(code.match(/(\d+)\D*$/)?.[1] ?? 0) || code)
  const freeOn = shownDays.map((_, index) => rows.filter(row => row.segments.some(segment => segment.free
    && segment.from <= index && index < segment.from + segment.length)).length)
  const todayIndex = shownDays.indexOf(today)
  // Mês no celular: não cabe inteiro, então já abre rolado até hoje (com uns dias antes à vista).
  const calendar = useRef<HTMLDivElement>(null)
  const firstShown = shownDays[0]
  const loaded = rows.length > 0
  useEffect(() => {
    const box = calendar.current
    if (!monthly || !box || todayIndex < 0) return
    box.scrollLeft = (box.scrollWidth - box.clientWidth) * Math.max(0, todayIndex - 2) / Math.max(1, shownDays.length - 10)
    // Só ao abrir o mês: a atualização automática não mexe na rolagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthly, firstShown, loaded])

  // Entregas e retiradas de cada dia, pelo horário combinado.
  const moves = useMemo(() => {
    if (!current) return shownDays.map(() => [])
    const shown = new Set(groups.flatMap(group => group.rows.map(row => row.chair.id)))
    return shownDays.map(day => current.orders.filter(order => shown.has(order.chairId) && order.status !== 'AWAITING_NEW_DATE')
      .flatMap(order => [
        ...((order.deliveryDate ?? order.start) === day ? [{ kind: 'delivery' as const, order, time: order.deliveryTime }] : []),
        // Já devolvida (concluída antes do dia marcado): a retirada não aparece mais nos próximos dias.
        ...((order.pickupDate ?? order.end) === day && !(order.status === 'COMPLETED' && day > today)
          ? [{ kind: 'pickup' as const, order, time: order.pickupTime }] : []),
      ]).sort((a, b) => a.kind.localeCompare(b.kind) || (a.time ?? '99').localeCompare(b.time ?? '99')))
  }, [current, groups, shownDays, today])

  const lastShown = shownDays[shownDays.length - 1]
  const firstMonth = monthOnly.format(new Date(`${shownDays[0]}T12:00:00Z`))
  const lastMonth = monthOnly.format(new Date(`${lastShown}T12:00:00Z`))
  const periodTitle = firstMonth === lastMonth ? monthFormatter.format(new Date(`${lastShown}T12:00:00Z`))
    : `${firstMonth} – ${monthFormatter.format(new Date(`${lastShown}T12:00:00Z`))}`

  // Deslizar para o lado troca de semana: para a esquerda, os próximos dias; para a direita, os anteriores. Funciona
  // com o dedo, arrastando com o mouse e com dois dedos no touchpad. Depois de arrastar, o clique não abre o pedido.
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)
  const dragged = useRef(false)
  const wheel = useRef({ sum: 0, at: 0 })
  // Direção da última troca: a semana nova entra deslizando desse lado quando chega.
  const slide = useRef<'next' | 'prev' | null>(null)
  function go(step: 1 | -1) {
    slide.current = step > 0 ? 'next' : 'prev'
    setAnchor(view === 'month' ? (step > 0 ? shiftDay(to, 1) : shiftDay(from, -1)) : shiftDay(from, 7 * step))
  }
  /** Troca de visão sem sair do lugar: com hoje na tela, abre onde está hoje; senão, no dia informado ou no começo. */
  function show(next: View, day = days.includes(today) ? today : view === 'week' ? days[3] : days[0]) {
    slide.current = null
    setAnchor(day)
    setView(next)
    try { localStorage.setItem(VIEW_KEY, next) } catch { /* sem armazenamento local */ }
  }
  const swipe = {
    onPointerDown: (event: React.PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
      dragged.current = false
    },
    onPointerMove: (event: React.PointerEvent) => {
      const start = drag.current
      if (!start || start.id !== event.pointerId) return
      const dx = event.clientX - start.x
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(event.clientY - start.y)) {
        dragged.current = true
        ;(event.currentTarget as HTMLElement).style.transform = `translateX(${Math.max(-120, Math.min(120, dx * 0.6))}px)`
      }
    },
    onPointerUp: (event: React.PointerEvent) => {
      const start = drag.current
      drag.current = null
      ;(event.currentTarget as HTMLElement).style.transform = ''
      if (!start) return
      const dx = event.clientX - start.x
      if (dragged.current && Math.abs(dx) > 60) go(dx < 0 ? 1 : -1)
    },
    onPointerCancel: (event: React.PointerEvent) => {
      drag.current = null
      ;(event.currentTarget as HTMLElement).style.transform = ''
    },
    onClickCapture: (event: React.MouseEvent) => {
      if (dragged.current) { event.stopPropagation(); event.preventDefault(); dragged.current = false }
    },
    onWheel: (event: React.WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
      const now = Date.now()
      if (now - wheel.current.at < 600) return
      wheel.current.sum += event.deltaX
      if (Math.abs(wheel.current.sum) > 80) {
        go(wheel.current.sum > 0 ? 1 : -1)
        wheel.current = { sum: 0, at: now }
      }
    },
  }

  return <section className="panel occupancy" aria-label="Poltronas livres e ocupadas por dia">
    <div className="occupancy-heading">
      <div><span className="eyebrow">OCUPAÇÃO DAS POLTRONAS</span>
        <h2>Poltronas livres e ocupadas por dia</h2>
        <p>{todayIndex >= 0 && rows.length ? `Hoje: ${freeOn[todayIndex]} de ${rows.length} livres` : `${rows.length} poltronas`}{stale ? ' • carregando...' : ''}</p></div>
      <div className="occupancy-controls">
      {admin && <label className="order-pill occupancy-branch-pill"><span className="order-pill-icon"><Building2 size={15} /></span>
        <select aria-label="Filial do gráfico" value={branchId} onChange={event => setPicked({ from: agendaBranchId, id: event.target.value })}>
          <AllBranchesOption value="ALL" />
          {branches.map(item => <option key={item.id} value={item.id}>{branchLabel(item.name)}</option>)}
        </select></label>}
      {/* Novo pedido: o mesmo cadastro do Cadastro Manual, numa janela no meio da tela. */}
      <button type="button" className="button primary occupancy-add" onClick={() => setAdding(true)}><ClipboardPlus size={16} /> Novo pedido</button>
      <div className="occupancy-view" role="group" aria-label="Visão do gráfico">
        {(['week', 'month'] as const).map(item => <button type="button" key={item} className={view === item ? 'on' : ''} aria-pressed={view === item}
          onClick={() => { if (view !== item) show(item) }}>{item === 'week' ? 'Semana' : 'Mês'}</button>)}
      </div>
      <div className="occupancy-month" role="group" aria-label={view === 'month' ? 'Mês do gráfico' : 'Semana do gráfico'}>
        <button type="button" aria-label={view === 'month' ? 'Mês anterior' : 'Semana anterior'} onClick={() => go(-1)}><ChevronLeft size={18} /></button>
        <strong>{periodTitle}</strong>
        <button type="button" aria-label={view === 'month' ? 'Próximo mês' : 'Próxima semana'} onClick={() => go(1)}><ChevronRight size={18} /></button>
        {!days.includes(today) && <button type="button" className="occupancy-today" onClick={() => setAnchor(today)}>Hoje</button>}
      </div>
      </div>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {!current ? (error ? null : <p className="occupancy-empty">Carregando poltronas...</p>)
      : rows.length === 0 ? <p className="occupancy-empty">Nenhuma poltrona nesta filial.</p>
      // No mês, arrastar para o lado rola os dias no celular; a troca de mês é pelas setas.
      : <div ref={calendar} className={`cal${monthly ? ' monthly' : ''}${stale ? ' is-stale' : ''}${slide.current ? ` slide-${slide.current}` : ''}`} aria-busy={stale}
        {...(monthly ? {} : swipe)} style={{ '--cols': shownDays.length } as React.CSSProperties} key={`${shownDays[0]}-${shownDays.length}`}>
        {/* Dias da semana no topo: letra e número, hoje num círculo azul. */}
        <div className="cal-row cal-days">
          <span className="cal-gutter" />
          {shownDays.map(day => {
            const content = <><small>{weekdayInitials[new Date(`${day}T12:00:00Z`).getUTCDay()]}</small><b>{Number(day.slice(8))}</b></>
            const className = `cal-day${day === today ? ' today' : ''}`
            return monthly ? <button type="button" key={day} className={className} title={`Abrir a semana de ${dayLabel(day)}`}
              aria-label={`Abrir a semana de ${dayLabel(day)}`} onClick={() => show('week', day)}>{content}</button>
              : <span key={day} className={className}>{content}</span>
          })}
        </div>
        <div className="cal-body">
          {groups.map(group => <div key={group.branch.id}>
            {branchId === 'ALL' && <div className="cal-branch">{branchLabel(group.branch.name)}</div>}
            {group.rows.map(row => {
              const code = row.name.replace('Poltrona ', '')
              const number = numberOf(code)
              return <div key={row.chair.id} className="cal-row">
                <span className={`cal-gutter${withoutMassage(row.chair) ? ' no-massage' : ''}`}
                  title={`${row.name}${withoutMassage(row.chair) ? ' • sem massagem' : ''}`}>{code}
                  {withoutMassage(row.chair) && <small>s/ massagem</small>}</span>
                {row.segments.map(segment => {
                  const range = segment.period ?? `${dayLabel(shownDays[segment.from])}${segment.length > 1 ? ` a ${dayLabel(shownDays[segment.from + segment.length - 1])}` : ''}`
                  const owed = segment.order ? balanceCents(segment.order) : 0
                  const text = `${row.name}${withoutMassage(row.chair) ? ' (sem massagem)' : ''} • ${range}: ${segment.label}${segment.order ? ` • ${districtOf(segment.order)}` : ''}${owed > 0 ? ` • falta receber ${currency(owed)}` : ''}`
                  const style = { gridColumn: `${segment.from + 2} / span ${segment.length}` }
                  if (segment.free) return <span key={segment.from} className="cal-free" style={style} title={text} aria-label={text} role="img" />
                  const order = segment.order
                  // Número da poltrona, cliente, plano (dias) e bairro da entrega; falta receber e data a confirmar escritos.
                  const due = order ? balanceCents(order) : 0
                  const label = !order ? `${number} ${segment.label}`
                    : segment.pending ? `${number} ${firstName(order.customerName)} • 📅 data a confirmar - ${districtOf(order)}`
                    : `${number} ${firstName(order.customerName)}${due > 0 ? ` • 💲 falta receber ${currency(due)} •` : ' -'} ${rentalDays(order)} dias - ${districtOf(order)}`
                  // A cor escolhida no pedido vale para a barra; sem escolha, segue a situação (e se a poltrona tem massagem).
                  const color = !order ? undefined : segment.pending ? COLOR.pending : due > 0 ? COLOR.due
                    : order.calendarColor || (withoutMassage(row.chair) ? COLOR.noMassage : COLOR.rented)
                  const className = `cal-bar${segment.blocked ? ' blocked' : ''}${segment.pending ? ' pending' : due > 0 ? ' due' : ''}`
                  const orderId = segment.orderId
                  return orderId
                    ? <button type="button" key={segment.from} className={className} style={{ ...style, background: color }}
                      title={`${text} (clique para abrir o pedido)`} aria-label={text} onClick={() => onOpenOrder(orderId)}>{label}</button>
                    : <span key={segment.from} className={className} style={{ ...style, background: color }} title={text} aria-label={text} role="img">{label}</span>
                })}
              </div>
            })}
          </div>)}
          <div className="cal-row cal-free-count">
            <span className="cal-gutter">Livres</span>
            {freeOn.map((count, index) => <span key={shownDays[index]} className={index === todayIndex ? 'today' : undefined}>{count}</span>)}
          </div>
        </div>
        {/* Entregas (verde, como Entregas hoje) e retiradas (laranja) de cada dia, pelo horário combinado. */}
        <div className="cal-row cal-moves">
          <span className="cal-gutter">Entregas e retiradas</span>
          {moves.map((items, index) => {
            const deliveries = items.filter(item => item.kind === 'delivery').length
            const pickups = items.length - deliveries
            if (monthly) {
              // No mês só cabe a quantidade; os nomes aparecem ao passar o mouse, e o clique abre a semana.
              const names = items.map(item => `${item.kind === 'delivery' ? 'Entrega' : 'Retirada'} ${numberOf(item.order.chairCode)} ${firstName(item.order.customerName)}`)
              return items.length === 0 ? <span key={shownDays[index]} /> : <button type="button" key={shownDays[index]} className="cal-moves-count"
                title={`${dayLabel(shownDays[index])}\n${names.join('\n')}`} aria-label={`${dayLabel(shownDays[index])}: ${names.join(', ')}. Abrir a semana`}
                onClick={() => show('week', shownDays[index])}>
                {deliveries > 0 && <b className="delivery">{deliveries}</b>}{pickups > 0 && <b className="pickup">{pickups}</b>}</button>
            }
            return <div key={shownDays[index]} className="cal-moves-day">
              {/* Quantas entregas e retiradas no dia, antes da lista. */}
              {items.length > 0 && <span className="cal-moves-count">
                {deliveries > 0 && <b className="delivery" title={`${deliveries} entrega${deliveries > 1 ? 's' : ''}`}>{deliveries}</b>}
                {pickups > 0 && <b className="pickup" title={`${pickups} retirada${pickups > 1 ? 's' : ''}`}>{pickups}</b>}</span>}
              {items.map(item => {
                const owed = balanceCents(item.order)
                return <button type="button" key={`${item.kind}-${item.order.id}`} className={`cal-move ${item.kind}`}
                  title={`${item.kind === 'delivery' ? 'Entrega' : 'Retirada'} • ${chairName(item.order.chairCode, item.order.branchName)} • ${item.order.customerName} • ${districtOf(item.order)}${item.time ? ` • ${timeOf(item.time)}` : ''}${owed > 0 ? ` • falta receber ${currency(owed)}` : ''}`}
                  onClick={() => onOpenOrder(item.order.id)}>
                  {item.time && <small>{timeOf(item.time)}</small>}
                  {item.kind === 'delivery' ? 'Entrega' : 'Retirada'} {numberOf(item.order.chairCode)} {firstName(item.order.customerName)}
                  {owed > 0 && <em>💲 falta receber {currency(owed)}</em>}</button>
              })}
            </div>
          })}
        </div>
      </div>}
    {/* Legenda das cores. */}
    <ul className="cal-legend" aria-label="Legenda das cores">
      <li><i style={{ background: COLOR.rented }} />Alugada com massagem</li>
      <li><i style={{ background: COLOR.noMassage }} />Alugada sem massagem</li>
      <li><i style={{ background: COLOR.due }} />Falta pagar</li>
      <li><i style={{ background: COLOR.pending }} />Data a confirmar</li>
      <li><i className="blocked" />Bloqueio ou manutenção</li>
      <li><i style={{ background: "#12727d" }} />Entrega</li>
      <li><i style={{ background: "#f57c00" }} />Retirada</li>
      <li><i className="free" />Livre</li>
    </ul>
    <p className="occupancy-note">Clique na barra para abrir o pedido. Espaço em branco é poltrona livre (passe o mouse para ver até quando).
      "s/ massagem" embaixo do número mostra a poltrona sem massagem (marque no cadastro da poltrona). Data a confirmar é o pedido
      "Aguardando nova data" (cirurgia remarcada): use Remarcar no pedido. Pedidos sem pagamento confirmado não ocupam a poltrona.</p>
    {adding && <div className="modal-backdrop mo-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setAdding(false) }}>
      <section className="mo-dialog" role="dialog" aria-modal="true" aria-labelledby="occupancy-new-order-title">
        <header className="mo-dialog-head">
          <div><span className="eyebrow">CADASTRO MANUAL</span><h2 id="occupancy-new-order-title">Novo pedido</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar (o rascunho continua salvo)" title="Fechar (o rascunho continua salvo)"
            onClick={() => setAdding(false)}><X size={20} /></button>
        </header>
        <ManualOrderWizard credentials={credentials} branches={branches}
          onCreated={() => { setAdding(false); void load() }} />
      </section>
    </div>}
  </section>
}

/** Agenda das poltronas na Visão geral: busca as filiais e o dia de hoje (Fortaleza) e mostra a mesma semana da Agenda. */
export function ChairOccupancyOverview({ credentials, admin, onOpenOrder }: { credentials: string; admin: boolean; onOpenOrder: (id: string) => void }) {
  const [branches, setBranches] = useState<Branch[] | null>(null)
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' })
  useEffect(() => {
    let active = true
    api.branches(credentials).then(list => { if (active) setBranches(onlyOfficialBranches(list, item => item.name)) }).catch(() => { if (active) setBranches([]) })
    return () => { active = false }
  }, [credentials])
  if (!branches) return null
  return <ChairOccupancy credentials={credentials} branches={branches} agendaBranchId="ALL" admin={admin} today={today} onOpenOrder={onOpenOrder} />
}
