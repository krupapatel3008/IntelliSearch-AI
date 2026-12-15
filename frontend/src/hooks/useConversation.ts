import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError, getConversation } from '../services/api'
import type { Conversation } from '../types/chat'

export function useConversation(conversationId: string | undefined) {
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [isLoading, setIsLoading] = useState(Boolean(conversationId))
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)
  const requestIdRef = useRef(0)

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current
    if (!conversationId) {
      setConversation(null)
      setError(null)
      setNotFound(false)
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    setError(null)
    try {
      const data = await getConversation(conversationId)
      if (requestId !== requestIdRef.current) return
      setConversation(data)
      setNotFound(false)
    } catch (err) {
      if (requestId !== requestIdRef.current) return
      if (err instanceof ApiError && err.status === 404) {
        setConversation(null)
        setNotFound(true)
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to load conversation',
        )
      }
    } finally {
      if (requestId === requestIdRef.current) setIsLoading(false)
    }
  }, [conversationId])

  useEffect(() => {
    void load()
  }, [load])

  return { conversation, isLoading, error, notFound, reload: load }
}
