import { useEffect, useState } from 'react'
import { AlertTriangle, ExternalLink, Receipt } from 'lucide-react'
import { api, type WhatsAppSpending as Spending } from '../../api'
import { dateTimeLabel } from '../../data/orders'
import { getMessage } from '../../utils/errors'

const CATEGORY_LABEL: Record<string, string> = {
  MARKETING: 'Marketing (promoções)',
  MARKETING_LITE: 'Marketing (promoções)',
  UTILITY: 'Avisos do pedido e recibos',
  AUTHENTICATION: 'Código de acesso',
  AUTHENTICATION_INTERNATIONAL: 'Código de acesso (exterior)',
  SERVICE: 'Atendimento',
  REFERRAL_CONVERSION: 'Conversa vinda de anúncio',
}

/** Mês atual e o anterior, em AAAA-MM, no horário de Brasília. */
function months(): [string, string] {
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }))
  const format = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
  return [format(today), format(new Date(today.getFullYear(), today.getMonth() - 1, 1))]
}

const count = (value: number) => value.toLocaleString('pt-BR')

/** Páginas da Meta para conferir: o painel do WhatsApp (mensagens e custo) e o Faturamento (o valor da fatura). */
function metaLinks(spending: Spending | undefined) {
  const business = spending?.businessId ? `business_id=${encodeURIComponent(spending.businessId)}` : ''
  const waba = spending?.wabaId ? `waba_id=${encodeURIComponent(spending.wabaId)}` : ''
  const query = (...parts: string[]) => { const joined = parts.filter(Boolean).join('&'); return joined ? `?${joined}` : '' }
  return {
    insights: `https://business.facebook.com/wa/manage/insights/${query(waba, business)}`,
    billing: `https://business.facebook.com/billing_hub/payment_activity${query(business)}`,
  }
}

/**
 * Quanto a Meta está cobrando pelas mensagens do WhatsApp conectado. O valor vem da própria Meta, com os preços da
 * cobrança, mas a fatura (Gerenciador de Negócios › Faturamento) pode ter impostos, créditos e ajustes.
 */
export function WhatsAppSpending({ credentials }: { credentials: string }) {
  const [current, previous] = months()
  const [month, setMonth] = useState(current)
  const [data, setData] = useState<Record<string, Spending>>({})
  const [error, setError] = useState('')

  useEffect(() => {
    if (data[month]) return
    let active = true
    setError('')
    api.whatsAppSpending(credentials, month)
      .then(result => { if (active) setData(loaded => ({ ...loaded, [month]: result })) })
      .catch(cause => { if (active) setError(getMessage(cause)) })
    return () => { active = false }
  }, [credentials, month, data])

  const spending = data[month]
  const money = new Intl.NumberFormat('pt-BR', spending?.currency
    ? { style: 'currency', currency: spending.currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const maxDay = Math.max(0, ...(spending?.days ?? []).map(day => spending?.costAvailable ? day.cost : day.messages))

  return <section className="wa-spending" aria-labelledby="wa-spending-title">
    <div className="wa-spending-head">
      <h3 id="wa-spending-title"><Receipt size={16} aria-hidden="true" /> Gasto com a Meta</h3>
      <div className="wa-spending-tabs" role="group" aria-label="Mês">
        <button type="button" className={month === current ? 'active' : ''} aria-pressed={month === current}
          onClick={() => setMonth(current)}>Este mês</button>
        <button type="button" className={month === previous ? 'active' : ''} aria-pressed={month === previous}
          onClick={() => setMonth(previous)}>Mês passado</button>
      </div>
    </div>

    {error && <div className="wa-alert error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><p>{error}</p></div>}
    {!spending && !error && <p className="wa-spending-note" role="status">Consultando a Meta...</p>}

    {spending && <>
      <div className="wa-spending-total">
        <strong>{spending.costAvailable && spending.total !== null ? money.format(spending.total) : 'Valor não informado'}</strong>
        <span>{count(spending.paidMessages)} {spending.paidMessages === 1 ? 'mensagem cobrada' : 'mensagens cobradas'}
          {spending.freeMessages > 0 ? ` · ${count(spending.freeMessages)} grátis` : ''}</span>
      </div>

      {spending.categories.length > 0 && <ul className="wa-spending-categories">
        {spending.categories.map(item => <li key={item.category}>
          <span>{CATEGORY_LABEL[item.category] ?? item.category}</span>
          <span>{count(item.messages)} msg</span>
          {spending.costAvailable && <strong>{money.format(item.cost)}</strong>}
        </li>)}
      </ul>}

      {spending.days.length > 1 && maxDay > 0 && <div className="wa-spending-days" aria-hidden="true">
        {spending.days.map(day => {
          const value = spending.costAvailable ? day.cost : day.messages
          const [, , dd] = day.date.split('-')
          return <span key={day.date} style={{ height: `${Math.max(4, (value / maxDay) * 100)}%` }}
            title={`Dia ${dd}: ${spending.costAvailable ? money.format(day.cost) + ' · ' : ''}${count(day.messages)} msg`} />
        })}
      </div>}

      <p className="wa-spending-note">
        {spending.costAvailable
          ? 'Valor calculado pela Meta com os preços da cobrança. A fatura em Faturamento, no Gerenciador de Negócios da Meta, pode ter impostos, créditos e ajustes.'
          : 'A Meta informa só a quantidade de mensagens desta conta. O valor aparece em Faturamento, no Gerenciador de Negócios da Meta.'}
        {' '}Atualizado em {dateTimeLabel(spending.updatedAt)}; a Meta pode levar algumas horas para contar as últimas mensagens.
      </p>
      <div className="wa-spending-links">
        <a href={metaLinks(spending).insights} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={14} aria-hidden="true" /> Conferir gasto no WhatsApp Manager</a>
        <a href={metaLinks(spending).billing} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={14} aria-hidden="true" /> Ver fatura no Faturamento da Meta</a>
      </div>
    </>}
  </section>
}
