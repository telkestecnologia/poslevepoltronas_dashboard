import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Download, RefreshCw, Search, X } from 'lucide-react'
import { api, type AsaasStatement, type AsaasStatementEntry } from '../../api'
import { currency } from '../../data/orders'
import { getMessage } from '../../utils/errors'
import { go } from '../../router'
import { RentalDatePicker } from '../overview/RentalDatePicker'
import './anticipation.css'
import './asaas-statement.css'

const pageSize = 20
const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
const dateLabel = (iso: string) => day.format(new Date(`${iso}T12:00:00Z`))
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' })
const monthStart = () => `${today().slice(0, 8)}01`

/** Título do lançamento: o nome do tipo em português; tipo que não conhecemos usa a descrição do Asaas. */
const titleOf = (entry: AsaasStatementEntry) => entry.label || entry.description || entry.type

/** Planilha CSV (ponto e vírgula, abre direto no Excel em português) com o extrato mostrado. */
function downloadCsv(data: AsaasStatement, branchName: string, from: string, to: string) {
  const cell = (value: string) => `"${value.replaceAll('"', '""')}"`
  const cents = (value: number) => (value / 100).toFixed(2).replace('.', ',')
  const rows = [['Data', 'Tipo', 'Descrição', 'Cliente', 'Cadeira', 'Valor', 'Saldo', 'Id Asaas', 'Cobrança'].map(cell).join(';'),
    ...data.entries.map(entry => [dateLabel(entry.date), titleOf(entry), entry.description, entry.customerName ?? '', entry.chairCode ?? '',
      cents(entry.valueCents), cents(entry.balanceCents), entry.id, entry.paymentId ?? ''].map((value, index) =>
      index === 5 || index === 6 ? value : cell(value)).join(';'))]
  const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `extrato-asaas-${branchName.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-')}-${from}-a-${to}.csv`
  link.click()
  URL.revokeObjectURL(link.href)
}

/**
 * Extrato da conta Asaas da filial (só leitura), como aparece no app do Asaas: recebimentos, taxas, transferências
 * e antecipações. Aparece para quem vê a filial: administrador ou parceiro dela.
 */
