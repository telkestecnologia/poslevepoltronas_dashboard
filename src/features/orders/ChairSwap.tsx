import { useState } from 'react'
import { AlertTriangle, Armchair } from 'lucide-react'
import { api, type ChairOptions, type ChairPlan, type ChairTurnover, type ChairView, type Order } from '../../api'
import { chairName } from '../../utils/branches'
import { getMessage } from '../../utils/errors'
import './chair-swap.css'

const firstName = (name: string) => name.trim().split(/\s+/)[0]
/** AAAA-MM-DD → DD/MM. */
const shortIso = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const massage = (chair: ChairView) => chair.withoutMassage ? 'sem massagem' : 'com massagem'
const sameDay = (item: ChairTurnover) => `${item.customerName} ${item.returning ? 'devolve' : 'recebe'} em ${shortIso(item.date)}, no mesmo dia`
const stateLabel = { FREE: 'Livre', OCCUPIED: 'Ocupada', BLOCKED: 'Indisponível' }

/**
 * A equipe escolhe qualquer poltrona da filial para o pedido. Livre: troca direto. Ocupada: mostra quem está nela e para
 * onde cada pedido vai (a sugestão já vem marcada), e tudo muda junto ao salvar. Mesmo dia: a poltrona volta no dia da
 * entrega (ou sai no dia da retirada); pode escolher, com o aviso para combinar os horários. Indisponível: mostra o motivo.
 */
