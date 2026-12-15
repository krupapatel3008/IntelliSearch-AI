export interface WebSourceCandidate {
  title: string
  url: string
  content: string
  published_date?: string | null
}

export interface WebSourceSaveResult {
  url: string
  status: 'saved' | 'duplicate' | 'failed'
  document?: {
    id: string
    filename: string
    file_type: string
    status: string
  } | null
  message?: string | null
}

export interface WebSourceSaveResponse {
  results: WebSourceSaveResult[]
  saved_count: number
}
