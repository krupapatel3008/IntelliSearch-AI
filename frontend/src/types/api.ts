export interface HealthResponse {
  status: string
  service: string
  version: string
  environment: string
  timestamp: string
}

export type OllamaHealthStatus =
  | 'connected'
  | 'model_missing'
  | 'server_unreachable'
  | 'error'

export interface OllamaHealthResponse {
  status: OllamaHealthStatus
  provider: 'ollama'
  model: string
  reachable: boolean
  model_available: boolean
  can_generate: boolean
  available_models: string[]
  message: string
}

export interface OllamaModelsResponse {
  models: string[]
  default_model: string
}

export interface WebSearchHealthResponse {
  provider: string
  configured: boolean
  message: string
}
