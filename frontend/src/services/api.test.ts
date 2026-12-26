import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  claimLegacyData,
  completePasswordReset,
  createConversation,
  deleteConversation,
  deleteDocument,
  documentFileUrl,
  getConversation,
  getCsrfToken,
  getDocumentDetail,
  getGraphStatus,
  getKnowledgeGraph,
  getOllamaHealth,
  getWebSearchHealth,
  listConversations,
  listDocuments,
  listOllamaModels,
  parseSseBlock,
  register,
  requestEmailOtp,
  rebuildKnowledgeGraph,
  regenerateChatMessage,
  renameConversation,
  saveWebSources,
  semanticSearch,
  setCsrfToken,
  streamChatMessage,
  updateProfile,
  uploadDocument,
  verifyEmailOtp,
  verifyPasswordResetOtp,
} from './api'

function mockFetch(
  response: { ok: boolean; status: number; json?: () => Promise<unknown> },
) {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function streamBody(chunks: string[]) {
  const encoder = new TextEncoder()
  let index = 0
  return {
    getReader() {
      return {
        async read() {
          if (index >= chunks.length) {
            return { done: true, value: undefined }
          }
          const value = encoder.encode(chunks[index])
          index += 1
          return { done: false, value }
        },
        releaseLock() {},
      }
    },
  }
}

function mockStreamFetch(chunks: string[], status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    body: status < 400 ? streamBody(chunks) : null,
    json: async () => ({ detail: 'Streaming is not configured' }),
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

const userMessage = {
  id: 'm1',
  conversation_id: 'c1',
  role: 'user',
  content: 'Hi',
  created_at: '2026-12-14T10:00:00Z',
}

const assistantMessage = {
  id: 'm2',
  conversation_id: 'c1',
  role: 'assistant',
  content: 'Hello there!',
  created_at: '2026-12-14T10:00:01Z',
}

afterEach(() => {
  setCsrfToken(null)
  vi.unstubAllGlobals()
})

describe('api client', () => {
  it('sends email when registering or claiming a legacy account', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 201,
      json: async () => ({
        csrf_token: 'csrf-token',
        expires_at: '2026-12-20T12:00:00Z',
        user: {
          id: 1,
          username: 'researcher',
          email: 'r@example.com',
          email_verified: false,
          created_at: '2026-01-02T00:00:00Z',
        },
      }),
    })

    await register('researcher', 'Secure-pass9', 'r@example.com')
    await claimLegacyData(
      'researcher',
      'Secure-pass9',
      'r@example.com',
      'claim-secret-value',
    )

    for (const [, init] of fetchMock.mock.calls) {
      const requestInit = init as RequestInit
      expect(requestInit.credentials).toBe('include')
      expect((requestInit.headers as Headers).get('Authorization')).toBeNull()
    }
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string))
      .toEqual({
        username: 'researcher',
        email: 'r@example.com',
        password: 'Secure-pass9',
      })
    expect(JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string))
      .toEqual({
        username: 'researcher',
        email: 'r@example.com',
        password: 'Secure-pass9',
        claim_secret: 'claim-secret-value',
      })
  })

  it('uses public cookie-auth OTP endpoints without storing tokens', async () => {
    const requestFetch = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        message: 'If eligible, an email will be sent.',
        cooldown_seconds: 60,
        expires_in_seconds: 300,
      }),
    })
    setCsrfToken('session-csrf-token')

    await requestEmailOtp('r@example.com', 'passwordless_login')
    expect(
      ((requestFetch.mock.calls[0][1] as RequestInit).headers as Headers).get(
        'X-CSRF-Token',
      ),
    ).toBeNull()
    expect(requestFetch.mock.calls[0][0]).toBe('/api/auth/email-otp/request')

    const verifyFetch = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        csrf_token: 'csrf-token',
        expires_at: '2026-12-20T12:00:00Z',
        user: {
          id: 1,
          username: 'researcher',
          email: 'r@example.com',
          email_verified: true,
          created_at: '2026-01-02T00:00:00Z',
        },
      }),
    })
    await verifyEmailOtp('r@example.com', 'passwordless_login', '123456')
    expect(
      JSON.parse((verifyFetch.mock.calls[0][1] as RequestInit).body as string),
    ).toEqual({
      email: 'r@example.com',
      purpose: 'passwordless_login',
      code: '123456',
    })
    expect(sessionStorage.length).toBe(0)
  })

  it('sends password-reset verification and completion payloads', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        reset_token: 'short-lived-reset-grant',
        expires_at: '2026-12-20T12:10:00Z',
      }),
    })
    await verifyPasswordResetOtp('r@example.com', '123456')
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/auth/email-otp/password-reset/verify',
    )

    const completionFetch = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ message: 'Password updated.' }),
    })
    await completePasswordReset(
      'r@example.com',
      'short-lived-reset-grant',
      'Secure-pass9',
    )
    expect(completionFetch.mock.calls[0][0]).toBe(
      '/api/auth/email-otp/password-reset/complete',
    )
    expect(
      JSON.parse(
        (completionFetch.mock.calls[0][1] as RequestInit).body as string,
      ),
    ).toEqual({
      email: 'r@example.com',
      reset_token: 'short-lived-reset-grant',
      password: 'Secure-pass9',
    })
  })

  it('updates the authenticated profile and formats validation errors', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        id: 8,
        username: 'updated-user',
        email: 'updated@example.com',
        email_verified: false,
        created_at: '2026-01-02T00:00:00Z',
      }),
    })

    setCsrfToken('session-csrf-token')
    await updateProfile('updated-user', 'updated@example.com')

    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/me')
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('PATCH')
    expect(
      ((fetchMock.mock.calls[0][1] as RequestInit).headers as Headers).get(
        'X-CSRF-Token',
      ),
    ).toBe('session-csrf-token')
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string))
      .toEqual({ username: 'updated-user', email: 'updated@example.com' })

    mockFetch({
      ok: false,
      status: 422,
      json: async () => ({
        detail: [
          { type: 'value_error', loc: ['body', 'email'], msg: 'Enter a valid email address.' },
        ],
      }),
    })
    await expect(updateProfile('updated-user', 'invalid')).rejects.toThrow(
      'Enter a valid email address.',
    )
  })

  it('loads the session-bound CSRF token from the authenticated session', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ csrf_token: 'session-csrf-token' }),
    })

    await expect(getCsrfToken()).resolves.toBe('session-csrf-token')
    expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe(
      'include',
    )
  })

  it('lists conversations from the backend', async () => {
    mockFetch({
      ok: true,
      status: 200,
      json: async () => [{ id: 'c1', title: 'Hello' }],
    })

    const result = await listConversations()
    expect(result).toEqual([{ id: 'c1', title: 'Hello' }])
  })

  it('sends CSRF protection with mutations and never sends bearer tokens', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ id: 'c1', title: 'New chat', messages: [] }),
    })
    setCsrfToken('test-csrf-token')

    await createConversation()

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Headers).get('X-CSRF-Token')).toBe('test-csrf-token')
    expect((init.headers as Headers).get('Authorization')).toBeNull()
    expect(init.credentials).toBe('include')
  })

  it('creates a conversation with an empty JSON body', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 201,
      json: async () => ({ id: 'c1', title: 'New chat', messages: [] }),
    })

    await createConversation()

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/conversations')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{}')
    expect((init.headers as Headers).get('Content-Type')).toBe(
      'application/json',
    )
  })

  it('handles 204 responses for delete', async () => {
    mockFetch({ ok: true, status: 204 })

    await expect(deleteConversation('c1')).resolves.toBeUndefined()
  })

  it('throws ApiError with the backend detail on failure', async () => {
    mockFetch({
      ok: false,
      status: 404,
      json: async () => ({ detail: 'Conversation not found' }),
    })

    await expect(getConversation('missing')).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      message: 'Conversation not found',
    })
    await expect(getConversation('missing')).rejects.toBeInstanceOf(ApiError)
  })
})

