import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { CalendarPlus, X } from 'lucide-react'
import { api, type Branch, type Chair, type ManualReason, type PaymentMethod } from '../../api'
import { currency, manualReasonLabels } from '../../data/orders'
import { announceSaved } from '../../components/SavedToast'
import { branchLabel, chairName } from '../../utils/branches'
import { getMessage } from '../../utils/errors'

/** "1.200,50" → 120050 centavos. */
function toCents(text: string) {
  const clean = text.replace(/[^\d,]/g, '')
  if (!clean) return 0
  const [reais, centavos = ''] = clean.split(',')
  return Number(reais || '0') * 100 + Number(centavos.padEnd(2, '0').slice(0, 2))
}

function days(start: string, end: string) {
  if (!start || !end || end < start) return 0
  return Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000) + 1
}

const TIMES = [['', 'Sem horário'], ['08:00-12:00', 'Manhã (8h às 12h)'], ['13:00-18:00', 'Tarde (13h às 18h)'], ['18:00-22:00', 'Noite (18h às 22h)']] as const

type Props = { credentials: string; branches: Branch[]; initialBranchId: string; today: string; onClose: () => void; onSaved: () => void }

/**
 * Novo aluguel direto da Ocupação das poltronas: as mesmas informações que aparecem no calendário (poltrona, cliente,
 * plano, bairro, entrega, retirada e quanto falta receber). Salva como pedido do Cadastro Manual e aparece na hora.
 */
