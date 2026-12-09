/**
 * Janela de Cadastro Incorporado da Meta (Facebook Login for Business) para conectar o WhatsApp da locadora. O SDK da
 * Meta só carrega quando o administrador abre o cartão do WhatsApp; nada daqui guarda token: o código vai direto para o
 * backend, que troca pelo token.
 */
type FacebookSdk = {
  init: (options: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }) => void
  login: (callback: (response: { authResponse?: { code?: string } | null; status?: string }) => void,
    options: Record<string, unknown>) => void
}

declare global {
  interface Window { FB?: FacebookSdk; fbAsyncInit?: () => void }
}

const SDK_URL = 'https://connect.facebook.net/pt_BR/sdk.js'
let sdk: Promise<FacebookSdk> | null = null

/** Carrega o SDK uma vez só (fica pronto antes do clique, para a janela não ser bloqueada pelo navegador). */
export function loadMetaSdk(): Promise<FacebookSdk> {
  if (window.FB) return Promise.resolve(window.FB)
  if (sdk) return sdk
  sdk = new Promise<FacebookSdk>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SDK_URL
    script.async = true
    script.defer = true
    script.crossOrigin = 'anonymous'
    script.onload = () => window.FB ? resolve(window.FB) : reject(new Error('SDK da Meta indisponível'))
    script.onerror = () => {
      sdk = null
      reject(new Error('Não foi possível abrir a janela da Meta. Confira a internet e tente de novo.'))
    }
    document.body.appendChild(script)
  })
  return sdk
}

export type SignupResult = {
  code: string; wabaId: string; phoneNumberId: string; businessId: string
  event: 'FINISH' | 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
}

type SessionInfo = Omit<SignupResult, 'code'>

/** Lê a mensagem que a janela da Meta manda ao terminar: conta (waba), número e se veio do app WhatsApp Business. */
function sessionInfo(event: MessageEvent): SessionInfo | 'cancel' | null {
  if (typeof event.origin !== 'string' || !/^https:\/\/([a-z0-9-]+\.)*facebook\.com$/.test(event.origin)) return null
  let data: unknown = event.data
  if (typeof data === 'string') {
    try { data = JSON.parse(data) } catch { return null }
  }
  if (!data || typeof data !== 'object') return null
  const message = data as { type?: string; event?: string; data?: Record<string, unknown> }
  if (message.type !== 'WA_EMBEDDED_SIGNUP') return null
  if (message.event === 'CANCEL' || message.event === 'ERROR') return 'cancel'
  if (message.event !== 'FINISH' && message.event !== 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') return null
  const info = message.data ?? {}
  const accounts = Array.isArray(info.messaging_account_ids) ? info.messaging_account_ids : []
  const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  return {
    event: message.event,
    wabaId: text(info.waba_id) || text(accounts[0]),
    phoneNumberId: text(info.phone_number_id),
    businessId: text(info.business_id),
  }
}

/**
 * Abre a janela da Meta já com a Coexistência ligada (o número do app WhatsApp Business do celular continua lá).
 * Resolve com o código e os ids, ou null se a pessoa fechar a janela.
 */
export function openMetaSignup(fb: FacebookSdk, options: { appId: string; configId: string; graphApiVersion: string }):
  Promise<SignupResult | null> {
  fb.init({ appId: options.appId, autoLogAppEvents: false, xfbml: false, version: options.graphApiVersion })
  return new Promise(resolve => {
    let info: SessionInfo | null = null
    let code: string | null = null
    let settled = false
    const finish = (result: SignupResult | null) => {
      if (settled) return
      settled = true
      window.removeEventListener('message', onMessage)
      resolve(result)
    }
    const tryFinish = () => {
      if (code && info?.wabaId) finish({ code, ...info })
    }
    const onMessage = (event: MessageEvent) => {
      const result = sessionInfo(event)
      if (result === 'cancel') return finish(null)
      if (result) {
        info = result
        tryFinish()
      }
    }
    window.addEventListener('message', onMessage)
    // O callback do SDK não pode ser async.
    fb.login(response => {
      code = response.authResponse?.code ?? null
      if (!code) return finish(null)
      tryFinish()
      // A mensagem com os ids pode chegar logo depois do código; sem ela em 15 s, não dá para concluir.
      window.setTimeout(() => finish(null), 15000)
    }, {
      config_id: options.configId,
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
    })
  })
}
