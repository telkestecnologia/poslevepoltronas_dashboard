import { agendaTime } from '../../utils/time'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Building2, CalendarCheck, ChevronLeft, ChevronRight, MapPin, RefreshCw, Truck, Undo2, CalendarDays } from 'lucide-react'
import { api, REAL_SOURCES, type Branch, type Courier, type Order, type OrderQuery, type OrderStatus } from '../../api'
import { calendarDay, fetchAllOrders, isRealOrder, usePolling } from '../../data/orders'
import { OrderFlags } from '../orders/OrderExtras'
import { branchLabel, onlyOfficialBranches, chairName } from '../../utils/branches'
import { getMessage } from '../../utils/errors'
import { ChairOccupancy } from './ChairOccupancy'
import '../orders/orders-v2.css'
import '../finance/financeReport.css'
import './agenda.css'
import { brazilPhoneDigits, displayPhone } from '../../utils/phone'
import { AllBranchesOption } from '../../components/BranchScopePicker'

type Kind = 'delivery' | 'pickup'
type View = 'week' | 'month'
/** date: dia combinado, o mesmo do calendário de barras; doneOn: dia em que a equipe registrou o serviço como feito. */
type AgendaItem = { key: string; kind: Kind; date: string; doneOn: string | null; time: string | null; done: boolean; order: Order }
type Props = { credentials: string; admin: boolean; onOpenOrder: (id: string) => void }

const operationalStatuses = new Set<OrderStatus>([
  'PAYMENT_CONFIRMED', 'DELIVERY_PENDING', 'IN_USE', 'PICKUP_PENDING', 'COMPLETED',
])
const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const dayFormatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' })
const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const shortFormatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' })

function todayInFortaleza() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' })
}

/** Dia (Fortaleza) do último registro do histórico com a ação; null se o pedido não tiver. */
function dayOfLast(order: Order, action: string) {
  const at = [...(order.history ?? [])].reverse().find(event => event.action === action)?.at
  return at ? new Date(at).toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' }) : null
}

/** O serviço aparece no dia combinado (remarcado, se mudou), igual ao calendário de barras; feito em outro dia, o cartão avisa. */
function agendaItem(order: Order, kind: Kind, today: string): AgendaItem[] {
  const delivery = kind === 'delivery'
  const date = calendarDay(order, kind, today)
  if (!date) return []
  const done = delivery ? ['IN_USE', 'PICKUP_PENDING', 'COMPLETED'].includes(order.status) : order.status === 'COMPLETED'
  const doneOn = done ? dayOfLast(order, delivery ? 'STATUS_IN_USE' : 'STATUS_COMPLETED') : null
  return [{
    key: `${order.id}:${kind}`, kind, date, doneOn,
    time: delivery ? order.deliveryTime : order.pickupTime, done, order,
  }]
}

function dateFromIso(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

function isoDate(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function changeMonth(iso: string, offset: number) {
  const current = dateFromIso(iso)
  const first = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + offset, 1))
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return isoDate(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(current.getUTCDate(), lastDay))
}

function changeWeek(iso: string, offset: number) {
  const next = dateFromIso(iso)
  next.setUTCDate(next.getUTCDate() + offset * 7)
  return next.toISOString().slice(0, 10)
}

function cityLabel(order: Order) {
  return `${order.municipalityName}/${order.municipalityUf}`
}

function itemStatus(item: AgendaItem, today: string) {
  if (item.done) return 'Concluída'
  if (item.date < today) return 'Data prevista passou'
  if (item.kind === 'delivery') return item.order.status === 'PAYMENT_CONFIRMED' ? 'A preparar' : 'Aguardando entrega'
  return item.order.status === 'PICKUP_PENDING' ? 'Aguardando retirada' : 'Prevista'
}

function monthBounds(iso: string) {
  const [year, month] = iso.split('-').map(Number)
  return { from: isoDate(year, month, 1), to: isoDate(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate()) }
}

function weekBounds(iso: string) {
  const start = dateFromIso(iso)
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7)
  const end = new Date(start)
  end.setUTCDate(end.getUTCDate() + 6)
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) }
}

