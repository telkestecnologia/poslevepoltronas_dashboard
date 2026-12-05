import { moneyPreview, parseMoney } from '../utils/money'
import './money-preview.css'

/** Embaixo do campo de valor: "= R$ 70,50" (o que será gravado) ou o aviso de valor inválido. */
export function MoneyPreview({ value }: { value: string }) {
  const text = moneyPreview(value)
  if (!text) return null
  const invalid = parseMoney(value) === null
  return <small className={`money-preview${invalid ? ' invalid' : ''}`} aria-live="polite">{text}</small>
}