describe('parseSseBlock', () => {
  it('extracts event name and JSON data while ignoring comments', () => {
    const parsed = parseSseBlock(
      ': keep-alive\nevent: token\ndata: {"delta":"Hi"}',
    )
    expect(parsed).toEqual({ event: 'token', data: { delta: 'Hi' } })
  })

  it('returns null for blocks without valid JSON data', () => {
    expect(parseSseBlock(': comment only')).toBeNull()
    expect(parseSseBlock('event: token\ndata: not-json')).toBeNull()
  })
})

describe('streamChatMessage', () => {
  it('streams deltas and resolves with the final assistant message', async () => {
    setCsrfToken('stream-csrf-token')
    const fetchMock = mockStreamFetch([
      sse('user_message', { message: userMessage }),
      'event: token\ndata: {"del',
      'ta":"Hel"}\n\nevent: token\ndata: {"delta":"lo"}\n\n',
      sse('done', { message: assistantMessage }),
    ])
    const onUserMessage = vi.fn()
    const onToken = vi.fn()

    const result = await streamChatMessage(
      {
        conversationId: 'c1',
        content: 'Hi',
        provider: 'ollama',
        model: 'llama3.2',
      },
      { onUserMessage, onToken },
    )

    expect(result).toEqual(assistantMessage)
    expect(onUserMessage).toHaveBeenCalledWith(userMessage)
    expect(onToken.mock.calls.map(([delta]) => delta)).toEqual(['Hel', 'lo'])

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/conversations/c1/chat')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      content: 'Hi',
      provider: 'ollama',
      model: 'llama3.2',
      mode: 'chat',
    })
    expect((init.headers as Record<string, string>).Accept).toBe(
      'text/event-stream',
    )
    expect(
      (init.headers as Record<string, string>)['X-CSRF-Token'],
    ).toBe('stream-csrf-token')
  })

  it('sends documents mode options for document-grounded chat', async () => {
    const fetchMock = mockStreamFetch([
      sse('token', { delta: 'Answer [1].' }),
      sse('done', { message: assistantMessage }),
    ])

    await streamChatMessage({
      conversationId: 'c1',
      content: 'What is ATP?',
      provider: 'openai',
      model: 'gpt-4o-mini',
      mode: 'documents',
      topK: 4,
      documentIds: ['d1', 'd2'],
    })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({
      content: 'What is ATP?',
      provider: 'openai',
      model: 'gpt-4o-mini',
      mode: 'documents',
      top_k: 4,
      document_ids: ['d1', 'd2'],
    })
  })

  it('sends web mode without document options', async () => {
    const fetchMock = mockStreamFetch([
      sse('token', { delta: 'Web answer [1].' }),
      sse('done', { message: assistantMessage }),
    ])

    await streamChatMessage({
      conversationId: 'c1',
      content: 'Latest news?',
      provider: 'openai',
      model: 'gpt-4o-mini',
      mode: 'web',
      topK: 5,
      documentIds: ['d1'],
    })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({
      content: 'Latest news?',
      provider: 'openai',
      model: 'gpt-4o-mini',
      mode: 'web',
    })
  })

  it('throws the detail from an SSE error event', async () => {
    mockStreamFetch([
      sse('user_message', { message: userMessage }),
      sse('error', { detail: 'The AI provider timed out.' }),
    ])

    await expect(
      streamChatMessage({
        conversationId: 'c1',
        content: 'Hi',
        provider: 'openai',
        model: 'gpt-4o-mini',
      }),
    ).rejects.toThrow('The AI provider timed out.')
  })

  it('throws ApiError when the backend rejects the request', async () => {
    mockStreamFetch([], 503)

    await expect(
      streamChatMessage({
        conversationId: 'c1',
        content: 'Hi',
        provider: 'openai',
        model: 'gpt-4o-mini',
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      message: 'Streaming is not configured',
    })
  })

  it('throws when the stream ends before a done event', async () => {
    mockStreamFetch([sse('token', { delta: 'partial' })])

    await expect(
      streamChatMessage({
        conversationId: 'c1',
        content: 'Hi',
        provider: 'openai',
        model: 'gpt-4o-mini',
      }),
    ).rejects.toThrow('ended before the answer was complete')
  })
})

