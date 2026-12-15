import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileText,
  Globe,
  Loader2,
  MessageSquare,
  MessagesSquare,
  RefreshCw,
  SearchCode,
  Upload,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { DocumentStatusBadge } from '../components/DocumentStatusBadge'
import { useSettings } from '../hooks/useSettings'
import {
  getHealth,
  getOllamaHealth,
  getWebSearchHealth,
  listConversations,
  listDocuments,
} from '../services/api'
import type {
  HealthResponse,
  OllamaHealthResponse,
  WebSearchHealthResponse,
} from '../types/api'
import type { ConversationSummary } from '../types/chat'
import type { DocumentItem } from '../types/document'
import { PROVIDER_LABELS } from '../types/settings'

const PIPELINE_STEPS = [
  'Extract text',
  'Overlapping chunks',
  'Local 384-dim embeddings',
  'Store in ChromaDB',
  'Cosine similarity retrieval',
  'Grounded answer + citations',
]

const quickActions = [
  {
    to: '/chat',
    title: 'New chat',
    description: 'Ask questions in chat, documents, or web mode.',
    icon: MessageSquare,
  },
  {
    to: '/documents',
    title: 'Upload documents',
    description:
      'Add PDF, PPT/PPTX, TXT, DOCX, or PNG/JPG/WEBP images to your knowledge base.',
    icon: Upload,
  },
  {
    to: '/search',
    title: 'Semantic search',
    description: 'Find the most relevant excerpts by meaning.',
    icon: SearchCode,
  },
]

