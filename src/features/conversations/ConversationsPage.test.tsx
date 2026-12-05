// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, ConversationAnalysis, ConversationMessage } from '../../api'

/**
 * Regressão do Atendimento: uma resposta atrasada de outra conversa não pode trocar a conversa aberta, e nada do
 * atendente (texto, citação) pode ir para o cliente errado.
 */

const mocks = vi.hoisted(() => ({
  conversations: vi.fn(),
  conversation: vi.fn(),
  conversationMessages: vi.fn(),
  replyConversation: vi.fn(),
  conversationAnalysis: vi.fn(),
  setConversationState: vi.fn(),
  sendConversationAttachment: vi.fn(),
}))

vi.mock('../../api', () => ({
  api: {
    conversations: mocks.conversations,
    conversation: mocks.conversation,
    conversationMessages: mocks.conversationMessages,
    replyConversation: mocks.replyConversation,
    conversationAnalysis: mocks.conversationAnalysis,
    setConversationState: mocks.setConversationState,
  },
  sendConversationAttachment: mocks.sendConversationAttachment,
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message) }
  },
}))
vi.mock('../leads/LeadOriginChip', () => ({ LeadOriginChip: () => null }))
vi.mock('./VoiceRecorder', () => ({ VoiceRecorder: () => null }))
vi.mock('../../router', () => ({ go: vi.fn() }))

import { ConversationsPage } from './ConversationsPage'

const NOW = '2026-12-05T12:00:00Z'

function conversation(id: string, customerName: string): Conversation {
  return {
    id, channel: 'WHATSAPP', state: 'HUMAN', startedAt: NOW, lastMessageAt: NOW, lastMessagePreview: '', lastMessageRole: 'CUSTOMER',
    messageCount: 1, needsAttention: false, staffName: 'Equipe', customerName, customerPhone: null, windowOpen: true, stage: null,
  } as Conversation
}

function message(id: string, content: string): ConversationMessage {
  return { id, role: 'CUSTOMER', content, status: null, staffName: null, createdAt: NOW } as ConversationMessage
}

const ANA = conversation('A', 'Ana')
const BRUNO = conversation('B', 'Bruno')
const MESSAGES: Record<string, ConversationMessage[]> = {
  A: [message('a1', 'Meu CPF é 123 e moro na rua da Ana')],
  B: [message('b1', 'Oi, sou o Bruno')],
}
const DETAILS: Record<string, Conversation> = { A: ANA, B: BRUNO }

/** Promessa que o teste resolve na hora que quiser (simula a rede lenta). */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

const title = () => document.querySelector('.wa-chat-title')?.textContent ?? ''

function renderPage(selectedId: string | null) {
  const view = render(<ConversationsPage credentials="cred" selectedId={selectedId} onSelect={() => {}} />)
  return { ...view, open: (id: string | null) => view.rerender(<ConversationsPage credentials="cred" selectedId={id} onSelect={() => {}} />) }
}

async function typeAndSend(text: string) {
  fireEvent.change(screen.getByLabelText('Mensagem'), { target: { value: text } })
  await act(async () => { fireEvent.click(screen.getByLabelText('Enviar mensagem')) })
}

beforeEach(() => {
  Element.prototype.scrollTo = () => {}
  mocks.conversations.mockResolvedValue({ items: [ANA, BRUNO], total: 2, page: 0, size: 50, whatsApp: 'OK' })
  mocks.conversation.mockImplementation((_: string, id: string) => Promise.resolve(DETAILS[id]))
  mocks.conversationMessages.mockImplementation((_: string, id: string) => Promise.resolve(MESSAGES[id]))
  mocks.replyConversation.mockImplementation((_: string, id: string, content: string) =>
    Promise.resolve({ ...message(`${id}-sent`, content), role: 'STAFF' }))
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Atendimento: conversa certa', () => {
  it('a busca atrasada da conversa anterior não troca a conversa aberta', async () => {
    const slowAna = deferred<Conversation>()
    mocks.conversation.mockImplementation((_: string, id: string) => id === 'A' ? slowAna.promise : Promise.resolve(DETAILS[id]))
    const page = renderPage('A')

    page.open('B')
    await waitFor(() => expect(title()).toContain('Bruno'))
    await act(async () => { slowAna.resolve(ANA) })

    expect(title()).toContain('Bruno')
    expect(screen.getByText('Oi, sou o Bruno')).toBeTruthy()
    expect(screen.queryByText('Meu CPF é 123 e moro na rua da Ana')).toBeNull()
  })

  it('depois da corrida, a mensagem digitada vai para a conversa da URL', async () => {
    const slowAna = deferred<Conversation>()
    mocks.conversation.mockImplementation((_: string, id: string) => id === 'A' ? slowAna.promise : Promise.resolve(DETAILS[id]))
    const page = renderPage('A')
    page.open('B')
    await waitFor(() => expect(title()).toContain('Bruno'))
    await act(async () => { slowAna.resolve(ANA) })

    await typeAndSend('Sua poltrona chega amanhã')

    expect(mocks.replyConversation).toHaveBeenCalledTimes(1)
    expect(mocks.replyConversation).toHaveBeenCalledWith('cred', 'B', 'Sua poltrona chega amanhã')
  })

  it('a mensagem citada de uma conversa não vai junto para a próxima', async () => {
    const page = renderPage('A')
    fireEvent.click(await screen.findByText('Meu CPF é 123 e moro na rua da Ana'))
    expect(screen.getByText('Respondendo a')).toBeTruthy()

    page.open('B')
    await waitFor(() => expect(title()).toContain('Bruno'))
    expect(screen.queryByText('Respondendo a')).toBeNull()

    await typeAndSend('Olá')
    expect(mocks.replyConversation).toHaveBeenCalledWith('cred', 'B', 'Olá')
  })

  it('envio que termina depois da troca não recarrega a conversa anterior por cima', async () => {
    const slowReply = deferred<ConversationMessage>()
    mocks.replyConversation.mockImplementation(() => slowReply.promise)
    const page = renderPage('A')
    await waitFor(() => expect(title()).toContain('Ana'))
    await typeAndSend('Oi Ana')

    page.open('B')
    await waitFor(() => expect(title()).toContain('Bruno'))
    const loadsBefore = mocks.conversation.mock.calls.filter(([, id]) => id === 'A').length
    await act(async () => { slowReply.resolve({ ...message('a-sent', 'Oi Ana'), role: 'STAFF' } as ConversationMessage) })

    expect(title()).toContain('Bruno')
    expect(mocks.conversation.mock.calls.filter(([, id]) => id === 'A').length).toBe(loadsBefore)
    expect(mocks.replyConversation).toHaveBeenCalledWith('cred', 'A', 'Oi Ana')
  })

  it('o resumo da IA de uma conversa não aparece na tela de outra', async () => {
    const slowAnalysis = deferred<ConversationAnalysis>()
    mocks.conversationAnalysis.mockImplementation(() => slowAnalysis.promise)
    const page = renderPage('A')
    await waitFor(() => expect(title()).toContain('Ana'))
    fireEvent.click(document.querySelector('.wa-state-link') as HTMLElement)

    page.open('B')
    await waitFor(() => expect(title()).toContain('Bruno'))
    await act(async () => {
      slowAnalysis.resolve({ summary: 'Resumo da Ana', customer: '', service: '', attention: '', suggestion: '', generatedAt: NOW })
    })

    expect(screen.queryByText('Resumo da Ana')).toBeNull()
  })
})