describe('regenerateChatMessage', () => {
  it('posts provider and model to the regenerate endpoint', async () => {
    const fetchMock = mockStreamFetch([
      sse('token', { delta: 'Fresh answer' }),
      sse('done', { message: assistantMessage }),
    ])

    const result = await regenerateChatMessage({
      conversationId: 'c1',
      provider: 'openai',
      model: 'gpt-4o-mini',
    })

    expect(result).toEqual(assistantMessage)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/conversations/c1/regenerate')
    expect(JSON.parse(init.body as string)).toEqual({
      provider: 'openai',
      model: 'gpt-4o-mini',
      mode: 'chat',
    })
  })
})

describe('documents api', () => {
  it('lists documents', async () => {
    mockFetch({
      ok: true,
      status: 200,
      json: async () => [{ id: 'd1', filename: 'notes.txt' }],
    })

    await expect(listDocuments()).resolves.toEqual([
      { id: 'd1', filename: 'notes.txt' },
    ])
  })

  it('uploads a file as multipart form data with chunk settings', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 201,
      json: async () => ({ id: 'd1', filename: 'notes.txt' }),
    })
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' })

    await uploadDocument(file, { chunkSize: 900, chunkOverlap: 100 })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/documents')
    expect(init.method).toBe('POST')
    expect(init.body).toBeInstanceOf(FormData)
    const form = init.body as FormData
    expect(form.get('file')).toBeInstanceOf(File)
    expect((form.get('file') as File).name).toBe('notes.txt')
    expect(form.get('chunk_size')).toBe('900')
    expect(form.get('chunk_overlap')).toBe('100')
    expect((init.headers as Headers).has('Content-Type')).toBe(false)
  })

  it('deletes a document', async () => {
    const fetchMock = mockFetch({ ok: true, status: 204 })

    await expect(deleteDocument('d 1')).resolves.toBeUndefined()

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/documents/d%201')
    expect(init.method).toBe('DELETE')
  })

  it('checks Ollama health with the selected model', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'connected',
        provider: 'ollama',
        model: 'llama3.2',
        reachable: true,
        model_available: true,
        can_generate: true,
        available_models: ['llama3.2:latest'],
        message: 'Connected',
      }),
    })

    const result = await getOllamaHealth('llama3.2')

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/health/ollama?model=llama3.2')
    expect(result.status).toBe('connected')
  })

  it('checks Ollama health without a model query when none is given', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ status: 'model_missing' }),
    })

    await getOllamaHealth()

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/health/ollama')
  })

  it('lists installed Ollama models', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        models: ['llama3.2:latest'],
        default_model: 'llama3.2',
      }),
    })

    await expect(listOllamaModels()).resolves.toEqual({
      models: ['llama3.2:latest'],
      default_model: 'llama3.2',
    })
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/ollama/models')
  })
})

