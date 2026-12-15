import type {
  HealthResponse,
  OllamaHealthResponse,
  OllamaModelsResponse,
  WebSearchHealthResponse,
} from '../types/api'
import type {
  ChatMessage,
  Conversation,
  ConversationSummary,
} from '../types/chat'
import type { DocumentDetail, DocumentItem } from '../types/document'
import type {
  GraphQueryOptions,
  GraphRebuildJob,
  GraphStatusResponse,
  KnowledgeGraph,
} from '../types/graph'
import type { SemanticSearchResponse } from '../types/search'
import type { ChatMode } from '../types/settings'
import type {
  WebSourceCandidate,
  WebSourceSaveResponse,
} from '../types/web'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''
const REQUEST_TIMEOUT_MS = 8_000
const UPLOAD_TIMEOUT_MS = 120_000

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function extractErrorMessage(
  response: Response,
  path: string,
): Promise<string> {
  let message = `Request to ${path} failed with status ${response.status}`
  try {
    const body: unknown = await response.json()
    if (body && typeof body === 'object' && 'detail' in body) {
      const detail = (body as { detail: unknown }).detail
      message = typeof detail === 'string' ? detail : JSON.stringify(detail)
    }
  } catch {
    // Response body was not JSON; keep the default message.
  }
  return message
}

async function request<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const headers = new Headers(init?.headers)
    if (
      init?.body &&
      !(init.body instanceof FormData) &&
      !headers.has('Content-Type')
    ) {
      headers.set('Content-Type', 'application/json')
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new ApiError(await extractErrorMessage(response, path), response.status)
    }

    if (response.status === 204) {
      return undefined as T
    }
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('The backend did not respond in time.')
    }
    throw error
  } finally {
    window.clearTimeout(timeout)
  }
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health')
}

export function getOllamaHealth(
  model?: string,
): Promise<OllamaHealthResponse> {
  const query = model?.trim()
    ? `?model=${encodeURIComponent(model.trim())}`
    : ''
  return request<OllamaHealthResponse>(
    `/api/health/ollama${query}`,
    undefined,
    25_000,
  )
}

export function listOllamaModels(): Promise<OllamaModelsResponse> {
  return request<OllamaModelsResponse>('/api/ollama/models')
}

export function getWebSearchHealth(): Promise<WebSearchHealthResponse> {
  return request<WebSearchHealthResponse>('/api/health/web-search')
}

export function listConversations(): Promise<ConversationSummary[]> {
  return request<ConversationSummary[]>('/api/conversations')
}

