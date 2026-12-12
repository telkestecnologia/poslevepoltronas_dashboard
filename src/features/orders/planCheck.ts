import type { PricingPlan } from '../../api'
import { currency } from '../../data/orders'

/** Opção da ficha da venda para locação fora dos planos (não confere dias nem preço). */
export const OTHER_PERIOD = 'Outro período'

/** "Conforto Plus (20 dias)": o texto gravado em Plano escolhido. */
export const planLabel = (plan: PricingPlan) => `${plan.name} (${plan.days} dias)`

/** Dias de um plano pelo texto gravado; também lê planos antigos que já não estão no cadastro de preços. */
export function planDays(label: string | null | undefined): number | null {
  const match = label?.match(/\((\d+)\s*dias?\)/i)
  return match ? Number(match[1]) : null
}

/** Plano do cadastro de preços com esse texto (ou null para "Outro período" e planos antigos). */
export const findPlan = (plans: PricingPlan[], label: string | null | undefined) =>
  plans.find(plan => planLabel(plan) === label) ?? null

const toUtc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))

/** Dias da locação, como no contrato: o dia da entrega não conta (21/11 a 11/12 = 20 dias). */
export function rentalDays(start: string, end: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) return null
  return Math.round((toUtc(end) - toUtc(start)) / 86_400_000)
}

/** Data AAAA-MM-DD somada de alguns dias. */
export function addDays(iso: string, days: number): string {
  return new Date(toUtc(iso) + days * 86_400_000).toISOString().slice(0, 10)
}

const daysText = (days: number) => `${days} ${days === 1 ? 'dia' : 'dias'}`

/** O período não bate com os dias do plano escolhido. Vazio quando bate, sem plano ou "Outro período". */
export function periodWarning(plan: string | null | undefined, start: string, end: string): string {
  const expected = planDays(plan)
  const days = rentalDays(start, end)
  if (expected == null || days == null || days === expected) return ''
  return `O período tem ${daysText(days)}, mas o plano ${plan!.replace(/\s*\([^)]*\)/, '')} é de ${daysText(expected)}. `
    + `Confira o dia da retirada (seria ${dayMonth(addDays(start, expected))}) ou escolha “${OTHER_PERIOD}”.`
}

/**
 * O aluguel não bate com o preço do plano no cadastro de preços. Com desconto marcado, só avisa se o aluguel passar do
 * preço do plano. Aluguel zerado (cortesia, só frete) não é conferido.
 */
export function priceWarning(plans: PricingPlan[], plan: string | null | undefined, rentalCents: number, discount: boolean | null): string {
  const found = findPlan(plans, plan)
  if (!found || rentalCents <= 0 || rentalCents === found.priceCents) return ''
  if (discount && rentalCents < found.priceCents) return ''
  return `O aluguel é ${currency(rentalCents)}, mas o plano ${found.name} custa ${currency(found.priceCents)}. `
    + (rentalCents < found.priceCents ? 'Se teve desconto, marque em “Teve desconto?”; se não, confira o plano ou o valor.' : 'Confira o plano ou o valor.')
}

const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
