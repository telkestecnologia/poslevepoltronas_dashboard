import { useEffect, useState } from 'react'
import { Armchair, FileSignature, Plus, StickyNote, Trash2, Wallet } from 'lucide-react'
import { api, uploadOrderContractFile, type Chair, type ChairSwapOption, type ContractFile, type Order, type PaymentMethod } from '../../api'
import { getMessage } from '../../utils/errors'
import { balanceCents, currency, dateLabel, manualTagText, paidCents, paymentAlert, paymentMethodLabels } from '../../data/orders'
import { toCents, todayIso } from '../../utils/money'
import './manual-order.css'

type Perform = (operation: () => Promise<Order>, message: string, after?: () => void) => Promise<void>

/** Observação interna do pedido: só a equipe vê (nem o cliente nem a Isa). Vale para qualquer pedido. */
export function OrderNoteCard({ credentials, order, busy, perform }: {
  credentials: string; order: Order; busy: boolean; perform: Perform
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const current = order.internalNote ?? ''

  function save() {
    void perform(() => api.updateOrderNote(credentials, order.id, text), text.trim() ? 'Observação salva.' : 'Observação apagada.',
      () => setEditing(false))
  }

  return <section className="panel od-card od-note" aria-labelledby="od-note-title">
    <div className="od-card-head">
      <h2 id="od-note-title"><StickyNote size={18} /> Observação interna</h2>
      {!editing && <button type="button" className="button secondary" onClick={() => { setText(current); setEditing(true) }}>
        {current ? 'Editar' : 'Adicionar'}</button>}
    </div>
    {editing ? <>
      <p className="od-note-help">Só a equipe vê. O cliente e a Isa não têm acesso a este texto.</p>
      <textarea aria-label="Observação interna" maxLength={1000} value={text} autoFocus onChange={event => setText(event.target.value)}
        placeholder="Ex.: só quer poltrona bege; falta pagar R$ 500 na entrega; precisa de nota fiscal" />
      <div className="od-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
        <button type="button" className="button primary" disabled={busy || text.trim() === current.trim()} onClick={save}>Salvar</button>
      </div>
    </> : current ? <p className="od-note-text">{current}</p>
      : <p className="order-muted">Nenhuma observação. Use para pedidos especiais (cor, massagem, nota fiscal, data a confirmar).</p>}
  </section>
}

/**
 * Pagamentos do pedido: total, pago e o que falta, com os pagamentos lançados pela equipe (sinal, parcelas, saldo na
 * entrega, valor extra). Vale para o pedido cadastrado à mão e para o do site já pago pelo banco. "Adicionar valor
 * extra" (ex.: prorrogação) soma ao aluguel e o pedido passa a mostrar o que falta, mesmo se já estava quitado; quando a
 * cliente paga por fora (Pix direto, dinheiro...), "Registrar pagamento" lança o valor no Financeiro.
 */
export function PaymentsCard({ credentials, order, busy, perform }: {
  credentials: string; order: Order; busy: boolean; perform: Perform
}) {
  const [mode, setMode] = useState<'none' | 'pay' | 'extra' | 'fix'>('none')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('PIX')
  const [paidOn, setPaidOn] = useState(todayIso())
  const [note, setNote] = useState('')
  // Corrigir valores: aluguel e frete digitados errado no cadastro.
  const [rental, setRental] = useState('')
  const [freight, setFreight] = useState('')
  const [reason, setReason] = useState('')
  // Valor extra: soma ao aluguel (ex.: dias a mais da prorrogação).
  const [extra, setExtra] = useState('')
  const [extraReason, setExtraReason] = useState('')
  const paid = paidCents(order)
  const due = balanceCents(order)
  const payments = order.manualPayments ?? []
  const cancelled = order.status === 'CANCELLED'
  const site = order.source !== 'MANUAL'
  // Pedido do site: o que o banco recebeu é o pago menos o que a equipe lançou.
  const bankCents = site ? Math.max(0, paid - payments.reduce((sum, item) => sum + item.amountCents, 0)) : 0

  function close() { setMode('none'); setAmount(''); setNote(''); setExtra(''); setExtraReason('') }

  function register() {
    const cents = toCents(amount)
    void perform(() => api.addOrderPayment(credentials, order.id, { amountCents: cents, method, paidOn, note: note.trim() || undefined }),
      cents >= due ? 'Pagamento lançado. Pedido quitado.' : `Pagamento lançado. Falta ${currency(due - cents)}.`, close)
  }

  const newTotal = toCents(rental) + toCents(freight)
  const fixProblem = newTotal <= 0 ? 'Informe o valor do aluguel ou do frete.'
    : newTotal < paid ? `O total novo fica abaixo do que já foi pago (${currency(paid)}). Desfaça um pagamento antes.` : ''

  function startFix() {
    setRental(centsInput(order.rentalCents)); setFreight(centsInput(order.freightCents)); setReason(''); setMode('fix')
  }

  function saveFix() {
    if (!window.confirm(`Corrigir o total de ${currency(order.totalCents)} para ${currency(newTotal)}? Fica registrado no histórico.`)) return
    void perform(() => api.updateManualValues(credentials, order.id, { rentalCents: toCents(rental), freightCents: toCents(freight),
      reason: reason.trim() || undefined }),
    newTotal > paid ? `Valores corrigidos. Falta ${currency(newTotal - paid)}.` : 'Valores corrigidos. Pedido quitado.', close)
  }

  const extraCents = toCents(extra)
  const extraTotal = order.totalCents + extraCents

  function saveExtra() {
    const what = extraReason.trim() || 'valor extra'
    if (!window.confirm(`Adicionar ${currency(extraCents)} (${what}) ao pedido? O total vai de ${currency(order.totalCents)} para `
      + `${currency(extraTotal)} e fica registrado no histórico.`)) return
    void perform(() => api.updateManualValues(credentials, order.id, { rentalCents: order.rentalCents + extraCents,
      freightCents: order.freightCents, reason: `Valor extra: ${what}` }),
    `Valor extra adicionado. Falta ${currency(extraTotal - paid)}.`, close)
  }

  function remove(id: string, value: number) {
    if (!window.confirm(`Desfazer o pagamento de ${currency(value)}? Ele também sai do financeiro.`)) return
    void perform(() => api.removeOrderPayment(credentials, order.id, id), 'Pagamento desfeito.')
  }

  return <section className="panel od-card od-pay" aria-labelledby="od-pay-title">
    <div className="od-card-head">
      <h2 id="od-pay-title" className="od-side-title"><Wallet size={16} /> Pagamentos</h2>
      {mode === 'none' && due > 0 && !cancelled && <button type="button" className="button secondary" onClick={() => { setAmount((due / 100).toFixed(2).replace('.', ',')); setMode('pay') }}>
        Registrar pagamento</button>}
    </div>
    <div className="od-pay-summary">
      <div><small>Total</small><strong>{currency(order.totalCents)}</strong></div>
      <div className="paid"><small>Pago</small><strong>{currency(paid)}</strong></div>
      <div className={due > 0 ? 'due' : cancelled ? '' : 'paid'}><small>{due > 0 ? 'Falta' : 'Situação'}</small>
        <strong>{due > 0 ? currency(due) : cancelled ? 'Cancelado' : 'Quitado'}</strong></div>
    </div>
    <p className="od-pay-split">Aluguel {currency(order.rentalCents)} + frete {currency(order.freightCents)}
      {!cancelled && mode === 'none' && <button type="button" className="od-pay-fix" disabled={busy} onClick={startFix}>Corrigir valores</button>}</p>
    {!cancelled && mode === 'none' && <button type="button" className="button secondary od-pay-extra" disabled={busy}
      onClick={() => { setExtra(''); setExtraReason(''); setMode('extra') }}><Plus size={15} /> Adicionar valor extra</button>}
    {mode === 'extra' && <form className="od-pay-form" onSubmit={event => { event.preventDefault(); if (extraCents > 0) saveExtra() }}>
      <p className="od-note-help">Ex.: dias a mais da prorrogação. Soma ao aluguel e o pedido passa a mostrar o que falta.
        Quando a cliente pagar, use “Registrar pagamento”.</p>
      <div className="od-pay-row">
        <label>Valor extra (R$)<input inputMode="decimal" value={extra} autoFocus required onChange={event => setExtra(event.target.value)} placeholder="0,00" /></label>
        <label>Motivo<input maxLength={150} value={extraReason} onChange={event => setExtraReason(event.target.value)}
          placeholder="Ex.: prorrogação de 3 dias" /></label>
      </div>
      {extraCents > 0 && <p className="od-pay-preview">Total novo {currency(extraTotal)} • falta {currency(extraTotal - paid)}</p>}
      <div className="od-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>Cancelar</button>
        <button className="button primary" disabled={busy || extraCents <= 0}>Adicionar</button>
      </div>
    </form>}
    {mode === 'fix' && <form className="od-pay-form" onSubmit={event => { event.preventDefault(); if (!fixProblem) saveFix() }}>
      <p className="od-note-help">Para valor digitado errado. Os pagamentos lançados continuam; o que falta é recalculado.</p>
      <div className="od-pay-row">
        <label>Aluguel (R$)<input inputMode="decimal" value={rental} autoFocus onChange={event => setRental(event.target.value)} placeholder="0,00" /></label>
        <label>Frete (R$)<input inputMode="decimal" value={freight} onChange={event => setFreight(event.target.value)} placeholder="0,00" /></label>
      </div>
      <label className="od-pay-reason">Motivo <span className="optional">(opcional)</span><input maxLength={200} value={reason}
        onChange={event => setReason(event.target.value)} placeholder="Ex.: aluguel digitado no campo do frete" /></label>
      <p className={`od-pay-preview${fixProblem ? ' bad' : ''}`}>{fixProblem
        || `Total novo ${currency(newTotal)} • ${newTotal > paid ? `falta ${currency(newTotal - paid)}` : 'quitado'}`}</p>
      <div className="od-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>Cancelar</button>
        <button className="button primary" disabled={busy || Boolean(fixProblem)
          || (toCents(rental) === order.rentalCents && toCents(freight) === order.freightCents)}>Salvar valores</button>
      </div>
    </form>}
    {(bankCents > 0 || payments.length > 0) && <ul className="od-pay-list">
      {bankCents > 0 && <li><div><strong>{currency(bankCents)} • pago pelo site</strong>
        <small>Confirmado pelo banco{order.paidAt ? ` em ${dateLabel(order.paidAt.slice(0, 10))}` : ''}</small></div></li>}
      {payments.map(payment => <li key={payment.id}>
        <div><strong>{currency(payment.amountCents)} • {paymentMethodLabels[payment.method] ?? payment.method}</strong>
          <small>Pago em {dateLabel(payment.paidOn)}{payment.note ? ` • ${payment.note}` : ''}</small></div>
        <button type="button" className="icon-button admin-only" aria-label={`Desfazer pagamento de ${currency(payment.amountCents)}`}
          title="Desfazer pagamento" disabled={busy} onClick={() => remove(payment.id, payment.amountCents)}><Trash2 size={15} /></button>
      </li>)}
    </ul>}
    {payments.length === 0 && bankCents === 0 && mode !== 'pay' && <p className="order-muted">Nenhum pagamento lançado.</p>}
    {mode === 'pay' && <form className="od-pay-form" onSubmit={event => { event.preventDefault(); register() }}>
      <div className="od-pay-row">
        <label>Valor (R$)<input inputMode="decimal" required value={amount} autoFocus onChange={event => setAmount(event.target.value)} /></label>
        <label>Forma<select value={method} onChange={event => setMethod(event.target.value as PaymentMethod)}>
          {Object.entries(paymentMethodLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <div className="od-pay-row">
        <label>Pago em<input type="date" required value={paidOn} max={todayIso()} onChange={event => setPaidOn(event.target.value)} /></label>
        <label>Observação <span className="optional">(opcional)</span><input maxLength={200} value={note}
          onChange={event => setNote(event.target.value)} placeholder="Ex.: pago na entrega" /></label>
      </div>
      <div className="od-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={close}>Cancelar</button>
        <button className="button primary" disabled={busy || toCents(amount) <= 0}>Lançar</button>
      </div>
    </form>}
  </section>
}

/** Centavos como texto do campo ("1000,00"); zero fica vazio. */
const centsInput = (cents: number) => cents ? (cents / 100).toFixed(2).replace('.', ',') : ''

/** Selos do pedido na lista e na agenda: cadastrado à mão, quanto falta pagar e a observação interna. */
export function OrderFlags({ order }: { order: Order }) {
  const due = balanceCents(order)
  const alert = paymentAlert(order, todayIso())
  // Pedido de antes do sistema: a observação "cliente de antes do sistema" repetiria a tag amarela; fica só a tag.
  const note = order.manualReason === 'ANTES_DO_SISTEMA' && /antes do sistema/i.test(order.internalNote ?? '') ? '' : order.internalNote?.trim()
  if (order.source !== 'MANUAL' && !note) return null
  return <span className="order-flags">
    {order.source === 'MANUAL' && <span className="order-flag manual">⚠ {manualTagText(order.manualReason)}</span>}
    {alert && <span className="order-flag alert" title={alert.text}>⚠️ Pagamento pendente • {alert.when.replace(/,.*/, '')}</span>}
    {due > 0 && <span className="order-flag due">Falta {currency(due)}</span>}
    {note && <span className="order-flag note" title={note}><StickyNote size={12} />
      {note.length > 40 ? `${note.slice(0, 40).trimEnd()}…` : note}</span>}
  </span>
}

/**
 * Trocar a poltrona antes da entrega (ex.: a cliente só quer a bege) ou corrigir a poltrona registrada errada. Mostra as
 * poltronas da filial livres em todo o período reservado (os dias passam para a nova poltrona) e as que estão com um único
 * outro pedido que cabe na poltrona deste: aí as duas trocam de uma vez (ex.: a equipe entregou as poltronas trocadas).
 */
export function ChairSwap({ credentials, order, busy, perform }: {
  credentials: string; order: Order; busy: boolean; perform: Perform
}) {
  const [open, setOpen] = useState(false)
  const [chairs, setChairs] = useState<Chair[] | null>(null)
  const [swaps, setSwaps] = useState<ChairSwapOption[]>([])
  // "chair:<id>" para poltrona livre; "swap:<pedido>" para trocar com outro pedido.
  const [choice, setChoice] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  async function start() {
    setOpen(true)
    setChairs(null)
    setSwaps([])
    setError('')
    try {
      const [list, swapList] = await Promise.all([
        api.manualOrderChairs(credentials, order.branchId, order.stockStart ?? order.start, order.stockEnd ?? order.end),
        // A lista de trocas é um extra: se falhar, as poltronas livres continuam aparecendo.
        api.orderChairSwaps(credentials, order.id).catch(() => [] as ChairSwapOption[]),
      ])
      setChairs(list)
      setSwaps(swapList)
      setChoice(list[0] ? `chair:${list[0].id}` : swapList[0] ? `swap:${swapList[0].orderId}` : '')
    } catch (cause) {
      setError(getMessage(cause))
      setChairs([])
    }
  }

  const swap = choice.startsWith('swap:') ? swaps.find(item => `swap:${item.orderId}` === choice) : undefined
  const empty = chairs !== null && chairs.length === 0 && swaps.length === 0
  const firstName = (name: string) => name.split(/\s+/)[0]

  function save() {
    if (swap) {
      void perform(() => api.swapOrderChair(credentials, order.id, swap.orderId, note.trim()),
        `Poltronas trocadas: ${firstName(order.customerName)} com a ${swap.chairCode} e ${firstName(swap.customerName)} com a ${order.chairCode}.`,
        () => { setOpen(false); setNote('') })
      return
    }
    void perform(() => api.changeOrderChair(credentials, order.id, choice.slice(6), note.trim()), 'Poltrona trocada.',
      () => { setOpen(false); setNote('') })
  }

  if (!open) return <button type="button" className="button secondary od-chair-swap" disabled={busy} onClick={() => void start()}>
    <Armchair size={15} /> Trocar poltrona</button>
  return <div className="od-pay-form od-chair-swap-form">
    <label>Nova poltrona<select value={choice} disabled={!chairs || empty} onChange={event => setChoice(event.target.value)}>
      {!chairs && <option value="">Procurando poltronas...</option>}
      {empty && <option value="">Nenhuma outra poltrona livre no período</option>}
      {chairs && chairs.length > 0 && <optgroup label="Livres no período">
        {chairs.map(chair => <option key={chair.id} value={`chair:${chair.id}`}>Poltrona {chair.code}{chair.model ? ` • ${chair.model}` : ''}</option>)}
      </optgroup>}
      {swaps.length > 0 && <optgroup label="Trocar com outro pedido">
        {swaps.map(item => <option key={item.orderId} value={`swap:${item.orderId}`}>
          Poltrona {item.chairCode} • trocar com {item.customerName} ({shortIso(item.start)} a {shortIso(item.end)})</option>)}
      </optgroup>}
    </select></label>
    {swap && <p className="field-help od-chair-swap-help">Troca entre os dois pedidos: <strong>{order.customerName}</strong> fica com
      a <strong>{swap.chairCode}</strong> e <strong>{swap.customerName}</strong> fica com a <strong>{order.chairCode}</strong>.
      Os dias reservados vão junto e os valores não mudam.</p>}
    <label>Motivo <span className="optional">(opcional)</span><input maxLength={200} value={note} onChange={event => setNote(event.target.value)}
      placeholder={swap ? 'Ex.: a equipe entregou as poltronas trocadas' : 'Ex.: cliente só quer a bege'} /></label>
    {error && <p className="mo-warn">{error}</p>}
    <div className="od-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button>
      <button type="button" className="button primary" disabled={busy || !choice} onClick={save}>{swap ? 'Trocar as duas' : 'Trocar'}</button>
    </div>
  </div>
}

/** AAAA-MM-DD → DD/MM. */
function shortIso(iso: string) {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
}

/** Contrato assinado do pedido manual: abrir o arquivo anexado, ou anexar/trocar (PDF, JPG ou PNG, até 10 MB). */
export function ContractFileCard({ credentials, order }: { credentials: string; order: Order }) {
  const [file, setFile] = useState<ContractFile | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.orderContractFile(credentials, order.id).then(found => { if (active) setFile(found) }).catch(() => { if (active) setFile(null) })
    return () => { active = false }
  }, [credentials, order.id])

  async function send(chosen: File | undefined) {
    if (!chosen) return
    setBusy(true)
    setError('')
    try {
      setFile(await uploadOrderContractFile(credentials, order.id, chosen))
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  // Contrato assinado pela cliente no link: aparece no quadro "Contrato e pagamento pelo link"; aqui só se houver arquivo.
  // Aguardando o contrato: a etapa com o link (quadro "Contrato da cliente") já oferece anexar o arquivo.
  if ((order.holdId?.startsWith('manual-') || order.status === 'PENDING_CONTRACT') && !file) return null
  return <section className="panel od-card od-pay" aria-labelledby="od-contract-title">
    <div className="od-card-head"><h2 id="od-contract-title" className="od-side-title"><FileSignature size={16} /> Contrato assinado</h2></div>
    {file === undefined ? <p className="order-muted">Carregando...</p>
      : file ? <ul className="od-pay-list"><li>
        <div><strong>{file.fileName}</strong><small>Anexado em {new Date(file.uploadedAt).toLocaleDateString('pt-BR')}</small></div>
        {file.url && <a className="button secondary" href={file.url} target="_blank" rel="noopener noreferrer">Abrir</a>}
      </li></ul>
        : <p className="od-contract-missing">⚠ Contrato ainda não anexado.</p>}
    <label className="button secondary od-contract-upload">
      {busy ? 'Enviando...' : file ? 'Trocar arquivo' : 'Anexar contrato'}
      <input type="file" accept="application/pdf,image/jpeg,image/png" hidden disabled={busy}
        onChange={event => { void send(event.target.files?.[0]); event.target.value = '' }} />
    </label>
    {error && <p className="mo-warn">{error}</p>}
  </section>
}