describe('search, chunks, rename, and web search health api', () => {
  it('renames a conversation with PATCH', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ id: 'c 1', title: 'Renamed', messages: [] }),
    })

    const result = await renameConversation('c 1', 'Renamed')

    expect(result.title).toBe('Renamed')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/conversations/c%201')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body as string)).toEqual({ title: 'Renamed' })
  })

  it('loads indexed document chunks with pagination options', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        document: { id: 'd 1', filename: 'notes.txt' },
        chunks: [],
        total_chunks: 0,
      }),
    })

    await getDocumentDetail('d 1', { limit: 10, offset: 5 })

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/documents/d%201/chunks?limit=10&offset=5')
  })

  it('runs semantic search with top_k and document filters', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ query: 'solar', top_k: 3, results: [] }),
    })

    await semanticSearch({
      query: 'solar',
      topK: 3,
      documentIds: ['d1', 'd2'],
    })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/search/semantic')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      query: 'solar',
      top_k: 3,
      document_ids: ['d1', 'd2'],
    })
  })

  it('omits optional semantic search fields when not provided', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ query: 'solar', top_k: 10, results: [] }),
    })

    await semanticSearch({ query: 'solar' })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({ query: 'solar' })
  })

  it('checks web search configuration health', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        provider: 'tavily',
        configured: false,
        message: 'Web search is not configured.',
      }),
    })

    const result = await getWebSearchHealth()

    expect(result.configured).toBe(false)
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/health/web-search')
  })
})

