import { Check } from 'lucide-react'
import './calendar-color.css'

/** Cores que a equipe pode escolher para a barra do pedido na Ocupação (as da agenda do celular). */
export const CALENDAR_COLORS = [
  { value: '#3fc79a', name: 'Verde jade' }, { value: '#5b9bd5', name: 'Azul' }, { value: '#7986cb', name: 'Lavanda' },
  { value: '#a48fd3', name: 'Lilás' }, { value: '#8e24aa', name: 'Uva' }, { value: '#e67c73', name: 'Flamingo' },
  { value: '#ef5350', name: 'Vermelho' }, { value: '#f4a261', name: 'Laranja' }, { value: '#e4c441', name: 'Banana' },
  { value: '#7cb342', name: 'Manjericão' }, { value: '#009688', name: 'Pavão' }, { value: '#a79b8e', name: 'Grafite' },
]

/**
 * Escolha da cor da barra na Ocupação das poltronas. "Automática" (valor vazio) segue a situação: alugada, com massagem,
 * falta pagar ou data a confirmar.
 */
export function CalendarColorPicker({ value, onChange, disabled }: { value: string; onChange: (color: string) => void; disabled?: boolean }) {
  return <div className="cc-picker" role="radiogroup" aria-label="Cor na Ocupação das poltronas">
    <button type="button" role="radio" aria-checked={!value} disabled={disabled} className={`cc-auto${!value ? ' on' : ''}`}
      onClick={() => onChange('')}>Automática</button>
    {CALENDAR_COLORS.map(color => <button type="button" key={color.value} role="radio" aria-checked={value === color.value}
      aria-label={color.name} title={color.name} disabled={disabled} className={`cc-swatch${value === color.value ? ' on' : ''}`}
      style={{ background: color.value }} onClick={() => onChange(color.value)}>{value === color.value && <Check size={14} />}</button>)}
  </div>
}