export function RentalModal({ credentials, branches, initialBranchId, today, onClose, onSaved }: Props) {
  const [branchId, setBranchId] = useState(initialBranchId !== 'ALL' ? initialBranchId : branches[0]?.id ?? '')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [cityCode, setCityCode] = useState('')
  const [district, setDistrict] = useState('')
  const [street, setStreet] = useState('')
  const [start, setStart] = useState(today)
  const [deliveryTime, setDeliveryTime] = useState('')
  const [end, setEnd] = useState('')
  const [pickupTime, setPickupTime] = useState('')
  const [chairId, setChairId] = useState('')
  const [rental, setRental] = useState('')
  const [freight, setFreight] = useState('')
  const [paid, setPaid] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('PIX')
  const [delivered, setDelivered] = useState(false)
  const [reason, setReason] = useState<ManualReason>('FORA_DO_WHATSAPP')
  const [chairs, setChairs] = useState<{ key: string; list: Chair[] } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const branch = branches.find(item => item.id === branchId)
  const cities = useMemo(() => [...(branch?.municipalities ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [branch])
  const plan = days(start, end)
  const chairKey = `${branchId}|${start}|${end}`
  const free = chairs?.key === chairKey ? chairs.list : null
  const totalCents = toCents(rental) + toCents(freight)
  const paidCents = Math.min(toCents(paid), totalCents)
  const dueCents = totalCents - paidCents

  // Poltronas livres em todo o período escolhido.
  useEffect(() => {
    if (!branchId || !start || !end || end < start) return
    let active = true
    api.manualOrderChairs(credentials, branchId, start, end)
      .then(list => { if (active) setChairs({ key: chairKey, list: [...list].sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true })) }) })
      .catch(() => { if (active) setChairs({ key: chairKey, list: [] }) })
    return () => { active = false }
  }, [credentials, branchId, start, end, chairKey])

  const chosenChair = free?.some(item => item.id === chairId) ? chairId : free?.[0]?.id ?? ''

  function chooseCity(code: string) {
    setCityCode(code)
    const city = cities.find(item => item.code === code)
    if (city && !freight) setFreight((city.freightCents / 100).toFixed(2).replace('.', ','))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const digits = phone.replace(/\D/g, '')
    const problem = !branchId ? 'Escolha a filial.' : name.trim().length < 3 ? 'Informe o nome da cliente.'
      : digits.length !== 10 && digits.length !== 11 ? 'Informe o WhatsApp com DDD.'
        : !cityCode ? 'Escolha a cidade.' : !district.trim() ? 'Informe o bairro.' : !street.trim() ? 'Informe a rua e o número.'
          : !start || !end ? 'Informe o dia da entrega e o da retirada.' : end < start ? 'A retirada precisa ser depois da entrega.'
            : !chosenChair ? 'Nenhuma poltrona livre nesse período. Mude as datas.' : totalCents <= 0 ? 'Informe o valor do aluguel.' : ''
    if (problem) { setError(problem); return }
    setSaving(true)
    setError('')
    try {
      await api.createManualOrder(credentials, {
        customerName: name.trim(), customerPhone: digits, street: street.trim(), district: district.trim(),
        municipalityCode: cityCode, branchId, chairId: chosenChair, start, end,
        deliveryTime: deliveryTime || undefined, pickupTime: pickupTime || undefined,
        rentalCents: toCents(rental), freightCents: toCents(freight), status: delivered ? 'IN_USE' : 'DELIVERY_PENDING',
        reason, initialPayment: paidCents > 0 ? { amountCents: paidCents, method, paidOn: today } : undefined, awaitContract: false,
      })
      announceSaved(`Aluguel de ${name.trim().split(/\s+/)[0]} no calendário.`)
      onSaved()
      onClose()
    } catch (cause) {
      setError(getMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="modal rental-modal" role="dialog" aria-modal="true" aria-labelledby="rental-modal-title">
      <div className="modal-head"><div><span className="eyebrow">OCUPAÇÃO DAS POLTRONAS</span>
        <h2 id="rental-modal-title">Novo aluguel no calendário</h2></div>
        <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose} disabled={saving}><X size={20} /></button></div>
      <form className="modal-form rental-form" onSubmit={submit}>
        <fieldset><legend>Cliente</legend>
          <label>Nome da cliente<input value={name} onChange={event => setName(event.target.value)} placeholder="Ex.: Juliana Souza" autoFocus /></label>
          <label>WhatsApp<input value={phone} inputMode="tel" onChange={event => setPhone(event.target.value)} placeholder="(85) 99999-9999" /></label>
        </fieldset>
        <fieldset><legend>Endereço da entrega</legend>
          <label>Filial<select value={branchId} onChange={event => { setBranchId(event.target.value); setCityCode('') }}>
            {branches.map(item => <option key={item.id} value={item.id}>{branchLabel(item.name)}</option>)}</select></label>
          <label>Cidade<select value={cityCode} onChange={event => chooseCity(event.target.value)}>
            <option value="">Selecione</option>
            {cities.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
          <label>Bairro<input value={district} onChange={event => setDistrict(event.target.value)} placeholder="Ex.: Conjunto Ceará" /></label>
          <label>Rua e número<input value={street} onChange={event => setStreet(event.target.value)} placeholder="Ex.: Rua das Flores, 120" /></label>
        </fieldset>
        <fieldset><legend>Entrega e retirada {plan > 0 && <span className="rental-plan">Plano de {plan} dias</span>}</legend>
          <label>Dia da entrega<input type="date" value={start} onChange={event => setStart(event.target.value)} /></label>
          <label>Horário da entrega<select value={deliveryTime} onChange={event => setDeliveryTime(event.target.value)}>
            {TIMES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Dia da retirada<input type="date" value={end} min={start} onChange={event => setEnd(event.target.value)} /></label>
          <label>Horário da retirada<select value={pickupTime} onChange={event => setPickupTime(event.target.value)}>
            {TIMES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="rental-wide">Poltrona<select value={chosenChair} onChange={event => setChairId(event.target.value)} disabled={!free || free.length === 0}>
            {!end ? <option value="">Escolha o dia da retirada</option> : !free ? <option value="">Procurando poltronas livres...</option>
              : free.length === 0 ? <option value="">Nenhuma livre nesse período</option>
                : free.map(item => <option key={item.id} value={item.id}>{chairName(item.code, branch?.name)}</option>)}</select></label>
          <label className="rental-check"><input type="checkbox" checked={delivered} onChange={event => setDelivered(event.target.checked)} /> A poltrona já está com a cliente</label>
        </fieldset>
        <fieldset><legend>Valores</legend>
          <label>Aluguel (R$)<input inputMode="decimal" value={rental} onChange={event => setRental(event.target.value)} placeholder="0,00" /></label>
          <label>Frete (R$)<input inputMode="decimal" value={freight} onChange={event => setFreight(event.target.value)} placeholder="0,00" /></label>
          <label>Já pago (R$)<input inputMode="decimal" value={paid} onChange={event => setPaid(event.target.value)} placeholder="0,00" /></label>
          <label>Forma de pagamento<select value={method} onChange={event => setMethod(event.target.value as PaymentMethod)}>
            <option value="PIX">Pix</option><option value="CARTAO">Cartão</option><option value="DINHEIRO">Dinheiro</option></select></label>
          <label className="rental-wide">Motivo<select value={reason} onChange={event => setReason(event.target.value as ManualReason)}>
            {(Object.keys(manualReasonLabels) as ManualReason[]).map(key => <option key={key} value={key}>{manualReasonLabels[key]}</option>)}</select></label>
          {totalCents > 0 && <p className={`rental-balance rental-wide ${dueCents > 0 ? 'due' : 'paid'}`}>
            Total {currency(totalCents)} • {dueCents > 0 ? `falta receber ${currency(dueCents)}` : 'quitado'}</p>}
        </fieldset>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="button primary" disabled={saving}><CalendarPlus size={17} /> {saving ? 'Salvando...' : 'Salvar no calendário'}</button></div>
      </form>
    </section>
  </div>
}
