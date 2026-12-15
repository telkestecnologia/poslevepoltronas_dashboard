import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CalendarClock, CreditCard, Plus, RefreshCw, Repeat, Trash2, X } from 'lucide-react'
import { api, type Branch, type CommitmentInput, type CommitmentView, type CommitmentsOverview } from '../../api'
import { branchLabel, onlyOfficialBranches } from '../../utils/branches'
import { getMessage } from '../../utils/errors'
import { announceSaved } from '../../components/SavedToast'
import { FormIntro } from '../../components/FormIntro'
import { METHODS, OUTFLOW_CATEGORIES, categoryLabel, toCents } from './OutflowModal'
import './commitments.css'

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const currency = (cents: number) => money.format(cents / 100)
const shortDay = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
const dateLabel = (iso: string) => shortDay.format(new Date(`${iso}T12:00:00Z`))
const monthFormat = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const shortMonthFormat = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' })
/** "2026-12" → "Dezembro de 2026". */
function monthLabel(month: string) {
  const text = monthFormat.format(new Date(`${month}-01T12:00:00Z`))
  return text.charAt(0).toUpperCase() + text.slice(1)
}
const shortMonth = (month: string) => shortMonthFormat.format(new Date(`${month}-01T12:00:00Z`)).replace('.', '')
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' })
/** Soma meses a "AAAA-MM". */
function addMonths(month: string, count: number) {
  const [year, value] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, value - 1 + count, 1))
  return date.toISOString().slice(0, 7)
}
function shiftYears(iso: string, years: number) {
  const [y, m, d] = iso.split('-')
  return `${Number(y) + years}-${m}-${d}`
}
const methodLabel = (value: string) => METHODS.find(([key]) => key === value)?.[1] ?? value

/**
 * Contas fixas (aluguel do espaço, internet...) e compras parceladas. Cada mês vira uma saída do Financeiro na data
 * dela; encerrar tira os meses dali em diante e deixa os anteriores.
 */
