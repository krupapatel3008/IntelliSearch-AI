export type DocumentStatus = 'processing' | 'ready' | 'failed'
export type DocumentSourceType = 'pdf' | 'ppt' | 'image' | 'web' | 'document'
export type OcrStatus = 'completed' | 'no_text' | 'failed'
export type GraphProcessingStatus = 'pending' | 'processing' | 'completed' | 'failed'

export interface DocumentItem {
  id: string
  filename: string
  file_type: string
  source_type?: DocumentSourceType
  size_bytes: number
  status: DocumentStatus
  page_count: number | null
  slide_count?: number | null
  chunk_count: number | null
  error_message: string | null
  ocr_used: boolean
  ocr_page_count: number
  ocr_status?: OcrStatus | null
  ocr_confidence?: number | null
  extraction_method?: string | null
  has_original?: boolean
  source_url?: string | null
  published_date?: string | null
  retrieved_at?: string | null
  graph_status?: GraphProcessingStatus
  graph_error?: string | null
  graph_processed_at?: string | null
  created_at: string
}

export interface DocumentChunk {
  chunk_index: number
  page: number | null
  content: string
}

export interface DocumentDetail {
  document: DocumentItem
  chunks: DocumentChunk[]
  total_chunks: number
}
