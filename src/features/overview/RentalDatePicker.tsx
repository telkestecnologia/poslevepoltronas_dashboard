import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'

type Props = { date: string; onChange: (date: string) => void; label?: string; minDate?: string; maxDate?: string }

function parts(iso: string) {
  const [year, month, day] = iso.split('-').map(Number)
  return { year, month, day }
}

function isoDate(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

type CalendarProps = {
  /** Elemento em que o calendário encosta; tocar nele não conta como "fora". */
  anchor: RefObject<HTMLElement | null>
  /** Data marcada (AAAA-MM-DD); vazia quando ainda não há data. */
  date: string
  label: string
  minDate?: string
  maxDate?: string
  onChoose: (date: string) => void
  /** byKeyboard: fechou com Esc, e o foco volta para o campo. */
  onClose: (byKeyboard: boolean) => void
}

/** Calendário em português, usado pelo seletor (RentalDatePicker) e pelo campo digitável (DateField). */
export function CalendarPopover({ anchor, date, label, minDate, maxDate, onChoose, onClose }: CalendarProps) {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' })
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const shown = parts(date || (minDate && minDate > today ? minDate : today))
    return new Date(shown.year, shown.month - 1, 1)
  })
  const focusDay = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })

  // O calendário abre por cima de tudo (fora do cartão ou da janela que o cortava), encostado no botão e sempre
  // inteiro na tela: sem passar da borda nem ficar sob o menu lateral; sem espaço embaixo, abre para cima.
  useLayoutEffect(() => {
    const calendar = popover.current
    if (!calendar) return
    const fit = () => {
      const button = anchor.current?.getBoundingClientRect()
      if (!button) return
      const area = anchor.current?.closest('.main-area')?.getBoundingClientRect()
      const minLeft = Math.max(area?.left ?? 0, 0) + 8
      const maxRight = Math.min(area?.right ?? window.innerWidth, window.innerWidth) - 8
      const width = calendar.offsetWidth
      const height = calendar.offsetHeight
      const left = Math.max(minLeft, Math.min(button.right - width, maxRight - width))
      const below = button.bottom + 8
      const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, button.top - 8 - height)
      calendar.style.left = `${left}px`
      calendar.style.top = `${top}px`
    }
    fit()
    window.addEventListener('resize', fit)
    window.addEventListener('scroll', fit, true)
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('scroll', fit, true)
    }
  }, [anchor, visibleMonth])

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!anchor.current?.contains(target) && !popover.current?.contains(target)) close.current(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current(true)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    focusDay.current?.focus()
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [anchor])

  const year = visibleMonth.getFullYear()
  const month = visibleMonth.getMonth()
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7
  const days = new Date(year, month + 1, 0).getDate()
  const cells = Array.from({ length: firstWeekday + days }, (_, index) =>
    index < firstWeekday ? null : index - firstWeekday + 1)

  return createPortal(
    <div className="overview-rentals-calendar" ref={popover} role="dialog" aria-label={`Escolher ${label.toLowerCase()}`}
      style={{ position: 'fixed', right: 'auto', top: 0, left: 0, zIndex: 1000 }}>
      <div className="overview-rentals-calendar-header">
        <button type="button" aria-label="Mês anterior"
          onClick={() => setVisibleMonth(new Date(year, month - 1, 1))}>
          <ChevronLeft size={18} />
        </button>
        <strong>{new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(visibleMonth)}</strong>
        <button type="button" aria-label="Próximo mês"
          onClick={() => setVisibleMonth(new Date(year, month + 1, 1))}>
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="overview-rentals-calendar-grid">
        {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(weekday =>
          <span className="overview-rentals-weekday" key={weekday}>{weekday}</span>)}
        {cells.map((day, index) => {
          if (day === null) return <span key={`blank-${index}`} />
          const value = isoDate(year, month + 1, day)
          const isSelected = value === date
          return <button type="button" key={value} ref={value === (date || today) ? focusDay : undefined}
            className={isSelected ? 'selected' : ''} aria-pressed={isSelected}
            aria-current={value === today ? 'date' : undefined}
            disabled={(minDate !== undefined && value < minDate) || (maxDate !== undefined && value > maxDate)}
            aria-label={new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full' })
              .format(new Date(year, month, day, 12))}
            onClick={() => onChoose(value)}>{day}</button>
        })}
      </div>
      <button type="button" className="overview-rentals-calendar-today"
        disabled={(minDate !== undefined && today < minDate) || (maxDate !== undefined && today > maxDate)}
        onClick={() => onChoose(today)}>Ir para hoje</button>
    </div>, document.body
  )
}

export function RentalDatePicker({ date, onChange, label = 'Data do aluguel', minDate, maxDate }: Props) {
  const id = useId()
  const selected = parts(date)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const displayDate = new Intl.DateTimeFormat('pt-BR').format(
    new Date(selected.year, selected.month - 1, selected.day, 12))

  return (
    <div className="overview-rentals-date">
      <span id={`${id}-label`}>{label}</span>
      <button type="button" className="overview-rentals-date-trigger" ref={trigger}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(value => !value)}>
        <CalendarDays size={16} aria-hidden="true" />
        <span id={`${id}-value`}>{displayDate}</span>
      </button>
      {open && <CalendarPopover anchor={trigger} date={date} label={label} minDate={minDate} maxDate={maxDate}
        onChoose={next => { onChange(next); setOpen(false); trigger.current?.focus() }}
        onClose={byKeyboard => { setOpen(false); if (byKeyboard) trigger.current?.focus() }} />}
    </div>
  )
}
