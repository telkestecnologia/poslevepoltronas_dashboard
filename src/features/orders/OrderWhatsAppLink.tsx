import type { MouseEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { api } from '../../api'
import { go } from '../../router'
import { brazilPhoneDigits } from '../../utils/phone'

/**
 * Conversa de WhatsApp do cliente no atendimento, pelo telefone do pedido. Null enquanto procura ou se o cliente
 * ainda não conversou com a Isa pelo WhatsApp.
 */
export function useCustomerConversationId(credentials: string, phone: string | null | undefined) {
  const [found, setFound] = useState<{ phone: string; id: string } | null>(null)
  useEffect(() => {
    if (!phone) return
    let active = true
    api.conversationByPhone(credentials, phone)
      .then(conversation => { if (active) setFound({ phone, id: conversation.id }) })
      .catch(() => { if (active) setFound(null) })
    return () => { active = false }
  }, [credentials, phone])
  return found && found.phone === phone ? found.id : null
}

type Props = { phone: string; conversationId: string | null; className: string; children: ReactNode }

/**
 * Botão WhatsApp do pedido: com conversa no atendimento, abre ela aqui no painel (Ctrl+clique abre em outra aba);
 * sem conversa, abre o WhatsApp Web como antes.
 */
export function OrderWhatsAppLink({ phone, conversationId, className, children }: Props) {
  if (!conversationId) {
    return <a className={className} href={`https://wa.me/55${brazilPhoneDigits(phone)}`} target="_blank" rel="noopener noreferrer">{children}</a>
  }
  const path = `/conversas/${encodeURIComponent(conversationId)}`
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    go(path)
  }
  return <a className={className} href={path} onClick={open} title="Abrir a conversa no atendimento">{children}</a>
}