export function AsaasStatementPanel({ credentials, branchId, branches, onBranchChange }: {
  credentials: string; branchId: string; branches: { id: string; label: string }[]; onBranchChange: (branchId: string) => void
}) {
  // Parceiro de uma filial só: já mostra a dele, sem precisar escolher.
  const effectiveBranch = branchId || (branches.length === 1 ? branches[0].id : '')
  const branchName = branches.find(branch => branch.id === effectiveBranch)?.label ?? ''
  const [from, setFrom] = useState(monthStart)
  const [to, setTo] = useState(today)
  const [data, setData] = useState<AsaasStatement | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)

  /** Só a consulta mais recente vale: trocar de filial no meio da busca não mostra o extrato da anterior. */
  const latest = useRef(0)
  const load = useCallback(() => {
    const call = ++latest.current
    // Mesma filial (outro período, Atualizar): a lista atual fica na tela até a nova chegar, sem a página pular.
    // Outra filial: some na hora, para não mostrar o extrato de uma filial com o nome da outra.
    setData(current => current && current.branchId === effectiveBranch ? current : null)
    setError('')
    setPage(0)
    if (!effectiveBranch) { setLoading(false); return }
    setLoading(true)
    api.asaasStatement(credentials, { branchId: effectiveBranch, from, to })
      .then(result => { if (call === latest.current) setData(result) })
      .catch(err => { if (call === latest.current) setError(getMessage(err)) })
      .finally(() => { if (call === latest.current) setLoading(false) })
  }, [credentials, effectiveBranch, from, to])
  useEffect(load, [load])
  useEffect(() => setPage(0), [search])

  // Mais recente primeiro, como no app do Asaas (a API devolve do mais antigo ao mais recente).
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('pt-BR')
    const entries = [...(data?.entries ?? [])].reverse()
    if (!term) return entries
    return entries.filter(entry => [titleOf(entry), entry.description, entry.customerName ?? '', entry.chairCode ?? '']
      .some(text => text.toLocaleLowerCase('pt-BR').includes(term)))
  }, [data, search])
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages - 1)
  const visible = filtered.slice(current * pageSize, (current + 1) * pageSize)

  return <section className="panel asaas-statement" aria-labelledby="asaas-statement-title">
    <div className="finance-panel-heading"><div><span className="eyebrow">EXTRATO • ASAAS{data?.sandbox ? ' (TESTE)' : ''}</span>
      <h2 id="asaas-statement-title">Extrato do Asaas</h2></div>
      <div className="ant-head-tools">
        {branches.length > 1 && <label className="ant-branch"><span className="sr-only">Filial da conta Asaas</span>
          <select value={branchId} onChange={event => onBranchChange(event.target.value)}>
            <option value="">Escolha a filial</option>
            {branches.map(branch => <option value={branch.id} key={branch.id}>{branch.label}</option>)}
          </select></label>}
        {data?.available && data.entries.length > 0 && <button type="button" className="finance-date-icon" title="Baixar planilha"
          aria-label="Baixar extrato do Asaas em planilha" onClick={() => downloadCsv(data, branchName, from, to)}><Download size={18} /></button>}
        {effectiveBranch && <button type="button" className="finance-date-icon" onClick={load} disabled={loading} title="Atualizar"
          aria-label="Atualizar extrato do Asaas"><RefreshCw size={18} /></button>}
      </div></div>

    {!effectiveBranch && <p className="order-muted">Cada filial recebe na própria conta Asaas. Escolha a filial para ver o extrato dela.</p>}
    {effectiveBranch && <div className="finance-statement-tools asaas-statement-tools">
      <label className="finance-search">
        <span className="sr-only">Buscar no extrato do Asaas</span>
        <Search size={16} aria-hidden="true" />
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar por cliente ou descrição" />
        {search && <button type="button" aria-label="Limpar busca" onClick={() => setSearch('')}><X size={14} /></button>}
      </label>
      <RentalDatePicker date={from} onChange={setFrom} label="De" maxDate={to} />
      <RentalDatePicker date={to} onChange={setTo} label="Até" minDate={from} maxDate={today()} />
    </div>}

    {data && !data.available && <p className="order-muted">Esta filial não tem conta Asaas conectada.</p>}
    {error && <div className="form-error" role="alert">{error}</div>}
    {loading && !data && <div className="asaas-loading" role="status">Consultando o Asaas...</div>}
    {loading && data && <span className="finance-loading" role="status">Atualizando extrato...</span>}

    {data?.available && <div className={loading ? 'asaas-body is-refreshing' : 'asaas-body'}>
      <div className="ant-summary asaas-summary">
        <div><span>Saldo na conta agora</span><strong>{currency(data.balanceCents)}</strong>
          <small>{data.accountName ?? branchName}</small></div>
        <div><span>Entradas no período</span><strong className="finance-positive">{currency(data.inflowCents)}</strong>
          <small>{dateLabel(from)} a {dateLabel(to)}</small></div>
        <div><span>Saídas no período</span><strong className="finance-negative">{currency(data.outflowCents)}</strong>
          <small>Taxas, transferências e estornos</small></div>
      </div>
      {data.truncated && <div className="finance-info" role="status">
        O período tem muitos lançamentos: mostrando os primeiros {data.entries.length.toLocaleString('pt-BR')}. Escolha um período menor para ver o resto.</div>}
      {visible.length === 0
        ? <div className="finance-statement-empty">{search.trim() ? `Nada encontrado para "${search.trim()}".` : 'Nenhum lançamento no Asaas neste período.'}</div>
        : <ul className="asaas-entries">{visible.map(entry => <li key={entry.id} className={entry.valueCents >= 0 ? 'inflow' : 'outflow'}>
          <span className={`finance-entry-icon ${entry.valueCents >= 0 ? 'inflow' : 'outflow'}`}>
            {entry.valueCents >= 0 ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}</span>
          <span className="asaas-entry-text">
            <strong>{titleOf(entry)}</strong>
            {entry.description && entry.description !== titleOf(entry) && <small>{entry.description}</small>}
            {entry.orderId && <button type="button" className="ant-inline-link" onClick={() => go(`/pedidos/${encodeURIComponent(entry.orderId!)}`)}>
              {[entry.customerName ?? 'Ver pedido', entry.chairCode].filter(Boolean).join(' • ')}</button>}
          </span>
          <span className="asaas-entry-date">{dateLabel(entry.date)}</span>
          <span className="asaas-entry-values">
            <b className={entry.valueCents >= 0 ? 'finance-positive' : 'finance-negative'}>
              {entry.valueCents >= 0 ? '+' : '−'} {currency(Math.abs(entry.valueCents))}</b>
            <small>saldo {currency(entry.balanceCents)}</small>
          </span>
        </li>)}</ul>}
      {pages > 1 && <div className="finance-pagination">
        <span>Página {current + 1} de {pages}</span>
        <div><button type="button" className="button secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Anterior</button>
          <button type="button" className="button secondary" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Próxima</button></div>
      </div>}
    </div>}
  </section>
}
