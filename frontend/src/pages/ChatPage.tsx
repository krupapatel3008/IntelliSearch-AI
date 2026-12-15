import { AlertCircle, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import { ChatComposer } from '../components/ChatComposer'
import { ChatEmptyState } from '../components/ChatEmptyState'
import { ChatMessage } from '../components/ChatMessage'
import { SourcesPanel } from '../components/SourcesPanel'
import { useConversation } from '../hooks/useConversation'
import { useConversations } from '../hooks/useConversations'
import { useSettings } from '../hooks/useSettings'
import {
  createConversation,
  getWebSearchHealth,
  regenerateChatMessage,
  streamChatMessage,
} from '../services/api'
import type { WebSearchHealthResponse } from '../types/api'
import type { ChatMessage as ChatMessageType } from '../types/chat'
import type { ChatMode } from '../types/settings'

const chatModes: { value: ChatMode; label: string }[] = [
  { value: 'chat', label: 'Chat' },
  { value: 'documents', label: 'Documents' },
  { value: 'web', label: 'Web' },
]

export function ChatPage() {
  const { conversationId } = useParams()
  const navigate = useNavigate()
  const { refreshConversations, deleteConversation } = useConversations()
  const { settings, updateSettings } = useSettings()
  const {
    conversation,
    isLoading,
    error: loadError,
    notFound,
    reload,
  } = useConversation(conversationId)

  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [pendingUser, setPendingUser] = useState<ChatMessageType | null>(null)
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [sourcesMessage, setSourcesMessage] = useState<ChatMessageType | null>(
    null,
  )
  const [webHealth, setWebHealth] = useState<WebSearchHealthResponse | null>(
    null,
  )

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const activeStreamRef = useRef<{
    conversationId: string
    controller: AbortController
  } | null>(null)
  const conversationIdRef = useRef(conversationId)
  const reloadRef = useRef(reload)
  conversationIdRef.current = conversationId
  reloadRef.current = reload

  const messages = conversation?.messages ?? []
  const visibleMessages = regeneratingId
    ? messages.filter((message) => message.id !== regeneratingId)
    : messages
  const lastMessage = messages[messages.length - 1]

  useEffect(() => {
    const active = activeStreamRef.current
    if (active && active.conversationId !== conversationId) {
      active.controller.abort()
      activeStreamRef.current = null
      setIsStreaming(false)
      setStreamingText('')
      setPendingUser(null)
      setRegeneratingId(null)
    }
    setInput('')
    setActionError(null)
    setSourcesMessage(null)
  }, [conversationId])

  useEffect(() => {
    return () => {
      activeStreamRef.current?.controller.abort()
    }
  }, [])

  useEffect(() => {
    if (notFound) {
      navigate('/chat', { replace: true })
    }
  }, [notFound, navigate])

  useEffect(() => {
    if (settings.chatMode !== 'web') return
    let cancelled = false
    getWebSearchHealth()
      .then((health) => {
        if (!cancelled) setWebHealth(health)
      })
      .catch(() => {
        if (!cancelled) setWebHealth(null)
      })
    return () => {
      cancelled = true
    }
  }, [settings.chatMode])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, conversationId])

  useEffect(() => {
    if (isStreaming) {
      messagesEndRef.current?.scrollIntoView({ block: 'end' })
    }
  }, [streamingText, isStreaming])

  async function syncConversation(targetId: string) {
    if (conversationIdRef.current === targetId) {
      await reloadRef.current()
    }
    await refreshConversations()
  }

  async function handleSubmit() {
    const content = input.trim()
    if (!content || isStreaming) return
    setActionError(null)
    setSourcesMessage(null)

    let targetId = conversationId
    if (!targetId) {
      try {
        const created = await createConversation()
        targetId = created.id
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Failed to start a new chat',
        )
        return
      }
    }

    const controller = new AbortController()
    activeStreamRef.current = { conversationId: targetId, controller }
    const isNewConversation = targetId !== conversationId
    if (isNewConversation) {
      navigate(`/chat/${targetId}`)
    }
    setInput('')
    setIsStreaming(true)
    setStreamingText('')
    setPendingUser(null)
    setRegeneratingId(null)
    if (isNewConversation) {
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    }

    let userMessageSaved = false
    try {
      await streamChatMessage(
        {
          conversationId: targetId,
          content,
          provider: settings.provider,
          model: settings.model,
          mode: settings.chatMode,
          topK: settings.topK,
          signal: controller.signal,
        },
        {
          onUserMessage: (message) => {
            userMessageSaved = true
            setPendingUser(message)
          },
          onToken: (delta) => setStreamingText((current) => current + delta),
        },
      )
      await syncConversation(targetId)
    } catch (err) {
      if (controller.signal.aborted) return
      setActionError(
        err instanceof Error ? err.message : 'Failed to get an answer',
      )
      if (userMessageSaved) {
        await syncConversation(targetId)
      }
    } finally {
      if (activeStreamRef.current?.controller === controller) {
        activeStreamRef.current = null
      }
      setIsStreaming(false)
      setStreamingText('')
      setPendingUser(null)
      setRegeneratingId(null)
    }
  }

  async function handleRegenerate() {
    if (!conversationId || isStreaming) return
    setActionError(null)
    setSourcesMessage(null)
    const controller = new AbortController()
    activeStreamRef.current = { conversationId, controller }
    setIsStreaming(true)
    setStreamingText('')
    setPendingUser(null)
    setRegeneratingId(
      lastMessage?.role === 'assistant' ? lastMessage.id : null,
    )

    try {
      await regenerateChatMessage(
        {
          conversationId,
          provider: settings.provider,
          model: settings.model,
          mode: settings.chatMode,
          topK: settings.topK,
          signal: controller.signal,
        },
        {
          onToken: (delta) => setStreamingText((current) => current + delta),
        },
      )
      await syncConversation(conversationId)
    } catch (err) {
      if (controller.signal.aborted) return
      setActionError(
        err instanceof Error ? err.message : 'Failed to regenerate the answer',
      )
    } finally {
      if (activeStreamRef.current?.controller === controller) {
        activeStreamRef.current = null
      }
      setIsStreaming(false)
      setStreamingText('')
      setRegeneratingId(null)
    }
  }

  async function handleClear() {
    if (!conversation || isStreaming) return
    setActionError(null)
    try {
      await deleteConversation(conversation.id)
      navigate('/chat')
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to clear conversation',
      )
    }
  }

  const showLoading =
    Boolean(conversationId) && isLoading && !conversation && !isStreaming
  const showEmpty =
    visibleMessages.length === 0 && !pendingUser && !isStreaming
  const streamingStatus =
    !streamingText && isStreaming
      ? settings.chatMode === 'web'
        ? 'Searching the web…'
        : settings.chatMode === 'documents'
          ? 'Searching your documents…'
          : 'Generating answer…'
      : 'Generating answer…'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {conversation && messages.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800 sm:px-6">
          <h2 className="truncate text-sm font-medium">{conversation.title}</h2>
          <button
            type="button"
            onClick={() => void handleClear()}
            disabled={isStreaming}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-slate-500 transition-colors hover:bg-slate-100 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-red-400"
          >
            <Trash2 className="size-3.5" />
            Clear conversation
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {showLoading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-slate-400" />
            <span className="sr-only">Loading conversation</span>
          </div>
        ) : loadError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>
            <button
              type="button"
              onClick={() => void reload()}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Retry
            </button>
          </div>
        ) : showEmpty ? (
          <ChatEmptyState
            onSelectSuggestion={(prompt, mode) => {
              setInput(prompt)
              if (mode) updateSettings({ chatMode: mode })
            }}
          />
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
            {visibleMessages.map((message, index) => (
              <ChatMessage
                key={message.id}
                message={message}
                onShowSources={setSourcesMessage}
                onRegenerate={
                  !isStreaming &&
                  message.role === 'assistant' &&
                  index === visibleMessages.length - 1
                    ? () => void handleRegenerate()
                    : undefined
                }
              />
            ))}
            {pendingUser && <ChatMessage message={pendingUser} />}
            {isStreaming && (
              <ChatMessage
                message={{
                  id: 'streaming-answer',
                  conversation_id: conversationId ?? '',
                  role: 'assistant',
                  content: streamingText,
                  created_at: new Date().toISOString(),
                }}
                isStreaming
                statusText={streamingStatus}
              />
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950 sm:px-6">
        <div className="mx-auto w-full max-w-3xl">
          {actionError && (
            <div
              role="alert"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
            >
              <span>{actionError}</span>
              {conversationId &&
                !isStreaming &&
                lastMessage?.role === 'user' && (
                  <button
                    type="button"
                    onClick={() => void handleRegenerate()}
                    className="rounded-md border border-red-300 px-2 py-1 font-medium transition-colors hover:bg-red-100 dark:border-red-800 dark:hover:bg-red-950"
                  >
                    Try again
                  </button>
                )}
            </div>
          )}
          {settings.chatMode === 'web' &&
            webHealth &&
            !webHealth.configured && (
              <div
                role="alert"
                className="mb-2 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span>Web search is unavailable: {webHealth.message}</span>
              </div>
            )}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Answer mode"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-800 dark:bg-slate-900"
            >
              {chatModes.map((mode) => (
                <button
                  key={mode.value}
                  type="button"
                  aria-pressed={settings.chatMode === mode.value}
                  title={mode.value === 'web' ? 'Web Search' : undefined}
                  disabled={isStreaming}
                  onClick={() => updateSettings({ chatMode: mode.value })}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    settings.chatMode === mode.value
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {settings.chatMode === 'documents'
                ? `Answers use your uploaded documents (top ${settings.topK}) with citations.`
                : settings.chatMode === 'web'
                  ? 'Searches the web and answers with cited sources.'
                  : 'General chat with the selected AI model.'}
            </span>
          </div>
          <ChatComposer
            value={input}
            onChange={setInput}
            onSubmit={() => void handleSubmit()}
            isBusy={isStreaming}
          />
          <p className="mt-2 text-center text-[11px] text-slate-400 dark:text-slate-500">
            {settings.chatMode === 'documents'
              ? 'Document answers cite the excerpts they use and say when your files do not contain enough information.'
              : settings.chatMode === 'web'
                ? 'Web answers summarize live search results and cite their sources. Open Sources to check them.'
                : 'AI answers come from the provider selected in Settings and are saved to your chat history.'}
          </p>
        </div>
      </div>

      <SourcesPanel
        message={sourcesMessage}
        onClose={() => setSourcesMessage(null)}
      />
    </div>
  )
}
