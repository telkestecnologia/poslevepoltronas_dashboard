import { useState } from 'react'
import type { ConversationMessage } from '../../api'

type Attachment = NonNullable<ConversationMessage['attachments']>[number]

/**
 * Anexo da conversa. O backend assina um link novo a cada consulta (5 s): a mídia fica com o primeiro, senão a foto
 * recarrega e a rolagem pula. Se ele vencer (5 min) antes de carregar, usa o atual.
 */
export function MessageAttachment({ file }: { file: Attachment }) {
  const [src, setSrc] = useState(file.url)
  const renew = () => setSrc(file.url)
  if (file.kind === 'IMAGE') return <a className="wa-photo" href={file.url} target="_blank" rel="noopener noreferrer">
    <img src={src} alt={file.filename} loading="lazy" onError={renew} /></a>
  if (file.kind === 'VIDEO') return <video className="wa-video" src={src} controls preload="metadata" onError={renew} />
  if (file.kind === 'AUDIO') return <audio className="wa-audio" src={src} controls preload="metadata" onError={renew} />
  return <a className="wa-file" href={file.url} target="_blank" rel="noopener noreferrer">📄 {file.filename}</a>
}
