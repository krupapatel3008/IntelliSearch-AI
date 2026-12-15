import {
  AlertCircle,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Info,
  Loader2,
  RefreshCw,
  SearchCode,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { DocumentStatusBadge } from '../components/DocumentStatusBadge'
import { UploadDropzone } from '../components/UploadDropzone'
import { useSettings } from '../hooks/useSettings'
import {
  deleteDocument,
  listDocuments,
  rebuildKnowledgeGraph,
  uploadDocument,
} from '../services/api'
import type { DocumentItem } from '../types/document'
import {
  formatFileSize,
  isPptFileType,
  validateUploadFile,
} from '../utils/files'

const POLL_INTERVAL_MS = 1500

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function isWebSource(document: DocumentItem): boolean {
  return document.source_type === 'web' || document.file_type === 'web'
}

function documentMeta(document: DocumentItem): string {
  const parts: string[] = []
  if (isWebSource(document)) {
    parts.push('Web source')
  } else {
    parts.push(
      formatFileSize(document.size_bytes),
      document.file_type.toUpperCase(),
    )
    if (isPptFileType(document.file_type) && document.slide_count != null) {
      parts.push(
        `${document.slide_count} ${document.slide_count === 1 ? 'slide' : 'slides'}`,
      )
    } else if (document.page_count != null) {
      parts.push(
        `${document.page_count} ${document.page_count === 1 ? 'page' : 'pages'}`,
      )
    }
  }
  if (document.chunk_count != null) {
    parts.push(
      `${document.chunk_count} ${document.chunk_count === 1 ? 'chunk' : 'chunks'}`,
    )
  }
  const date = formatDate(document.created_at)
  if (date) parts.push(date)
  return parts.join(' · ')
}

function graphStatusLabel(status: string | undefined): string | null {
  if (status === 'completed') return 'Graph: ready'
  if (status === 'processing') return 'Graph: processing'
  if (status === 'failed') return 'Graph: failed'
  if (status === 'pending') return 'Graph: pending'
  return null
}

export function DocumentsPage() {
  const { settings } = useSettings()
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [uploading, setUploading] = useState<{ id: string; name: string }[]>([])
  const [deletingIds, setDeletingIds] = useState<string[]>([])
  const [graphRetryingIds, setGraphRetryingIds] = useState<string[]>([])

  const refresh = useCallback(async () => {
    setLoadError(null)
    try {
      setDocuments(await listDocuments())
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Failed to load documents',
      )
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const hasProcessing = documents.some(
    (document) =>
      document.status === 'processing' || document.graph_status === 'processing',
  )

  useEffect(() => {
    if (!hasProcessing) return
    let cancelled = false
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const next = await listDocuments()
          if (!cancelled) setDocuments(next)
        } catch {
          // Keep the current list; the next poll or a manual retry will refresh.
        }
      })()
    }, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [hasProcessing])

  async function handleFilesSelected(files: File[]) {
    const nextErrors: string[] = []
    const accepted: File[] = []
    for (const file of files) {
      const error = validateUploadFile(file)
      if (error) {
        nextErrors.push(error)
      } else {
        accepted.push(file)
      }
    }
    setErrors(nextErrors)

    for (const file of accepted) {
      const uploadId = crypto.randomUUID()
      setUploading((current) => [...current, { id: uploadId, name: file.name }])
      try {
        const created = await uploadDocument(file, {
          chunkSize: settings.chunkSize,
          chunkOverlap: settings.chunkOverlap,
        })
        setDocuments((current) => [
          created,
          ...current.filter((document) => document.id !== created.id),
        ])
      } catch (err) {
        setErrors((current) => [
          ...current,
          err instanceof Error
            ? err.message
            : `Failed to upload "${file.name}".`,
        ])
      } finally {
        setUploading((current) =>
          current.filter((item) => item.id !== uploadId),
        )
      }
    }
  }

  async function handleDelete(document: DocumentItem) {
    setDeletingIds((current) => [...current, document.id])
    try {
      await deleteDocument(document.id)
      setDocuments((current) =>
        current.filter((item) => item.id !== document.id),
      )
    } catch (err) {
      setErrors((current) => [
        ...current,
        err instanceof Error
          ? err.message
          : `Failed to delete "${document.filename}".`,
      ])
    } finally {
      setDeletingIds((current) => current.filter((id) => id !== document.id))
    }
  }

  async function handleRetryGraph(document: DocumentItem) {
    setGraphRetryingIds((current) => [...current, document.id])
    try {
      await rebuildKnowledgeGraph({ documentId: document.id, force: true })
      await refresh()
    } catch (err) {
      setErrors((current) => [
        ...current,
        err instanceof Error
          ? err.message
          : `Failed to rebuild the graph for "${document.filename}".`,
      ])
    } finally {
      setGraphRetryingIds((current) =>
        current.filter((id) => id !== document.id),
      )
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Documents</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Upload PDF, PPT/PPTX, TXT, DOCX, or PNG/JPG/WEBP images and ask
              questions grounded in their content. Scanned pages, slides with
              pictures, and images are read with OCR.
            </p>
          </div>
          <Link
            to="/search"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <SearchCode className="size-3.5" />
            Semantic search
          </Link>
        </header>

        <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
          <Info className="mt-0.5 size-4 shrink-0" />
          <p>
            Files are processed on your server: text is extracted slide by slide
            or page by page, split into chunks, embedded locally, and indexed in
            ChromaDB. The original file is kept in a local originals folder for
            preview and re-indexing. Switch the chat mode to{' '}
            <strong>Documents</strong> to ask questions with citations, or use
            Semantic search to find relevant excerpts directly.
          </p>
        </div>

        <div className="mt-5">
          <UploadDropzone onSelect={(files) => void handleFilesSelected(files)} />
        </div>

        {errors.length > 0 && (
          <ul className="mt-4 space-y-2" role="alert">
            {errors.map((error, index) => (
              <li
                key={`${error}-${index}`}
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                {error}
              </li>
            ))}
          </ul>
        )}

        {uploading.length > 0 && (
          <section className="mt-8">
            <h3 className="text-sm font-medium">Uploading &amp; indexing</h3>
            <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {uploading.map((item) => (
                <li key={item.id} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <Loader2 className="size-4 shrink-0 animate-spin text-slate-400" />
                    <p className="truncate text-sm">{item.name}</p>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`Uploading ${item.name}`}
                    aria-valuetext="Uploading and indexing"
                    className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                  >
                    <div className="h-full w-2/3 animate-pulse rounded-full bg-indigo-500" />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Uploading, extracting text, and generating embeddings…
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium">
              Your documents
              {documents.length > 0 && (
                <span className="ml-1.5 text-slate-400 dark:text-slate-500">
                  ({documents.length})
                </span>
              )}
            </h3>
            {hasProcessing && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <Loader2 className="size-3 animate-spin" />
                Updating status…
              </span>
            )}
          </div>

          {isLoading ? (
            <div className="mt-3 flex items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-12 dark:border-slate-800 dark:bg-slate-900">
              <Loader2 className="size-5 animate-spin text-slate-400" />
              <span className="sr-only">Loading documents</span>
            </div>
          ) : loadError ? (
            <div className="mt-3 flex flex-col items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-6 py-10 text-center dark:border-slate-800 dark:bg-slate-900">
              <p className="text-sm text-red-600 dark:text-red-400">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => void refresh()}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm transition-colors hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                Retry
              </button>
            </div>
          ) : documents.length === 0 ? (
            <div className="mt-3 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
              <FolderOpen className="size-8 text-slate-400" />
              <p className="mt-3 text-sm font-medium">No documents yet</p>
              <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                Processed documents will appear here with their metadata, ready
                to be used in chat.
              </p>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {documents.map((document) => {
                const isDeleting = deletingIds.includes(document.id)
                const isRetryingGraph = graphRetryingIds.includes(document.id)
                const graphLabel =
                  document.status === 'ready'
                    ? graphStatusLabel(document.graph_status)
                    : null
                const isWeb = isWebSource(document)
                return (
                  <li
                    key={document.id}
                    className="flex items-start gap-3 px-4 py-3"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      {isWeb ? (
                        <Globe className="size-4" />
                      ) : (
                        <FileText className="size-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/documents/${document.id}`}
                          className="truncate text-sm font-medium hover:text-indigo-600 hover:underline dark:hover:text-indigo-400"
                          title={`View indexed chunks for ${document.filename}`}
                        >
                          {document.filename}
                        </Link>
                        <DocumentStatusBadge status={document.status} />
                        {document.ocr_used && (
                          <span
                            className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-900/50 dark:text-violet-300"
                            title={`Text extracted with OCR on ${document.ocr_page_count} ${
                              document.ocr_page_count === 1 ? 'page' : 'pages'
                            }${
                              document.ocr_confidence != null
                                ? ` (avg confidence ${document.ocr_confidence}%)`
                                : ''
                            }`}
                          >
                            OCR · {document.ocr_page_count}{' '}
                            {document.ocr_page_count === 1 ? 'page' : 'pages'}
                          </span>
                        )}
                        {document.ocr_used &&
                          document.ocr_confidence != null && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {Math.round(document.ocr_confidence)}% OCR
                              confidence
                            </span>
                          )}
                        {graphLabel && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              document.graph_status === 'failed'
                                ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                                : document.graph_status === 'completed'
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {document.graph_status === 'processing' && (
                              <Loader2 className="size-2.5 animate-spin" />
                            )}
                            {graphLabel}
                          </span>
                        )}
                        {document.status === 'ready' &&
                          document.graph_status === 'failed' && (
                            <button
                              type="button"
                              onClick={() => void handleRetryGraph(document)}
                              disabled={isRetryingGraph}
                              aria-label={`Retry graph for ${document.filename}`}
                              className="inline-flex items-center gap-1 rounded-full border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              {isRetryingGraph ? (
                                <Loader2 className="size-2.5 animate-spin" />
                              ) : (
                                <RefreshCw className="size-2.5" />
                              )}
                              Retry graph
                            </button>
                          )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {documentMeta(document)}
                      </p>
                      {isWeb && document.source_url && (
                        <a
                          href={document.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-flex max-w-full items-center gap-1 text-xs text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          <span className="truncate">{document.source_url}</span>
                          <ExternalLink className="size-3 shrink-0" />
                        </a>
                      )}
                      {document.status === 'failed' &&
                        document.error_message && (
                          <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                            {document.error_message}
                          </p>
                        )}
                      {document.status === 'ready' &&
                        document.graph_status === 'failed' &&
                        document.graph_error && (
                          <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                            {document.graph_error}
                          </p>
                        )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(document)}
                      disabled={isDeleting}
                      aria-label={`Delete ${document.filename}`}
                      className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-red-400"
                    >
                      {isDeleting ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-4" />
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
