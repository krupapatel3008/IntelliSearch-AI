export type ThemePreference = 'light' | 'dark' | 'system'
export type LlmProvider = 'openai' | 'openai-compatible' | 'ollama'
export type ChatMode = 'chat' | 'documents' | 'web'

export interface UserSettings {
  theme: ThemePreference
  provider: LlmProvider
  model: string
  chunkSize: number
  chunkOverlap: number
  topK: number
  chatMode: ChatMode
}

export const PROVIDER_LABELS: Record<LlmProvider, string> = {
  ollama: 'Ollama (Local AI)',
  openai: 'OpenAI',
  'openai-compatible': 'OpenAI-compatible API',
}

export const MODEL_SUGGESTIONS: Record<LlmProvider, string[]> = {
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
  'openai-compatible': ['gpt-4o-mini', 'llama-3.3-70b-versatile', 'mistral-small-latest'],
  ollama: ['llama3.2', 'qwen2.5', 'mistral'],
}