export function createConversation(title?: string): Promise<Conversation> {
  const body = title ? { title } : {}
  return request<Conversation>('/api/conversations', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getConversation(conversationId: string): Promise<Conversation> {
  return request<Conversation>(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
  )
}

export function renameConversation(
  conversationId: string,
  title: string,
): Promise<Conversation> {
  return request<Conversation>(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    },
  )
}

export function deleteConversation(conversationId: string): Promise<void> {
  return request<void>(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    { method: 'DELETE' },
  )
}

export function listDocuments(): Promise<DocumentItem[]> {
  return request<DocumentItem[]>('/api/documents')
}

export interface UploadDocumentOptions {
  chunkSize?: number
  chunkOverlap?: number
}

export function uploadDocument(
  file: File,
  options: UploadDocumentOptions = {},
): Promise<DocumentItem> {
  const form = new FormData()
  form.append('file', file)
  if (options.chunkSize != null) {
    form.append('chunk_size', String(options.chunkSize))
  }
  if (options.chunkOverlap != null) {
    form.append('chunk_overlap', String(options.chunkOverlap))
  }
  return request<DocumentItem>(
    '/api/documents',
    { method: 'POST', body: form },
    UPLOAD_TIMEOUT_MS,
  )
}

export function deleteDocument(documentId: string): Promise<void> {
  return request<void>(`/api/documents/${encodeURIComponent(documentId)}`, {
    method: 'DELETE',
  })
}

export interface DocumentDetailOptions {
  limit?: number
  offset?: number
}

export function getDocumentDetail(
  documentId: string,
  options: DocumentDetailOptions = {},
): Promise<DocumentDetail> {
  const params = new URLSearchParams()
  if (options.limit != null) params.set('limit', String(options.limit))
  if (options.offset != null) params.set('offset', String(options.offset))
  const query = params.toString()
  return request<DocumentDetail>(
    `/api/documents/${encodeURIComponent(documentId)}/chunks${query ? `?${query}` : ''}`,
  )
}

export function documentFileUrl(documentId: string): string {
  return `${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/file`
}

export function getKnowledgeGraph(
  documentId?: string,
  options?: GraphQueryOptions,
): Promise<KnowledgeGraph> {
  const params = new URLSearchParams()
  if (documentId) params.set('document_id', documentId)
  if (options?.sourceType && options.sourceType !== 'all') {
    params.set('source_type', options.sourceType)
  }
  const queryText = options?.query?.trim()
  if (queryText) params.set('q', queryText)
  const query = params.toString()
  return request<KnowledgeGraph>(`/api/graph${query ? `?${query}` : ''}`)
}

export interface RebuildGraphOptions {
  documentId?: string
  force?: boolean
}

export function rebuildKnowledgeGraph(
  options: RebuildGraphOptions = {},
): Promise<GraphRebuildJob> {
  const body: Record<string, unknown> = { force: Boolean(options.force) }
  if (options.documentId) body.document_id = options.documentId
  return request<GraphRebuildJob>('/api/graph/rebuild', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getGraphStatus(): Promise<GraphStatusResponse> {
  return request<GraphStatusResponse>('/api/graph/status')
}

export function saveWebSources(
  results: WebSourceCandidate[],
): Promise<WebSourceSaveResponse> {
  return request<WebSourceSaveResponse>(
    '/api/web/save',
    {
      method: 'POST',
      body: JSON.stringify({ results }),
    },
    20_000,
  )
}

export interface SemanticSearchParams {
  query: string
  topK?: number
  documentIds?: string[]
}

export function semanticSearch(
  params: SemanticSearchParams,
): Promise<SemanticSearchResponse> {
  const body: Record<string, unknown> = { query: params.query }
  if (params.topK != null) body.top_k = params.topK
  if (params.documentIds && params.documentIds.length > 0) {
    body.document_ids = params.documentIds
  }
  return request<SemanticSearchResponse>('/api/search/semantic', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface SseEvent {
  event: string
  data: Record<string, unknown>
}

export function parseSseBlock(block: string): SseEvent | null {
  let event = 'message'
  const dataLines: string[] = []

  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }

  if (dataLines.length === 0) return null
  try {
    const parsed: unknown = JSON.parse(dataLines.join('\n'))
    if (!parsed || typeof parsed !== 'object') return null
    return { event, data: parsed as Record<string, unknown> }
  } catch {
    return null
  }
}

export interface ChatStreamCallbacks {
  onUserMessage?: (message: ChatMessage) => void
  onToken?: (delta: string) => void
}

async function consumeChatStream(
  path: string,
  init: RequestInit,
  callbacks: ChatStreamCallbacks,
): Promise<ChatMessage> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error
    }
    throw new Error('Could not reach the backend. Make sure it is running.')
  }

  if (!response.ok) {
    throw new ApiError(await extractErrorMessage(response, path), response.status)
  }
  if (!response.body) {
    throw new Error('Streaming responses are not supported in this browser.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finalMessage: ChatMessage | null = null

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      buffer = buffer.replace(/\r\n/g, '\n')

      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const sse = parseSseBlock(block)
        if (sse) {
          if (sse.event === 'user_message') {
            const message = sse.data.message as ChatMessage | undefined
            if (message) callbacks.onUserMessage?.(message)
          } else if (sse.event === 'token') {
            const delta = sse.data.delta
            if (typeof delta === 'string' && delta) callbacks.onToken?.(delta)
          } else if (sse.event === 'done') {
            const message = sse.data.message as ChatMessage | undefined
            if (message) finalMessage = message
          } else if (sse.event === 'error') {
            const detail = sse.data.detail
            throw new Error(
              typeof detail === 'string'
                ? detail
                : 'The AI provider returned an error.',
            )
          }
        }
        boundary = buffer.indexOf('\n\n')
      }
    }
  } finally {
    reader.releaseLock()
  }

  if (!finalMessage) {
    throw new Error('The response stream ended before the answer was complete.')
  }
  return finalMessage
}

export interface ChatStreamParams {
  conversationId: string
  content: string
  provider: string
  model: string
  mode?: ChatMode
  topK?: number
  documentIds?: string[]
  signal?: AbortSignal
}

function chatRequestBody(params: {
  provider: string
  model: string
  mode?: ChatMode
  topK?: number
  documentIds?: string[]
}): Record<string, unknown> {
  const mode = params.mode ?? 'chat'
  const body: Record<string, unknown> = {
    provider: params.provider,
    model: params.model,
    mode,
  }
  if (mode === 'documents') {
    if (params.topK != null) body.top_k = params.topK
    if (params.documentIds && params.documentIds.length > 0) {
      body.document_ids = params.documentIds
    }
  }
  return body
}

export function streamChatMessage(
  params: ChatStreamParams,
  callbacks: ChatStreamCallbacks = {},
): Promise<ChatMessage> {
  const { conversationId, content, signal } = params
  return consumeChatStream(
    `/api/conversations/${encodeURIComponent(conversationId)}/chat`,
    {
      method: 'POST',
      body: JSON.stringify({
        content,
        ...chatRequestBody(params),
      }),
      signal,
    },
    callbacks,
  )
}

export interface RegenerateParams {
  conversationId: string
  provider: string
  model: string
  mode?: ChatMode
  topK?: number
  documentIds?: string[]
  signal?: AbortSignal
}

export function regenerateChatMessage(
  params: RegenerateParams,
  callbacks: ChatStreamCallbacks = {},
): Promise<ChatMessage> {
  const { conversationId, signal } = params
  return consumeChatStream(
    `/api/conversations/${encodeURIComponent(conversationId)}/regenerate`,
    {
      method: 'POST',
      body: JSON.stringify(chatRequestBody(params)),
      signal,
    },
    callbacks,
  )
}