export function AgendaPage({ credentials, admin, onOpenOrder }: Props) {
  const [selectedDate, setSelectedDate] = useState(todayInFortaleza)
  const [view, setView] = useState<View>('month')
  const [city, setCity] = useState('ALL')
  const [branch, setBranch] = useState('ALL')
  // Sem filtro de entregador na tela: a agenda mostra todos.
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [kindFilter, setKindFilter] = useState<Kind | null>(null)
  const courier = 'ALL' as string
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [allBranches, setBranches] = useState<Branch[]>([])
  const [couriers, setCouriers] = useState<Courier[]>([])
  const [result, setResult] = useState<{ key: string; orders: Order[] } | null>(null)
  const request = useRef(0)
  const today = todayInFortaleza()

  useEffect(() => {
    let active = true
    api.branches(credentials).then(list => { if (active) setBranches(list) }).catch(cause => { if (active) setError(getMessage(cause)) })
    api.couriers(credentials).then(list => { if (active) setCouriers(list) }).catch(() => {})
    return () => { active = false }
  }, [credentials])
  const branches = onlyOfficialBranches(allBranches, item => item.name)

  // Só a semana ou o mês da tela vem do servidor (mais o dia de hoje, para o resumo do topo).
  const range = view === 'week' ? weekBounds(selectedDate) : monthBounds(selectedDate)
  const todayOutside = today < range.from || today > range.to
  const key = JSON.stringify({
    source: REAL_SOURCES, statuses: [...operationalStatuses],
    branchId: branch === 'ALL' ? undefined : branch,
    municipalityCode: city === 'ALL' ? undefined : city,
    courierId: courier === 'ALL' ? undefined : courier === 'UNASSIGNED' ? 'NONE' : courier,
    ...range, todayOutside,
  })

  const load = useCallback(async () => {
    const id = ++request.current
    try {
      const { todayOutside: withToday, ...query } = JSON.parse(key) as OrderQuery & { todayOutside: boolean }
      const [visible, todays] = await Promise.all([
        fetchAllOrders(credentials, query),
        withToday ? fetchAllOrders(credentials, { ...query, from: today, to: today }) : Promise.resolve([]),
      ])
      if (id !== request.current) return
      const byId = new Map(visible.map(order => [order.id, order]))
      for (const order of todays) byId.set(order.id, order)
      setResult({ key, orders: [...byId.values()] })
      setError('')
    } catch (cause) {
      if (id === request.current) setError(getMessage(cause))
    }
  }, [credentials, key, today])

  // Confirmações do entregador chegam pela API: a agenda aberta se atualiza sozinha.
  usePolling(load, 30_000)

  const orders = useMemo(() => result?.orders ?? [], [result])
  const loading = result?.key !== key
  const realOrders = useMemo(() => orders.filter(order => isRealOrder(order)
    && operationalStatuses.has(order.status)), [orders])
  const sortedBranches = branches
  const selectedBranch = branches.find(item => item.id === branch)
  const cities = useMemo(() => [...(selectedBranch?.municipalities ?? [])]
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [selectedBranch])
  const courierNames = useMemo(() => new Map(couriers.map(item => [item.id, item.name])), [couriers])

  const items = useMemo(() => realOrders
    .filter(order => (city === 'ALL' || order.municipalityCode === city)
      && (branch === 'ALL' || order.branchId === branch)
      && (courier === 'ALL' || (courier === 'UNASSIGNED' ? !order.courierId : order.courierId === courier)))
    .flatMap((order): AgendaItem[] => [...agendaItem(order, 'delivery', today), ...agendaItem(order, 'pickup', today)]),
  [realOrders, city, branch, courier, today])

  const [year, month] = selectedDate.split('-').map(Number)
  const monthStart = new Date(Date.UTC(year, month - 1, 1))
  const firstWeekday = (monthStart.getUTCDay() + 6) % 7
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const selectedDay = dateFromIso(selectedDate)
  const weekStart = new Date(selectedDay)
  weekStart.setUTCDate(weekStart.getUTCDate() - (weekStart.getUTCDay() + 6) % 7)
  const weekEnd = new Date(weekStart)
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 6)
  const cells = view === 'week'
    ? Array.from({ length: 7 }, (_, index) => {
      const date = new Date(weekStart)
      date.setUTCDate(date.getUTCDate() + index)
      return date.toISOString().slice(0, 10)
    })
    : Array.from({ length: Math.ceil((firstWeekday + daysInMonth) / 7) * 7 }, (_, index) => {
      const day = index - firstWeekday + 1
      return day > 0 && day <= daysInMonth ? isoDate(year, month, day) : null
    })
  const counts = new Map<string, { deliveries: number; pickups: number }>()
  for (const item of items) {
    const count = counts.get(item.date) ?? { deliveries: 0, pickups: 0 }
    if (item.kind === 'delivery') count.deliveries += 1
    else count.pickups += 1
    counts.set(item.date, count)
  }

  // Com Entregas ou Retiradas escolhido, a lista do dia mostra só aquele tipo. As outras datas ficam no calendário.
  const selectedItems = items.filter(item => item.date === selectedDate && (kindFilter === null || item.kind === kindFilter))
    .sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99')
      || cityLabel(a.order).localeCompare(cityLabel(b.order), 'pt-BR')
      || a.order.customerName.localeCompare(b.order.customerName, 'pt-BR'))
  const grouped = [...new Map(selectedItems.map(item => [item.order.municipalityCode, cityLabel(item.order)]))]
      .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
      .map(([code, label]) => ({ code, label, items: selectedItems.filter(item => item.order.municipalityCode === code) }))
  const deliveryCount = selectedItems.filter(item => item.kind === 'delivery').length
  const pickupCount = selectedItems.length - deliveryCount

  async function refresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const todayCount = counts.get(today)
  // Calendário: no computador fica sempre à vista ao lado do dia; no celular abre pelo ícone.
  const calendarPanel = <>
      <section className="agenda-calendar panel" aria-label="Calendário de serviços">
        <div className="agenda-calendar-heading">
          <div><span className="eyebrow">SERVIÇOS PREVISTOS</span>
            <h2>{view === 'week'
              ? `Semana de ${shortFormatter.format(weekStart)} a ${shortFormatter.format(weekEnd)}`
              : monthFormatter.format(monthStart)}</h2></div>
          <div className="agenda-calendar-nav">
            <button type="button" onClick={() => setSelectedDate(today)}>Hoje</button>
            <button type="button" aria-label={view === 'week' ? 'Semana anterior' : 'Mês anterior'}
              onClick={() => setSelectedDate(date => view === 'week' ? changeWeek(date, -1) : changeMonth(date, -1))}><ChevronLeft size={18} /></button>
            <button type="button" aria-label={view === 'week' ? 'Próxima semana' : 'Próximo mês'}
              onClick={() => setSelectedDate(date => view === 'week' ? changeWeek(date, 1) : changeMonth(date, 1))}><ChevronRight size={18} /></button>
          </div>
        </div>
        <div className="agenda-view-switch" role="group" aria-label="Visualização da agenda">
          <button type="button" aria-pressed={view === 'week'} className={view === 'week' ? 'selected' : ''}
            onClick={() => setView('week')}>Semana</button>
          <button type="button" aria-pressed={view === 'month'} className={view === 'month' ? 'selected' : ''}
            onClick={() => setView('month')}>Mês</button>
        </div>
        <div className="agenda-weekdays">{weekdays.map(day => <span key={day}>{day}</span>)}</div>
        <div className="agenda-calendar-grid">
          {cells.map((date, index) => {
            if (!date) return <span className="agenda-calendar-blank" key={`blank-${index}`} />
            const count = counts.get(date)
            return <button key={date} type="button" className={`agenda-calendar-day${date === selectedDate ? ' selected' : ''}${date === today ? ' today' : ''}`}
              aria-label={`${dayFormatter.format(dateFromIso(date))}: ${count?.deliveries ?? 0} entregas e ${count?.pickups ?? 0} retiradas`}
              aria-pressed={date === selectedDate} aria-current={date === today ? 'date' : undefined}
              onClick={() => { setSelectedDate(date); setCalendarOpen(false) }}>
              <span className="agenda-calendar-number">{view === 'week' ? `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(2, 4)}` : Number(date.slice(-2))}</span>
              <span className="agenda-calendar-counts" aria-hidden="true">
                {!!count?.deliveries && <span className="agenda-count delivery">{count.deliveries}</span>}
                {!!count?.pickups && <span className="agenda-count pickup">{count.pickups}</span>}
              </span>
            </button>
          })}
        </div>
        <div className="agenda-legend"><span><i className="delivery" /> Entregas</span><span><i className="pickup" /> Retiradas</span><small>o número é a quantidade do dia</small></div>
      </section>
  </>
  const todayLoading = !result

  return <>
    <div className="page-heading with-action">
      <div><span className="eyebrow">OPERAÇÃO • AGENDA</span><h1>Agenda de entregas e retiradas</h1>