export function ChairSwap({ credentials, order, busy, perform }: {
  credentials: string; order: Order; busy: boolean
  perform: (operation: () => Promise<Order>, message: string, after?: () => void) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState<ChairOptions | null>(null)
  const [chosen, setChosen] = useState<ChairPlan | null>(null)
  // Para onde vai cada pedido que sai da poltrona escolhida (pedido → poltrona).
  const [destinations, setDestinations] = useState<Record<string, string>>({})
  const [confirmed, setConfirmed] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const name = (chair: ChairView) => chairName(chair.code, order.branchName)

  async function start() {
    setOpen(true); setOptions(null); setChosen(null); setConfirmed(false); setError('')
    try {
      setOptions(await api.orderChairOptions(credentials, order.id))
    } catch (cause) { setError(getMessage(cause)) }
  }

  function choose(plan: ChairPlan) {
    setChosen(plan)
    setConfirmed(false)
    setDestinations(Object.fromEntries(plan.occupants.map(item => [item.orderId, item.destinations[0]?.id ?? ''])))
  }

  if (!open) return <button type="button" className="button secondary od-chair-swap" disabled={busy} onClick={() => void start()}>
    <Armchair size={15} /> Trocar poltrona</button>

  // Cada pedido que muda, com a poltrona de antes e a de depois.
  const changes = !options || !chosen ? [] : [
    { name: order.customerName, from: options.current, to: chosen.chair, turnovers: chosen.turnovers },
    ...chosen.occupants.flatMap(item => {
      const to = item.destinations.find(chair => chair.id === destinations[item.orderId])
      return to ? [{ name: item.customerName, from: chosen.chair, to, turnovers: to.turnovers }] : []
    }),
  ]
  const massageChanges = changes.filter(item => item.from.withoutMassage !== item.to.withoutMassage)
  const withClient = !options || !chosen ? [] : [
    ...(options.withClient ? [order.customerName] : []),
    ...chosen.occupants.filter(item => item.withClient).map(item => item.customerName),
  ]

  function save() {
    if (!chosen) return
    const moves = chosen.occupants.map(item => ({ orderId: item.orderId, chairId: destinations[item.orderId] }))
    void perform(() => api.arrangeOrderChair(credentials, order.id, {
      chairId: chosen.chair.id, moves, confirmWithClient: confirmed, note: note.trim() || undefined,
    }), `Poltronas trocadas: ${changes.map(item => `${firstName(item.name)} com a ${name(item.to)}`).join(', ')}.`,
    () => { setOpen(false); setNote('') })
  }

  return <div className="od-pay-form od-chair-swap-form">
    <p className="cs-title">Escolha a poltrona de {firstName(order.customerName)}</p>
    {!options && !error && <p className="cs-muted">Procurando poltronas...</p>}
    {options && options.chairs.length === 0 && <p className="cs-muted">Não há outra poltrona ativa nesta filial.</p>}
    {options && options.chairs.length > 0 && <div className="cs-list" role="radiogroup" aria-label="Nova poltrona">
      {options.chairs.map(plan => <button key={plan.chair.id} type="button" role="radio" aria-checked={chosen?.chair.id === plan.chair.id}
        className={`cs-chair ${plan.state.toLowerCase()}${chosen?.chair.id === plan.chair.id ? ' on' : ''}`}
        disabled={busy || plan.state === 'BLOCKED'} onClick={() => choose(plan)}>
        <span className="cs-chair-head"><strong>{name(plan.chair)}</strong><em>{plan.state === 'FREE' && plan.turnovers.length > 0 ? 'Mesmo dia' : stateLabel[plan.state]}</em></span>
        <small>{plan.chair.model ? `${plan.chair.model} • ` : ''}{massage(plan.chair)}</small>
        {/* Indisponível: o motivo já diz com quem está e até quando. */}
        {plan.state !== 'BLOCKED' && plan.turnovers.map(item => <small key={item.orderId}>{sameDay(item)}</small>)}
        {plan.state !== 'BLOCKED' && plan.occupants.map(item => <small key={item.orderId}>{item.customerName}, {shortIso(item.start)} a {shortIso(item.end)}
          {item.withClient ? ' • já está com a cliente' : ''}</small>)}
        {plan.reason && <small className="cs-reason">{plan.reason}</small>}
      </button>)}
    </div>}

    {chosen && chosen.occupants.length > 0 && <div className="cs-moves">
      <p className="cs-title">Quem está na {name(chosen.chair)} precisa ir para outra</p>
      {chosen.occupants.map(item => <label key={item.orderId}>{item.customerName} ({shortIso(item.start)} a {shortIso(item.end)}) vai para
        <select value={destinations[item.orderId] ?? ''} disabled={busy}
          onChange={event => { const value = event.target.value; setDestinations(current => ({ ...current, [item.orderId]: value })) }}>
          {item.destinations.map(chair => <option key={chair.id} value={chair.id}>
            {name(chair)} • {massage(chair)}{chair.turnovers.length > 0 ? ' • mesmo dia' : ''}</option>)}
        </select></label>)}
    </div>}

    {changes.flatMap(item => item.turnovers.map(turnover => <p key={`${item.name}-${turnover.orderId}`} className="cs-alert"><AlertTriangle size={15} />
      <span>Na {name(item.to)}, <strong>{turnover.customerName}</strong> {turnover.returning ? 'devolve' : 'recebe'} em {shortIso(turnover.date)}, o
        mesmo dia {turnover.returning ? 'da entrega' : 'da retirada'} de <strong>{item.name}</strong>. Combinem os horários.</span></p>))}
    {massageChanges.map(item => <p key={item.name} className="cs-alert"><AlertTriangle size={15} />
      <span><strong>{item.name}</strong> sai de uma poltrona {massage(item.from)} para uma {massage(item.to)}.</span></p>)}
    {withClient.length > 0 && <label className="cs-alert cs-confirm">
      <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
      <span>A poltrona de <strong>{withClient.join(' e ')}</strong> já está na casa da cliente. Marque para confirmar que é uma
        correção do cadastro: a poltrona que está lá não muda.</span></label>}

    {chosen && <label>Motivo <span className="optional">(opcional)</span><input maxLength={200} value={note}
      onChange={event => setNote(event.target.value)} placeholder="Ex.: cliente só quer a bege" /></label>}
    {error && <p className="mo-warn" role="alert">{error}</p>}
    <div className="od-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button>
      <button type="button" className="button primary" disabled={busy || !chosen || (withClient.length > 0 && !confirmed)} onClick={save}>
        {busy ? 'Salvando...' : changes.length > 1 ? 'Confirmar trocas' : 'Trocar'}</button>
    </div>
  </div>
}
