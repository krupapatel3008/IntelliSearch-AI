export interface SemanticSearchResult {
  chunk_id: string
  document_id: string
  filename: string
  file_type: string
  page: number | null
  chunk_index: number
  content: string
  similarity: number
}

export interface SemanticSearchResponse {
  query: string
  top_k: number
  results: SemanticSearchResult[]
}