export function DashboardPage() {
  const { settings } = useSettings()
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [ollama, setOllama] = useState<OllamaHealthResponse | null>(null)
  const [webSearch, setWebSearch] = useState<WebSearchHealthResponse | null>(
    null,
  )
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const provider = settings.provider
  const model = settings.model

  const load = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    const results = await Promise.allSettled([
      listDocuments(),
      listConversations(),
      getHealth(),
      provider === 'ollama' ? getOllamaHealth(model) : Promise.resolve(null),
      getWebSearchHealth(),
    ])
    const [documentsResult, conversationsResult, healthResult, ollamaResult, webResult] =
      results

    if (
      documentsResult.status === 'rejected' &&
      conversationsResult.status === 'rejected'
    ) {
      setError('Could not reach the backend. Make sure it is running.')
    }
    setDocuments(
      documentsResult.status === 'fulfilled' ? documentsResult.value : [],
    )
    setConversations(
      conversationsResult.status === 'fulfilled'
        ? conversationsResult.value
        : [],
    )
    setHealth(healthResult.status === 'fulfilled' ? healthResult.value : null)
    setOllama(ollamaResult.status === 'fulfilled' ? ollamaResult.value : null)
    setWebSearch(webResult.status === 'fulfilled' ? webResult.value : null)
    setIsLoading(false)
  }, [provider, model])

  useEffect(() => {
    void load()
  }, [load])

  const readyDocuments = documents.filter(
    (document) => document.status === 'ready',
  )
  const processingCount = documents.filter(
    (document) => document.status === 'processing',
  ).length
  const failedCount = documents.filter(
    (document) => document.status === 'failed',
  ).length
  const totalChunks = readyDocuments.reduce(
    (sum, document) => sum + (document.chunk_count ?? 0),
    0,
  )
  const chatConversations = conversations.filter(
    (conversation) => conversation.message_count > 0,
  )
  const totalMessages = chatConversations.reduce(
    (sum, conversation) => sum + conversation.message_count,
    0,
  )
  const ollamaConnected =
    provider === 'ollama' && ollama?.status === 'connected'
  const ollamaSummary =
    provider !== 'ollama'
      ? 'Cloud provider selected — API key stays on the server.'
      : isLoading
        ? 'Checking Ollama…'
        : ollamaConnected
          ? 'Ollama is connected and the model is ready.'
          : ollama?.message ?? 'Ollama status is unavailable.'

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Dashboard</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Your local research workspace at a glance.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {isLoading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            Refresh
          </button>
        </header>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          >
            <AlertCircle className="size-3.5 shrink-0" />
            {error}
          </div>
        )}

        <section
          aria-label="Workspace overview"
          className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
        >
          <article className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                Documents
              </p>
              <FileText className="size-4 text-slate-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {isLoading ? '—' : readyDocuments.length}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {isLoading
                ? 'Loading your library…'
                : `${totalChunks} indexed ${
                    totalChunks === 1 ? 'chunk' : 'chunks'
                  }${
                    processingCount > 0
                      ? ` · ${processingCount} processing`
                      : ''
                  }${failedCount > 0 ? ` · ${failedCount} failed` : ''}`}
            </p>
            <Link
              to="/documents"
              className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Manage documents
              <ArrowRight className="size-3.5" />
            </Link>
          </article>

          <article className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                Conversations
              </p>
              <MessagesSquare className="size-4 text-slate-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold">
              {isLoading ? '—' : chatConversations.length}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {isLoading
                ? 'Loading chat history…'
                : `${totalMessages} saved ${
                    totalMessages === 1 ? 'message' : 'messages'
                  } in SQLite`}
            </p>
            <Link
              to="/chat"
              className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Open chat
              <ArrowRight className="size-3.5" />
            </Link>
          </article>

          <article className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                AI model
              </p>
              <Cpu className="size-4 text-slate-400" />
            </div>
            <p className="mt-2 break-all text-lg font-semibold">
              {model || 'Not set'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {PROVIDER_LABELS[provider]}
            </p>
            <p
              className={`mt-1 text-xs ${
                provider === 'ollama' && !isLoading
                  ? ollamaConnected
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {ollamaSummary}
            </p>
            <Link
              to="/settings"
              className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              AI settings
              <ArrowRight className="size-3.5" />
            </Link>
          </article>

          <article className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">
                Web search
              </p>
              <Globe className="size-4 text-slate-400" />
            </div>
            <p className="mt-2 text-lg font-semibold">
              {isLoading
                ? '—'
                : webSearch?.configured
                  ? 'Configured'
                  : 'Not configured'}
            </p>
            <p className="mt-1 line-clamp-3 text-xs text-slate-500 dark:text-slate-400">
              {isLoading
                ? 'Checking search status…'
                : webSearch?.message ?? 'Web search status is unavailable.'}
            </p>
            <Link
              to="/settings"
              className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Search settings
              <ArrowRight className="size-3.5" />
            </Link>
          </article>
        </section>

        <section aria-label="Quick actions" className="mt-6 grid gap-3 sm:grid-cols-3">
          {quickActions.map(({ to, title, description, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="group rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-800 dark:hover:bg-indigo-950/20"
            >
              <span className="flex size-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300">
                <Icon className="size-4" />
              </span>
              <p className="mt-3 text-sm font-medium">{title}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                {description}
              </p>
            </Link>
          ))}
        </section>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-indigo-600 dark:text-indigo-400" />
            <h3 className="text-sm font-semibold">Document RAG pipeline</h3>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Every document answer follows this grounded pipeline — no invented
            citations, and an honest “not enough information” reply when your
            files do not contain the answer.
          </p>
          <ol className="mt-4 flex flex-wrap items-center gap-2">
            {PIPELINE_STEPS.map((step, index) => (
              <li key={step} className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
                  <span className="flex size-4 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-semibold text-white">
                    {index + 1}
                  </span>
                  {step}
                </span>
                {index < PIPELINE_STEPS.length - 1 && (
                  <ArrowRight className="size-3 text-slate-300 dark:text-slate-600" />
                )}
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-6 grid gap-4 lg:grid-cols-2">
          <article className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Recent conversations</h3>
              <Link
                to="/chat"
                className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                View all
              </Link>
            </div>
            {isLoading ? (
              <p className="mt-3 text-xs text-slate-400 dark:text-slate-500">
                Loading…
              </p>
            ) : chatConversations.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                No conversations yet.{' '}
                <Link
                  to="/chat"
                  className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  Start a new chat
                </Link>
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {chatConversations.slice(0, 5).map((conversation) => (
                  <li key={conversation.id}>
                    <Link
                      to={`/chat/${conversation.id}`}
                      className="flex items-center justify-between gap-3 py-2 text-sm hover:text-indigo-600 dark:hover:text-indigo-400"
                    >
                      <span className="truncate">{conversation.title}</span>
                      <span className="shrink-0 text-[11px] text-slate-400 dark:text-slate-500">
                        {conversation.message_count}{' '}
                        {conversation.message_count === 1
                          ? 'message'
                          : 'messages'}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Recent documents</h3>
              <Link
                to="/documents"
                className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                View all
              </Link>
            </div>
            {isLoading ? (
              <p className="mt-3 text-xs text-slate-400 dark:text-slate-500">
                Loading…
              </p>
            ) : documents.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                No documents uploaded yet.{' '}
                <Link
                  to="/documents"
                  className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  Upload your first document
                </Link>
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {documents.slice(0, 5).map((document) => (
                  <li key={document.id}>
                    <Link
                      to={`/documents/${document.id}`}
                      className="flex items-center justify-between gap-3 py-2 text-sm hover:text-indigo-600 dark:hover:text-indigo-400"
                    >
                      <span className="truncate">{document.filename}</span>
                      <DocumentStatusBadge status={document.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </article>
        </section>

        {health && (
          <p className="mt-6 text-center text-[11px] text-slate-400 dark:text-slate-500">
            {health.service} v{health.version} · {health.environment} ·{' '}
            {health.status === 'ok' ? 'Backend connected' : health.status}
          </p>
        )}
      </div>
    </div>
  )
}
