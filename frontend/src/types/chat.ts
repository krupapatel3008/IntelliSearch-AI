export type MessageRole = 'user' | 'assistant'
export type CitationSourceType = 'web' | 'document'

export interface Citation {
  id: number
  title: string
  source_type: CitationSourceType
  url?: string | null
  page?: number | null
  snippet?: string | null
  document_id?: string | null
  chunk_index?: number | null
  file_type?: string | null
  slide?: number | null
  source_url?: string | null
  published_date?: string | null
}

export interface ChatMessage {
  id: string
  conversation_id: string
  role: MessageRole
  content: string
  citations?: Citation[] | null
  created_at: string
}

export interface ConversationSummary {
  id: string
  title: string
  created_at: string
  updated_at: string
  message_count: number
}

export interface Conversation {
  id: string
  title: string
  created_at: string
  updated_at: string
  messages: ChatMessage[]
}