export function CommitmentsPage({ credentials, onBack }: { credentials: string; onBack: () => void }) {
  const [data, setData] = useState<CommitmentsOverview | null>(null)
  const [branches, setBranches] = useState<Branch[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [creating, setCreating] = useState<'RECURRING' | 'INSTALLMENT' | null>(null)
  const [ending, setEnding] = useState<CommitmentView | null>(null)
  const [busyId, setBusyId] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    api.commitments(credentials)
      .then(result => { if (active) setData(result) })
      .catch(cause => { if (active) setError(getMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [credentials, reload])

  useEffect(() => {
    void api.branches(credentials).then(list => setBranches(onlyOfficialBranches(list, branch => branch.name))).catch(() => undefined)
  }, [credentials])

  const refresh = () => setReload(value => value + 1)

  async function resume(view: CommitmentView) {
    setBusyId(view.commitment.id)
    try {
      await api.endCommitment(credentials, view.commitment.id, null)
      announceSaved(`"${view.commitment.description}" voltou a valer.`)
      refresh()
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      setBusyId('')
    }
  }

  async function remove(view: CommitmentView) {
    const item = view.commitment
    if (!window.confirm(`Excluir "${item.description}"? Todos os meses dela saem do Financeiro, inclusive os que já passaram. `
      + 'Para só parar daqui para frente, use Encerrar.')) return
    setBusyId(item.id)
    try {
      await api.deleteCommitment(credentials, item.id)
      announceSaved(`"${item.description}" excluída.`)
      refresh()
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      setBusyId('')
    }
  }

  const items = data?.items ?? []
  const open = items.filter(view => view.status === 'ACTIVE')
  const recurring = open.filter(view => view.commitment.type === 'RECURRING')
  const installments = open.filter(view => view.commitment.type === 'INSTALLMENT')
  const closed = items.filter(view => view.status !== 'ACTIVE')
  const months = data?.months ?? []
  const peak = Math.max(1, ...months.map(month => month.totalCents))

  const card = (view: CommitmentView) => <CommitmentCard key={view.commitment.id} view={view} busy={busyId === view.commitment.id}
    onEnd={() => setEnding(view)} onResume={() => void resume(view)} onDelete={() => void remove(view)} />

  return <>
    <button type="button" className="commitments-back" onClick={onBack}><ArrowLeft size={16} /> Voltar ao Financeiro</button>
    <div className="page-heading with-action">
      <div>
        <span className="eyebrow">GESTÃO • FINANCEIRO</span>
        <h1>Contas fixas e parcelas</h1>
      </div>
      <div className="commitments-actions">
        <button type="button" className="button secondary" onClick={refresh} disabled={loading}><RefreshCw size={16} /> Atualizar</button>
        <button type="button" className="button secondary" onClick={() => setCreating('INSTALLMENT')}><CreditCard size={16} /> Compra parcelada</button>
        <button type="button" className="button primary" onClick={() => setCreating('RECURRING')}><Plus size={16} /> Conta mensal</button>
      </div>
    </div>
    <p className="commitments-intro">Cadastre aqui o que sai todo mês (aluguel do espaço, internet, contador...) e as compras
      parceladas. Cada mês entra sozinho nas Saídas do Financeiro, no dia do vencimento.</p>
    {error && <div className="form-error" role="alert">{error}</div>}
    {!data && loading && <div className="panel" role="status">Carregando contas...</div>}

    {data && <>
      <section className="panel commitments-months" aria-labelledby="commitments-months-title">
        <h2 id="commitments-months-title"><CalendarClock size={18} /> Quanto sai nos próximos meses</h2>
        <ol>{months.map(month => <li key={month.month}>
          <span className="bar" style={{ height: `${Math.round((month.totalCents / peak) * 100)}%` }} aria-hidden="true" />
          <strong>{currency(month.totalCents)}</strong>
          <small title={monthLabel(month.month)}>{shortMonth(month.month)}</small>
        </li>)}</ol>
      </section>

      <section className="commitments-group" aria-labelledby="commitments-recurring-title">
        <h2 id="commitments-recurring-title"><Repeat size={18} /> Contas mensais</h2>
        {recurring.length ? <div className="commitments-list">{recurring.map(card)}</div>
          : <div className="panel commitments-empty">Nenhuma conta mensal. Ex.: aluguel do espaço, internet, contador.
            <button type="button" className="button secondary" onClick={() => setCreating('RECURRING')}><Plus size={15} /> Cadastrar</button></div>}
      </section>

      <section className="commitments-group" aria-labelledby="commitments-installments-title">
        <h2 id="commitments-installments-title"><CreditCard size={18} /> Compras parceladas</h2>
        {installments.length ? <div className="commitments-list">{installments.map(card)}</div>
          : <div className="panel commitments-empty">Nenhuma compra parcelada em andamento.
            <button type="button" className="button secondary" onClick={() => setCreating('INSTALLMENT')}><Plus size={15} /> Cadastrar</button></div>}
      </section>

      {closed.length > 0 && <details className="commitments-group commitments-closed">
        <summary><h2>Encerradas e concluídas ({closed.length})</h2></summary>
        <div className="commitments-list">{closed.map(card)}</div>
      </details>}
    </>}

    {creating && <CommitmentModal credentials={credentials} branches={branches} initialType={creating}
      onClose={() => setCreating(null)} onSaved={refresh} />}
    {ending && <EndModal credentials={credentials} view={ending} onClose={() => setEnding(null)} onSaved={refresh} />}
  </>
}

function CommitmentCard({ view, busy, onEnd, onResume, onDelete }: {
  view: CommitmentView; busy: boolean; onEnd: () => void; onResume: () => void; onDelete: () => void
}) {
  const item = view.commitment
  const installment = item.type === 'INSTALLMENT'
  const day = Number(item.firstDate.slice(8, 10))
  const lastInstallment = installment && item.installments ? view.postedCount >= item.installments : false
  return <article className={`panel commitment-card ${view.status.toLowerCase()}`}>
    <div className="commitment-main">
      <div>
        <strong className="commitment-title">{item.description}</strong>
        <small>{branchLabel(item.branchName)} • {categoryLabel(item.category)} • {methodLabel(item.paymentMethod)}</small>
      </div>
      <div className="commitment-value">
        <strong>{currency(installment && view.nextDate ? view.nextCents : item.amountCents)}</strong>
        <small>{installment ? `${item.installments}x • total ${currency(item.totalCents ?? 0)}` : `por mês, todo dia ${day}`}</small>
      </div>
    </div>
    {installment && item.installments && <div className="commitment-progress" aria-label={`${view.postedCount} de ${item.installments} parcelas`}>
      <span style={{ width: `${Math.min(100, (view.postedCount / item.installments) * 100)}%` }} />
    </div>}
    <ul className="commitment-facts">
      {installment ? <li>{view.postedCount} de {item.installments} parcelas já venceram
        {view.remainingCents ? ` • faltam ${currency(view.remainingCents)}` : ''}</li>
        : <li>Desde {dateLabel(item.firstDate)} • {view.postedCount} {view.postedCount === 1 ? 'mês lançado' : 'meses lançados'} ({currency(view.postedCents)})</li>}
      {view.nextDate && <li>Próximo vencimento: <b>{dateLabel(view.nextDate)}</b></li>}
      {view.status === 'ACTIVE' && item.endMonth && <li className="commitment-ending">Encerra: último mês {monthLabel(addMonths(item.endMonth, -1))}</li>}
      {view.status === 'ENDED' && view.lastMonth && <li>Encerrada: último mês {monthLabel(view.lastMonth)}
        {item.endedBy ? ` (por ${item.endedBy})` : ''}</li>}
      {view.status === 'FINISHED' && <li>{lastInstallment ? 'Todas as parcelas pagas.' : 'Concluída.'}</li>}
    </ul>
    <div className="commitment-buttons">
      {view.status === 'ACTIVE' && !item.endMonth && <button type="button" className="button secondary" disabled={busy} onClick={onEnd}>
        {installment ? 'Encerrar parcelas' : 'Encerrar'}</button>}
      {item.endMonth && <button type="button" className="button secondary" disabled={busy} onClick={onEnd}>Mudar mês</button>}
      {item.endMonth && <button type="button" className="button secondary" disabled={busy} onClick={onResume}>
        {view.status === 'ACTIVE' ? 'Não encerrar' : 'Retomar'}</button>}
      <button type="button" className="commitment-delete" disabled={busy} onClick={onDelete}><Trash2 size={14} /> Excluir</button>
    </div>
  </article>
}

function CommitmentModal({ credentials, branches, initialType, onClose, onSaved }: {
  credentials: string; branches: Branch[]; initialType: 'RECURRING' | 'INSTALLMENT'; onClose: () => void; onSaved: () => void
}) {
  const [type, setType] = useState(initialType)
  const installment = type === 'INSTALLMENT'
  const [amount, setAmount] = useState('')
  const [count, setCount] = useState('2')
  const [description, setDescription] = useState('')
  const [branchId, setBranchId] = useState(branches.length === 1 ? branches[0].id : '')
  const [category, setCategory] = useState<string>(initialType === 'RECURRING' ? 'ALUGUEL' : 'COMPRA_POLTRONA')
  const [method, setMethod] = useState(initialType === 'RECURRING' ? 'BOLETO' : 'CARTAO')
  const [firstDate, setFirstDate] = useState(todayIso)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const cents = toCents(amount)
  const parcels = Math.trunc(Number(count))
  const perParcel = installment && parcels >= 2 ? Math.floor(cents / parcels) : 0
  const pastMonths = (() => {
    const today = todayIso()
    if (firstDate > today) return 0
    const [y1, m1, d1] = firstDate.split('-').map(Number)
    const [y2, m2, d2] = today.split('-').map(Number)
    return (y2 - y1) * 12 + (m2 - m1) + (d2 >= d1 ? 1 : 0)
  })()

  useEffect(() => { if (!branchId && branches.length === 1) setBranchId(branches[0].id) }, [branches, branchId])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (cents <= 0) { setError(installment ? 'Informe o valor total da compra.' : 'Informe o valor mensal.'); return }
    if (installment && (!(parcels >= 2) || parcels > 72)) { setError('As parcelas vão de 2 a 72.'); return }
    if (!branchId) { setError('Escolha a filial.'); return }
    setSaving(true)
    setError('')
    const data: CommitmentInput = {
      type, branchId, description: description.trim(), category, paymentMethod: method, firstDate,
      ...(installment ? { totalCents: cents, installments: parcels } : { amountCents: cents }),
    }
    try {
      await api.createCommitment(credentials, data)
      announceSaved(installment ? `Compra de ${currency(cents)} em ${parcels}x cadastrada.` : `Conta mensal de ${currency(cents)} cadastrada.`)
      onSaved()
      onClose()
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="modal outflow-modal" role="dialog" aria-modal="true" aria-labelledby="commitment-modal-title">
      <div className="modal-head"><div><span className="eyebrow">FINANCEIRO • CONTAS FIXAS</span>
        <h2 id="commitment-modal-title">{installment ? 'Nova compra parcelada' : 'Nova conta mensal'}</h2></div>
        <button className="icon-button" aria-label="Fechar" onClick={onClose} disabled={saving}><X size={20} /></button></div>
      <form onSubmit={submit} className="modal-form">
        <div className="commitment-type" role="radiogroup" aria-label="Tipo">
          <button type="button" role="radio" aria-checked={!installment} className={!installment ? 'selected' : ''}
            onClick={() => setType('RECURRING')}><Repeat size={16} /> Todo mês</button>
          <button type="button" role="radio" aria-checked={installment} className={installment ? 'selected' : ''}
            onClick={() => setType('INSTALLMENT')}><CreditCard size={16} /> Parcelada</button>
        </div>
        {installment ? <FormIntro icon={<CreditCard size={24} />} title="Compra parcelada">
          Informe o total e em quantas vezes. Cada parcela entra nas Saídas do Financeiro no mês dela.</FormIntro>
          : <FormIntro icon={<Repeat size={24} />} title="Conta que se repete todo mês">
            Ex.: aluguel do espaço. Entra nas Saídas todo mês, no mesmo dia, até você encerrar.</FormIntro>}
        <div className="commitment-row">
          <label>{installment ? 'Valor total (R$)' : 'Valor por mês (R$)'}<input className="outflow-amount" inputMode="decimal" value={amount}
            required autoFocus onChange={event => setAmount(event.target.value)} placeholder="0,00" /></label>
          {installment && <label>Parcelas<input type="number" min={2} max={72} value={count} required
            onChange={event => setCount(event.target.value)} /></label>}
        </div>
        {installment && perParcel > 0 && <small className="field-help">{parcels}x de {currency(perParcel)}
          {cents - perParcel * parcels > 0 ? ` (a 1ª fica com ${currency(cents - perParcel * (parcels - 1))})` : ''}</small>}
        <label>Descrição<input value={description} maxLength={200} required onChange={event => setDescription(event.target.value)}
          placeholder={installment ? 'Ex.: 3 poltronas novas da fábrica' : 'Ex.: aluguel do galpão'} /></label>
        <label>Filial<select value={branchId} required onChange={event => setBranchId(event.target.value)}>
          <option value="">Selecione</option>
          {branches.map(branch => <option key={branch.id} value={branch.id}>{branchLabel(branch.name)}</option>)}
        </select></label>
        <fieldset className="outflow-chips"><legend>Com o quê</legend>
          {OUTFLOW_CATEGORIES.map(([value, label]) => <button type="button" key={value} aria-pressed={category === value}
            className={category === value ? 'selected' : ''} onClick={() => setCategory(value)}>{label}</button>)}
        </fieldset>
        <fieldset className="outflow-chips"><legend>Como é pago</legend>
          {METHODS.map(([value, label]) => <button type="button" key={value} aria-pressed={method === value}
            className={method === value ? 'selected' : ''} onClick={() => setMethod(value)}>{label}</button>)}
        </fieldset>
        <label>{installment ? 'Vencimento da 1ª parcela' : 'Primeiro vencimento'}<input type="date" value={firstDate} required
          min={shiftYears(todayIso(), -1)} max={shiftYears(todayIso(), 1)} onChange={event => setFirstDate(event.target.value)} /></label>
        <small className="field-help">Os meses seguintes vencem no mesmo dia{Number(firstDate.slice(8, 10)) > 28
          ? ' (em mês mais curto, no último dia)' : ''}.
          {pastMonths > 0 && ` ${pastMonths === 1 ? 'O mês que já venceu entra' : `Os ${pastMonths} meses que já venceram entram`} no Financeiro agora.`}</small>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="button primary" disabled={saving}>
            {saving ? 'Salvando...' : 'Cadastrar'} <ArrowRight size={17} /></button></div>
      </form>
    </section>
  </div>
}

/** Encerrar: o primeiro mês sem a saída. Os meses dali em diante saem do Financeiro; os anteriores ficam. */
function EndModal({ credentials, view, onClose, onSaved }: {
  credentials: string; view: CommitmentView; onClose: () => void; onSaved: () => void
}) {
  const item = view.commitment
  const firstMonth = item.firstDate.slice(0, 7)
  const minimum = addMonths(firstMonth, 1)
  const nextMonth = addMonths(todayIso().slice(0, 7), 1)
  const [month, setMonth] = useState(item.endMonth ?? (nextMonth > minimum ? nextMonth : minimum))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const valid = /^\d{4}-\d{2}$/.test(month) && month >= minimum

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid) { setError(`Escolha a partir de ${monthLabel(minimum)}. Para tirar desde o começo, use Excluir.`); return }
    setSaving(true)
    setError('')
    try {
      await api.endCommitment(credentials, item.id, month)
      announceSaved(`"${item.description}" encerrada. Último mês: ${monthLabel(addMonths(month, -1))}.`)
      onSaved()
      onClose()
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="modal outflow-modal" role="dialog" aria-modal="true" aria-labelledby="end-modal-title">
      <div className="modal-head"><div><span className="eyebrow">CONTAS FIXAS</span>
        <h2 id="end-modal-title">Encerrar "{item.description}"</h2></div>
        <button className="icon-button" aria-label="Fechar" onClick={onClose} disabled={saving}><X size={20} /></button></div>
      <form onSubmit={submit} className="modal-form">
        <label>A partir de qual mês para de sair?<input type="month" value={month} min={minimum} required
          onChange={event => setMonth(event.target.value)} /></label>
        {valid && <small className="field-help">Último mês com a saída: <b>{monthLabel(addMonths(month, -1))}</b>. Os lançamentos
          de {monthLabel(month)} em diante saem do Financeiro; os anteriores continuam.</small>}
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="button primary" disabled={saving}>{saving ? 'Salvando...' : 'Encerrar'}</button></div>
      </form>
    </section>
  </div>
}
