import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

import {
  deleteConversation as deleteConversationRequest,
  listConversations,
  renameConversation as renameConversationRequest,
} from '../services/api'
import type { ConversationSummary } from '../types/chat'

interface ConversationsContextValue {
  conversations: ConversationSummary[]
  isLoading: boolean
  error: string | null
  refreshConversations: () => Promise<void>
  renameConversation: (id: string, title: string) => Promise<void>
  deleteConversation: (id: string) => Promise<void>
}

const ConversationsContext = createContext<ConversationsContextValue | null>(null)

export function ConversationsProvider({ children }: { children: ReactNode }) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    listConversations()
      .then((data) => {
        if (cancelled) return
        setConversations(data)
        setError(null)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(
          err instanceof Error ? err.message : 'Failed to load conversations',
        )
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const refreshConversations = useCallback(async () => {
    try {
      const data = await listConversations()
      setConversations(data)
      setError(null)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load conversations',
      )
    }
  }, [])

  const renameConversation = useCallback(async (id: string, title: string) => {
    try {
      const updated = await renameConversationRequest(id, title)
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === id
            ? { ...conversation, title: updated.title }
            : conversation,
        ),
      )
      setError(null)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to rename conversation',
      )
      throw err
    }
  }, [])

  const deleteConversation = useCallback(async (id: string) => {
    try {
      await deleteConversationRequest(id)
      setConversations((current) =>
        current.filter((conversation) => conversation.id !== id),
      )
      setError(null)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to delete conversation',
      )
      throw err
    }
  }, [])

  const value = useMemo(
    () => ({
      conversations,
      isLoading,
      error,
      refreshConversations,
      renameConversation,
      deleteConversation,
    }),
    [
      conversations,
      isLoading,
      error,
      refreshConversations,
      renameConversation,
      deleteConversation,
    ],
  )

  return (
    <ConversationsContext.Provider value={value}>
      {children}
    </ConversationsContext.Provider>
  )
}

export function useConversations() {
  const context = useContext(ConversationsContext)
  if (!context) {
    throw new Error(
      'useConversations must be used within ConversationsProvider',
    )
  }
  return context
}
