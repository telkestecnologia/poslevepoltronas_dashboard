/** Maior valor aceito em centavos (cabe num int do backend): R$ 21.474.836,47. */
export const MAX_CENTS = 2147483647

/**
 * Valor digitado em reais → centavos; null se não der para ler sem chutar. Única regra de dinheiro do painel.
 *
 * Aceita vírgula ou ponto como decimal ("70,50", "70.50"), milhar com ponto ou vírgula ("1.200,00", "1,200.00") e "R$".
 * Com os dois separadores, o último é o decimal. Só ponto seguido de grupos de 3 dígitos ("1.200", "12.500.000") é milhar,
 * como se escreve no Brasil; "70.5" e "70.50" são decimais. Recusa mais de 2 casas ("70,505"), letras, sinal e milhar
 * mal agrupado ("1.20.0"). Antes o ponto era apagado e "70.50" virava R$ 7.050,00.
 */
export function parseMoney(text: string): number | null {
  const input = text.trim().replace(/^R\$/i, '').replace(/\s/g, '')
  if (!/^\d[\d.,]*$/.test(input)) return null
  const lastComma = input.lastIndexOf(',')
  const lastDot = input.lastIndexOf('.')
  let integer = input
  let decimals: string | null = null // null: sem parte decimal
  if (lastComma >= 0 && lastDot >= 0) {
    // Os dois separadores: o último é o decimal e o outro só pode agrupar milhares.
    const commaIsDecimal = lastComma > lastDot
    const decimalAt = commaIsDecimal ? lastComma : lastDot
    const grouped = input.slice(0, decimalAt)
    const thousands = commaIsDecimal ? /^\d{1,3}(\.\d{3})*$/ : /^\d{1,3}(,\d{3})*$/
    if (!thousands.test(grouped)) return null
    integer = grouped.replace(/[.,]/g, '')
    decimals = input.slice(decimalAt + 1)
  } else if (lastDot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(input)) {
    integer = input.replace(/\./g, '') // "1.200" e "12.500.000": milhar
  } else if (lastComma >= 0 || lastDot >= 0) {
    const separator = lastComma >= 0 ? ',' : '.'
    const at = Math.max(lastComma, lastDot)
    if (input.indexOf(separator) !== at) return null // "1,2,3" ou "1.20.0"
    integer = input.slice(0, at)
    decimals = input.slice(at + 1)
  }
  if (!/^\d+$/.test(integer) || (decimals !== null && !/^\d{1,2}$/.test(decimals))) return null
  const cents = Number(integer) * 100 + Number((decimals ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents <= MAX_CENTS ? cents : null
}

/** Campo de valor opcional: vazio vale 0; null se foi preenchido com algo que parseMoney não lê. */
export function moneyOrZero(text: string): number | null {
  return text.trim() ? parseMoney(text) : 0
}

/** Mensagem curta para quando parseMoney não consegue ler o valor. */
export const INVALID_MONEY = 'Valor inválido. Use, por exemplo, 70,50 ou 1.200,00.'

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

/** Prévia do que será gravado ("= R$ 70,50"), ou o aviso de valor inválido; vazio enquanto o campo está vazio. */
export function moneyPreview(text: string): string {
  if (!text.trim()) return ''
  const cents = parseMoney(text)
  return cents === null ? INVALID_MONEY : `= ${brl.format(cents / 100)}`
}

/** Hoje no fuso da Pós Leve (AAAA-MM-DD). */
export const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' })