</div>
      <div className="order-heading-actions">
        <button className="button secondary" disabled={refreshing} onClick={() => void refresh()}>
          <RefreshCw size={16} /> {refreshing ? 'Atualizando...' : 'Atualizar agenda'}</button>
      </div>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {/* Filial e cidade no topo, discretas como em Pedidos (sem filtro de entregador). */}
    <div className="order-pills agenda-pills" role="group" aria-label="Filtros da agenda">
      <label className="order-pill"><span className="order-pill-icon"><Building2 size={15} /></span>
        <select aria-label="Filial" value={branch} onChange={event => { setBranch(event.target.value); setCity('ALL') }}>
          <AllBranchesOption value="ALL" />
          {sortedBranches.map(item => <option key={item.id} value={item.id}>{branchLabel(item.name)}</option>)}
        </select></label>
      <label className="order-pill"><span className="order-pill-icon"><MapPin size={15} /></span>
        <select aria-label="Cidade" value={city} disabled={!selectedBranch} onChange={event => setCity(event.target.value)}>
          <option value="ALL">{selectedBranch ? 'Todas as cidades' : 'Escolha a filial'}</option>
          {cities.map(item => <option key={item.code} value={item.code}>{item.name}/{item.uf}</option>)}
        </select></label>
    </div>
    {/* Só o dia de hoje nos dois cartões (muda sozinho a cada dia): entregas e retiradas de hoje. */}
    {/* Clicar mostra só as entregas (ou retiradas) de hoje; clicar de novo mostra tudo do dia. As outras datas ficam no calendário. */}
    <div className="agenda-today-tiles" aria-live="polite">
      {(['delivery', 'pickup'] as const).map(kind => <button type="button" key={kind} aria-pressed={kindFilter === kind}
        className={`${kind}${kindFilter === kind ? ' selected' : ''}`} onClick={() => { setSelectedDate(today); setKindFilter(kindFilter === kind ? null : kind) }}>
        <span className="agenda-today-icon">{kind === 'delivery' ? <Truck size={18} /> : <Undo2 size={18} />}</span>
        <strong>{todayLoading ? '—' : (kind === 'delivery' ? todayCount?.deliveries : todayCount?.pickups) ?? 0}</strong>
        <small>{kind === 'delivery' ? 'Entregas hoje' : 'Retiradas hoje'}</small>
        <em>{kindFilter === kind ? 'Clique para ver tudo do dia' : kind === 'delivery' ? 'Clique para ver as entregas de hoje' : 'Clique para ver as retiradas de hoje'}</em>
      </button>)}
    </div>


    <div className="agenda-layout agenda-with-calendar">

      <section className={`agenda-day-panel panel${loading ? ' is-loading' : ''}`} aria-label="Serviços do dia selecionado" aria-busy={loading}>
        <div className="agenda-day-heading">
          <span className="eyebrow">DIA SELECIONADO</span>
          {/* Dia escolhido com o ícone do calendário ao lado (igual ao Financeiro); o calendário abre num modal. */}
          <div className="agenda-day-title"><h2>{kindFilter ? `${kindFilter === 'delivery' ? 'Entregas' : 'Retiradas'} • ` : ''}{dayFormatter.format(dateFromIso(selectedDate))}</h2>
            <button type="button" className="finance-date-icon" aria-label="Abrir calendário" title="Abrir calendário"
              onClick={() => setCalendarOpen(true)}><CalendarDays size={19} /></button></div>
          {/* No celular, a agenda em destaque: botão grande para abrir o calendário (no computador ele já fica ao lado). */}
          <button type="button" className="agenda-open-button" onClick={() => setCalendarOpen(true)}>
            <span className="agenda-open-icon"><CalendarDays size={20} /></span>
            <span><strong>Abrir agenda</strong><small>Toque para ver o calendário e escolher outro dia</small></span>
            <ChevronRight size={16} />
          </button>
          <p>{selectedItems.length} {selectedItems.length === 1 ? 'serviço previsto' : 'serviços previstos'}
            {grouped.length > 0 ? ` em ${grouped.length} ${grouped.length === 1 ? 'cidade' : 'cidades'}` : ''}</p>
        </div>
        <div className="agenda-day-summary">
          <span><strong>{deliveryCount}</strong> {deliveryCount === 1 ? 'entrega' : 'entregas'}</span>
          <span><strong>{pickupCount}</strong> {pickupCount === 1 ? 'retirada' : 'retiradas'}</span>
        </div>
        {grouped.length === 0 ? <div className="agenda-empty"><CalendarCheck size={30} /><strong>Dia livre</strong><span>Nenhuma entrega ou retirada neste dia.</span></div>
          : grouped.map(group => <div className="agenda-city-group" key={group.code}>
            <div className="agenda-city-heading"><h3>{group.label}</h3><span>{group.items.length} {group.items.length === 1 ? 'serviço' : 'serviços'}</span></div>
            {group.items.map(item => <article className={`agenda-item ${item.kind}`} key={item.key} role="button" tabIndex={0}
              aria-label={`${item.kind === 'delivery' ? 'Entrega' : 'Retirada'} de ${item.order.customerName}: abrir pedido`}
              onClick={() => onOpenOrder(item.order.id)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenOrder(item.order.id) } }}>
              <div className="agenda-item-time"><strong className={/^\d/.test(agendaTime(item.time)) ? undefined : 'is-word'}>{agendaTime(item.time)}</strong>
                <span className={`agenda-kind-icon ${item.kind}`}>{item.kind === 'delivery' ? <Truck size={16} /> : <Undo2 size={16} />}</span></div>
              <div className="agenda-item-body">
              <div className="agenda-item-top">
                <span className={`agenda-kind ${item.kind}`}>{item.kind === 'delivery' ? 'Entrega' : 'Retirada'}</span>
                <span className={`agenda-item-status${!item.done && item.date < today ? ' past' : ''}`}>
                  {itemStatus(item, today)}</span>
              </div>
              <h4>{item.order.customerName}</h4>
              <OrderFlags order={item.order} />
              {/* No computador: iniciais, nome e telefone na mesma linha. */}
              <div className="agenda-item-person">
                <span className="agenda-item-initials" aria-hidden="true">{item.order.customerName.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</span>
                <strong>{item.order.customerName}</strong>
                <a className="agenda-item-phone" href={`tel:${brazilPhoneDigits(item.order.customerPhone)}`} onClick={event => event.stopPropagation()}>{displayPhone(item.order.customerPhone)}</a>
              </div>
              <p>{chairName(item.order.chairCode, item.order.branchName)} • {branchLabel(item.order.branchName)}</p>
              <p>{item.order.address}, {group.label}</p>
              <div className="agenda-item-footer">
                <span>{item.order.courierId ? courierNames.get(item.order.courierId) ?? '' : ''}</span>
                <a href={`tel:${brazilPhoneDigits(item.order.customerPhone)}`} onClick={event => event.stopPropagation()}>{displayPhone(item.order.customerPhone)}</a>
                <span className="agenda-open">Abrir pedido <ArrowRight size={13} /></span>
              </div>
              {item.doneOn && item.doneOn !== item.date
                ? <small className="agenda-stock-note">{item.doneOn < item.date ? 'Feita antes' : 'Feita depois'}: registrada em {shortFormatter.format(dateFromIso(item.doneOn))}</small>
                : null}
              {(item.order.stockStart && item.order.stockStart !== item.order.start)
                || (item.order.stockEnd && item.order.stockEnd !== item.order.end)
                ? <small className="agenda-stock-note">Estoque bloqueado de {shortFormatter.format(dateFromIso(item.order.stockStart ?? item.order.start))} a {shortFormatter.format(dateFromIso(item.order.stockEnd ?? item.order.end))}</small>
                : null}
              </div>
            </article>)}
          </div>)}
      </section>
      <aside className="agenda-calendar-inline" aria-label="Calendário da agenda">{calendarPanel}</aside>
    </div>
    {calendarOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setCalendarOpen(false) }}>
      <div className="agenda-calendar-modal" role="dialog" aria-modal="true" aria-label="Calendário">
      {calendarPanel}
        <button type="button" className="button secondary" onClick={() => setCalendarOpen(false)}>Fechar</button>
      </div>
    </div>}
    {/* Poltronas livres (verde) e ocupadas (vermelho) em cada dia do mês, com o mês escolhido no próprio gráfico. */}
    <ChairOccupancy credentials={credentials} branches={branches} agendaBranchId={branch} admin={admin} today={today} onOpenOrder={onOpenOrder} />
    <p className="agenda-note">As datas e os horários vêm dos pedidos. Dias extras de estoque bloqueado não alteram esta agenda. Pedidos sem pagamento confirmado não aparecem.</p>
  </>
}
