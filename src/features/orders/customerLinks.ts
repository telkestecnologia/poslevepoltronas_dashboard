import { api, ApiError, type Conversation, type Order, type OrderRenewal } from '../../api'
import { currency, dateLabel } from '../../data/orders'
import { brazilPhoneDigits } from '../../utils/phone'

/** Links da cliente do pedido manual e a mensagem pronta com eles. */
export type CustomerLinks = { contractUrl: string | null; paymentUrl: string | null; text: string; notice: string }

export const missingCents = (order: Order) => order.totalCents - (order.totalPaidCents ?? 0)
/** Pedido manual que ainda espera a cliente: assinar o contrato ou pagar. */
export const awaitsCustomer = (order: Order) => order.source === 'MANUAL'
  && (order.status === 'PENDING_CONTRACT' || order.status === 'PENDING_PAYMENT')

/** Mensagem única: o contrato primeiro e o pagamento depois (a página só deixa pagar com o contrato aceito). */
export function linksMessage(order: Order, contractUrl: string | null, paymentUrl: string | null) {
  const hello = `Olá, ${order.customerName.trim().split(/\s+/)[0] ?? ''}!`
  const amount = currency(missingCents(order))
  if (contractUrl && paymentUrl) return `${hello} Falta pouco para concluir a locação da sua poltrona Pós Leve. São dois passos:\n\n`
    + `*1. Contrato:* leia até o final e toque em "Aceito".\n${contractUrl}\n\n`
    + `*2. Pagamento de ${amount}:* depois de aceitar o contrato, pague por Pix ou cartão.\n${paymentUrl}`
  if (contractUrl) return `${hello} Aqui está o contrato da locação da sua poltrona Pós Leve. É só ler até o final e tocar em "Aceito": ${contractUrl}`
  return paymentUrl ? `${hello} Aqui está o link para o pagamento de ${amount} da sua poltrona Pós Leve, por Pix ou cartão: ${paymentUrl}` : ''
}

const result = (order: Order, contractUrl: string | null, paymentUrl: string | null, notice = ''): CustomerLinks =>
  ({ contractUrl, paymentUrl, notice, text: linksMessage(order, contractUrl, paymentUrl) })

/**
 * Gera os dois links. Repetir devolve os mesmos; só muda o do contrato, se os dados do pedido mudaram (o antigo deixa de
 * valer). Filial sem pagamento online: vai só o contrato, com o aviso.
 */
export async function prepareCustomerLinks(credentials: string, order: Order): Promise<CustomerLinks> {
  const contractUrl = order.status === 'PENDING_CONTRACT' ? (await api.prepareContractLink(credentials, order.id)).url : null
  if (missingCents(order) <= 0) return result(order, contractUrl, null)
  try {
    return result(order, contractUrl, (await api.preparePaymentLink(credentials, order.id)).url)
  } catch (cause) {
    if (!contractUrl || !(cause instanceof ApiError) || cause.status !== 409) throw cause
    return result(order, contractUrl, null, cause.message)
  }
}

/** Links que já existem, sem gerar nada; null se falta algum. */
export async function existingCustomerLinks(credentials: string, order: Order): Promise<CustomerLinks | null> {
  const needsContract = order.status === 'PENDING_CONTRACT'
  const needsPayment = missingCents(order) > 0
  const [contract, payment] = await Promise.all([
    needsContract ? api.contractLink(credentials, order.id) : null, needsPayment ? api.paymentLink(credentials, order.id) : null])
  if ((needsContract && !contract?.url) || (needsPayment && !payment?.url)) return null
  return result(order, contract?.url ?? null, payment?.url ?? null)
}

/** Mensagem do novo contrato (pedido já confirmado que mudou), com o pagamento do que falta junto. */
export function renewalLinks(order: Order, renewal: OrderRenewal): CustomerLinks {
  const { contractUrl, paymentUrl } = renewal
  const amount = currency(renewal.missingCents)
  const hello = `Olá, ${order.customerName.trim().split(/\s+/)[0] ?? ''}!`
  const updated = `${hello} Atualizamos a locação da sua poltrona Pós Leve: de ${dateLabel(renewal.start)} a ${dateLabel(renewal.end)}, `
    + `total de ${currency(renewal.totalCents)}.`
  const text = contractUrl && paymentUrl ? `${updated} São dois passos:\n\n`
      + `*1. Novo contrato:* leia até o final e toque em "Aceito".\n${contractUrl}\n\n`
      + `*2. Pagamento de ${amount}:* depois de aceitar o contrato, pague por Pix ou cartão.\n${paymentUrl}`
    : contractUrl ? `${updated} Aqui está o novo contrato. É só ler até o final e tocar em "Aceito": ${contractUrl}`
      : paymentUrl ? `${hello} Recebemos o aceite do novo contrato da sua poltrona Pós Leve. Falta só o pagamento de ${amount}, por Pix ou cartão: ${paymentUrl}` : ''
  return { contractUrl, paymentUrl, text, notice: renewal.missingCents > 0 && !paymentUrl
    ? `Faltam ${amount}, mas esta filial não recebe pagamento pelo link: combine o pagamento com a cliente.` : '' }
}

/** Mesmo celular, com ou sem o 55 e o 9. */
export const samePhone = (first?: string | null, second?: string | null) =>
  !!first && !!second && brazilPhoneDigits(first) === brazilPhoneDigits(second)

/** Conversa do WhatsApp com o celular do pedido: a de origem do cadastro ou uma das mais recentes, se houver. */
export async function conversationOf(credentials: string, order: Order, originId?: string) {
  const matches = (item: Conversation) => item.channel === 'WHATSAPP' && samePhone(item.customerPhone, order.customerPhone)
  const origin = originId ? await api.conversation(credentials, originId).catch(() => null) : null
  if (origin && matches(origin)) return origin
  return (await api.conversations(credentials)).items.find(matches) ?? null
}

/** Pedidos manuais desta cliente que esperam o contrato ou o pagamento. */
export async function pendingOrdersOf(credentials: string, phone: string) {
  const page = await api.orderPage(credentials, { search: brazilPhoneDigits(phone).slice(-8), source: 'MANUAL',
    statuses: ['PENDING_CONTRACT', 'PENDING_PAYMENT'], summary: false }, 0, 10)
  return page.items.filter(order => awaitsCustomer(order) && samePhone(order.customerPhone, phone))
}