describe('knowledge graph rebuild and web source api', () => {
  it('builds the original file url', () => {
    expect(documentFileUrl('d 1')).toBe('/api/documents/d%201/file')
  })

  it('requests filtered knowledge graphs with source type and entity search', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        nodes: [],
        edges: [],
        documents: [],
        stats: { entity_count: 0, relationship_count: 0, document_count: 0 },
      }),
    })

    await getKnowledgeGraph(undefined, { sourceType: 'pdf', query: 'FastAPI' })
    await getKnowledgeGraph('d 1', { sourceType: 'all' })
    await getKnowledgeGraph()

    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/graph?source_type=pdf&q=FastAPI',
    )
    expect(fetchMock.mock.calls[1][0]).toBe('/api/graph?document_id=d+1')
    expect(fetchMock.mock.calls[2][0]).toBe('/api/graph')
  })

  it('shares concurrent identical graph requests without caching results', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({
        nodes: [],
        edges: [],
        documents: [],
        stats: { entity_count: 0, relationship_count: 0, document_count: 0 },
      }),
    })

    const first = getKnowledgeGraph()
    const second = getKnowledgeGraph()
    await Promise.all([first, second])
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await getKnowledgeGraph()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('starts a graph rebuild for all or one document', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 202,
      json: async () => ({
        job_id: 'j1',
        status: 'running',
        total: 1,
        processed: 0,
        succeeded: 0,
        skipped: 0,
        failed: 0,
        current_document: null,
        current_batch: 0,
        total_batches: 0,
        force: true,
        started_at: null,
        finished_at: null,
        errors: [],
      }),
    })

    const job = await rebuildKnowledgeGraph({ documentId: 'd1', force: true })

    expect(job.status).toBe('running')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/graph/rebuild')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      document_id: 'd1',
      force: true,
    })
  })

  it('loads graph processing status', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 200,
      json: async () => ({ job: null, documents: [] }),
    })

    await expect(getGraphStatus()).resolves.toEqual({
      job: null,
      documents: [],
    })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/graph/status')
  })

  it('saves selected web results to the knowledge base', async () => {
    const fetchMock = mockFetch({
      ok: true,
      status: 201,
      json: async () => ({
        results: [
          {
            url: 'https://example.com/article',
            status: 'saved',
            document: { id: 'd1', filename: 'Example', file_type: 'web' },
            message: 'Saved',
          },
        ],
        saved_count: 1,
      }),
    })

    const response = await saveWebSources([
      {
        title: 'Example',
        url: 'https://example.com/article',
        content: 'Snippet text',
        published_date: '2026-01-02',
      },
    ])

    expect(response.saved_count).toBe(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/web/save')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({
      results: [
        {
          title: 'Example',
          url: 'https://example.com/article',
          content: 'Snippet text',
          published_date: '2026-01-02',
        },
      ],
    })
  })
})
