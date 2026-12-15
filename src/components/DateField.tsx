import { useEffect, useRef, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { CalendarPopover } from '../features/overview/RentalDatePicker'
import './date-field.css'

type Props = {
  /** AAAA-MM-DD, ou vazio. */
  value: string
  onChange: (value: string) => void
  /** Nome do campo, lido no calendário. */
  label: string
  min?: string
  max?: string
}

/** 2026-12-15 → 15/12/2026. */
const toText = (iso: string) => iso ? iso.split('-').reverse().join('/') : ''

/** 15/12/2026 → 2026-12-15; null se estiver incompleta ou não existir (31/02). */
function toIso(text: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text)
  if (!match) return null
  const [day, month, year] = match.slice(1).map(Number)
  const date = new Date(year, month - 1, day)
  const exists = year >= 2000 && year <= 2100 && date.getMonth() === month - 1 && date.getDate() === day
  return exists ? `${match[3]}-${match[2]}-${match[1]}` : null
}

/** Põe as barras enquanto digita; "5/1/" vira "05/01/". */
function mask(text: string) {
  const digits = text.replace(/^(\d)\//, '0$1/').replace(/^(\d{2})\/(\d)\//, '$1/0$2/').replace(/\D/g, '').slice(0, 8)
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/')
}

/**
 * Data sempre em dia/mês/ano. O campo de data do navegador segue o idioma do navegador (em inglês mostra mm/dd/yyyy),
 * não o do painel. Dá para digitar ou escolher no calendário.
 */
export function DateField({ value, onChange, label, min, max }: Props) {
  const [text, setText] = useState(() => toText(value))
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => { setText(toText(value)); setError('') }, [value])

  function problem(iso: string | null) {
    if (!iso) return 'Data inválida. Use dia/mês/ano.'
    if (min && iso < min) return `A data precisa ser a partir de ${toText(min)}.`
    if (max && iso > max) return `A data precisa ser até ${toText(max)}.`
    return ''
  }

  function type(next: string) {
    const masked = mask(next)
    const iso = toIso(masked)
    setText(masked)
    setError('')
    if (iso && iso !== value && !problem(iso)) onChange(iso)
  }

  /** Ao sair do campo, o que está escrito é sempre o que vale: data errada volta para a anterior, com o motivo. */
  function leave() {
    if (!text) { if (value) onChange(''); return }
    const found = problem(toIso(text))
    if (found) { setText(toText(value)); setError(found) }
  }

  return <span className="date-field">
    <span className="date-field-box" ref={root}><input type="text" inputMode="numeric" autoComplete="off" placeholder="dd/mm/aaaa" maxLength={10}
      value={text} aria-invalid={error ? true : undefined}
      onFocus={event => event.target.select()} onChange={event => type(event.target.value)} onBlur={leave} />
    <button type="button" ref={button} aria-label={`Abrir calendário: ${label}`} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(current => !current)}><CalendarDays size={18} aria-hidden="true" /></button></span>
    {error && <small role="alert">{error}</small>}
    {open && <CalendarPopover anchor={root} date={value} label={label} minDate={min} maxDate={max}
      onChoose={next => { onChange(next); setText(toText(next)); setError(''); setOpen(false); button.current?.focus() }}
      onClose={byKeyboard => { setOpen(false); if (byKeyboard) button.current?.focus() }} />}
  </span>
}
