import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'

import { DocumentStatusBadge } from '../components/DocumentStatusBadge'
import {
  ApiError,
  documentFileUrl,
  getDocumentDetail,
} from '../services/api'
import type { DocumentDetail } from '../types/document'
import {
  formatFileSize,
  isImageFileType,
  isPptFileType,
} from '../utils/files'

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

const extractionLabels: Record<string, string> = {
  pdf_text: 'PDF text',
  pdf_ocr: 'PDF OCR',
  image_ocr: 'Image OCR',
  pptx: 'PowerPoint (python-pptx)',
  ppt_libreoffice: 'PowerPoint (LibreOffice)',
  docx: 'DOCX',
  text: 'Plain text',
  web: 'Web page',
  web_page: 'Web page content',
  web_snippet: 'Web search snippet',
}

function extractionLabel(method: string | null | undefined): string | null {
  if (!method) return null
  return extractionLabels[method] ?? method
}

export function DocumentDetailPage() {
  const { documentId } = useParams<{ documentId: string }>()
  const [searchParams] = useSearchParams()
  const [detail, setDetail] = useState<DocumentDetail | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)

  const chunkParam = searchParams.get('chunk')
  const highlightedChunk =
    chunkParam != null && /^\d+$/.test(chunkParam)
      ? Number.parseInt(chunkParam, 10)
      : null

  const load = useCallback(async () => {
    if (!documentId) return
    setIsLoading(true)
    setError(null)
    setNotFound(false)
    try {
      setDetail(await getDocumentDetail(documentId))
    } catch (err) {
      setDetail(null)
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true)
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load this document.',
        )
      }
    } finally {
      setIsLoading(false)
    }
  }, [documentId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (detail && highlightedChunk != null) {
      const target = window.document.getElementById(`chunk-${highlightedChunk}`)
      target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    }
  }, [detail, highlightedChunk])

  const document = detail?.document
  const isWeb = document?.source_type === 'web' || document?.file_type === 'web'
  const isPpt = isPptFileType(document?.file_type)
  const isImage = isImageFileType(document?.file_type)
  const showImagePreview = Boolean(
    document && isImage && document.has_original,
  )
  const extractionText = extractionLabel(document?.extraction_method)
  const graphStatus = document?.graph_status

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <Link
          to="/documents"
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 transition-colors hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
        >
          <ArrowLeft className="size-4" />
          Back to documents
        </Link>

        {isLoading ? (
          <div className="mt-8 flex items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-12 dark:border-slate-800 dark:bg-slate-900">
            <Loader2 className="size-5 animate-spin text-slate-400" />
            <span className="sr-only">Loading document</span>
          </div>
        ) : notFound ? (
          <div className="mt-8 rounded-xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
            <FileText className="mx-auto size-8 text-slate-400" />
            <p className="mt-3 text-sm font-medium">Document not found</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              It may have been deleted. Return to your document library to pick
              another file.
            </p>
            <Link
              to="/documents"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Back to documents
            </Link>
          </div>
        ) : error ? (
          <div className="mt-8 flex flex-col items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-6 py-10 text-center dark:border-slate-800 dark:bg-slate-900">
            <AlertCircle className="size-6 text-red-500" />
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <RefreshCw className="size-3.5" />
              Retry
            </button>
          </div>
        ) : detail && document ? (
          <>
            <header className="mt-4 flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                {isWeb ? (
                  <Globe className="size-5" />
                ) : (
                  <FileText className="size-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words text-2xl font-semibold tracking-tight">
                    {document.filename}
                  </h2>
                  <DocumentStatusBadge status={document.status} />
                  {document.ocr_used && (
                    <span
                      className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-900/50 dark:text-violet-300"
                      title={`Text extracted with OCR on ${document.ocr_page_count} ${
                        document.ocr_page_count === 1 ? 'page' : 'pages'
                      }`}
                    >
                      OCR · {document.ocr_page_count}{' '}
                      {document.ocr_page_count === 1 ? 'page' : 'pages'}
                    </span>
                  )}
                  {document.ocr_used && document.ocr_confidence != null && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      OCR confidence {Math.round(document.ocr_confidence)}%
                    </span>
                  )}
                  {extractionText && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {extractionText}
                    </span>
                  )}
                  {graphStatus && document.status === 'ready' && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        graphStatus === 'failed'
                          ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                          : graphStatus === 'completed'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      Graph: {graphStatus}
                    </span>
                  )}
                  <Link
                    to={`/graph?document=${encodeURIComponent(document.id)}`}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    View in knowledge graph
                  </Link>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {isWeb ? (
                    <>
                      Web source
                      {` · ${detail.total_chunks} ${
                        detail.total_chunks === 1 ? 'chunk' : 'chunks'
                      }`}
                      {formatDate(document.created_at) &&
                        ` · Added ${formatDate(document.created_at)}`}
                    </>
                  ) : (
                    <>
                      {formatFileSize(document.size_bytes)} ·{' '}
                      {document.file_type.toUpperCase()}
                      {isPpt && document.slide_count != null
                        ? ` · ${document.slide_count} ${
                            document.slide_count === 1 ? 'slide' : 'slides'
                          }`
                        : document.page_count != null
                          ? ` · ${document.page_count} ${
                              document.page_count === 1 ? 'page' : 'pages'
                            }`
                          : ''}
                      {` · ${detail.total_chunks} ${
                        detail.total_chunks === 1 ? 'chunk' : 'chunks'
                      }`}
                      {formatDate(document.created_at) &&
                        ` · Uploaded ${formatDate(document.created_at)}`}
                    </>
                  )}
                </p>
                {isWeb && document.source_url && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <a
                      href={document.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1 break-all font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      {document.source_url}
                      <ExternalLink className="size-3 shrink-0" />
                    </a>
                    {document.published_date && (
                      <span className="text-slate-500 dark:text-slate-400">
                        · Published {document.published_date}
                      </span>
                    )}
                    {document.retrieved_at &&
                      formatDate(document.retrieved_at) && (
                        <span className="text-slate-500 dark:text-slate-400">
                          · Retrieved {formatDate(document.retrieved_at)}
                        </span>
                      )}
                  </div>
                )}
                {document.has_original && !isWeb && (
                  <a
                    href={documentFileUrl(document.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    Open original {isImage ? 'image' : 'file'}
                    <ExternalLink className="size-3" />
                  </a>
                )}
              </div>
            </header>

            {showImagePreview && (
              <figure className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900">
                <img
                  src={documentFileUrl(document.id)}
                  alt={`Original image ${document.filename}`}
                  className="mx-auto max-h-96 w-auto max-w-full rounded-lg object-contain"
                />
                <figcaption className="mt-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
                  Original image stored locally · text extracted with OCR
                </figcaption>
              </figure>
            )}

            {document.status === 'processing' && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
                <span className="flex items-center gap-2">
                  <Loader2 className="size-3.5 animate-spin" />
                  This document is still being indexed. Refresh in a moment to
                  see its chunks.
                </span>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="rounded-md border border-sky-300 px-2 py-1 font-medium transition-colors hover:bg-sky-100 dark:border-sky-800 dark:hover:bg-sky-950"
                >
                  Refresh
                </button>
              </div>
            )}

            {document.status === 'failed' && (
              <div
                role="alert"
                className="mt-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <p>
                  {document.error_message ||
                    'This document could not be processed.'}
                </p>
              </div>
            )}

            {document.status === 'ready' && graphStatus === 'failed' && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <span className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {document.graph_error ||
                      'Knowledge graph generation failed for this document.'}
                  </span>
                </span>
                <Link
                  to={`/graph?document=${encodeURIComponent(document.id)}`}
                  className="rounded-md border border-amber-300 px-2 py-1 font-medium transition-colors hover:bg-amber-100 dark:border-amber-800 dark:hover:bg-amber-950"
                >
                  Rebuild graph
                </Link>
              </div>
            )}

            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <Info className="mt-0.5 size-4 shrink-0" />
              <p>
                Below is the exact extracted text stored as indexed chunks in
                ChromaDB, with page or slide numbers and chunk order. The
                original uploaded file is kept in a local originals folder for
                preview and re-indexing; all chunks remain searchable for RAG
                answers, semantic search, and knowledge graph evidence.
              </p>
            </div>

            <section className="mt-8">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-medium">
                  Indexed chunks ({detail.total_chunks})
                </h3>
                {detail.chunks.length < detail.total_chunks && (
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    Showing {detail.chunks.length} of {detail.total_chunks}
                  </span>
                )}
              </div>

              {detail.chunks.length === 0 ? (
                <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center dark:border-slate-700 dark:bg-slate-900">
                  <p className="text-sm font-medium">No indexed chunks</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {document.status === 'failed'
                      ? 'Nothing from this file could be indexed.'
                      : 'Chunks will appear here once processing finishes.'}
                  </p>
                </div>
              ) : (
                <ol className="mt-3 space-y-3">
                  {detail.chunks.map((chunk) => {
                    const isHighlighted =
                      highlightedChunk === chunk.chunk_index
                    const locationLabel = isPpt ? 'Slide' : 'Page'
                    return (
                      <li
                        key={chunk.chunk_index}
                        id={`chunk-${chunk.chunk_index}`}
                        className={`rounded-xl border p-4 transition-colors ${
                          isHighlighted
                            ? 'border-indigo-400 bg-indigo-50/60 ring-2 ring-indigo-500/30 dark:border-indigo-500 dark:bg-indigo-950/30'
                            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Chunk {chunk.chunk_index + 1}
                          </span>
                          {chunk.page != null && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {isPpt
                                ? `${locationLabel} ${chunk.page}`
                                : isImage
                                  ? `OCR text · Page ${chunk.page}`
                                  : `${locationLabel} ${chunk.page}`}
                            </span>
                          )}
                          {isImage && chunk.page == null && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              Image OCR text
                            </span>
                          )}
                          {isWeb && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              Web source text
                            </span>
                          )}
                          {isHighlighted && (
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                              Cited excerpt
                            </span>
                          )}
                        </div>
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                          {chunk.content}
                        </p>
                      </li>
                    )
                  })}
                </ol>
              )}
            </section>
          </>
        ) : null}
      </div>
    </div>
  )
}
