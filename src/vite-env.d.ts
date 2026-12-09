/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Commit publicado (definido no workflow de deploy); agrupa os erros por versão. */
  readonly VITE_RELEASE?: string
}
