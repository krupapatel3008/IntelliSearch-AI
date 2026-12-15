import {
  Check,
  Database,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { saveWebSources } from '../services/api'
import type { ChatMessage, Citation } from '../types/chat'
import type { WebSourceSaveResponse } from '../types/web'
import { isImageFileType, isPptFileType } from '../utils/files'

interface SourcesPanelProps {
  message: ChatMessage | null
  onClose: () => void
}

function citationTypeLabel(citation: Citation): string {
  if (citation.source_type === 'web') {
    return citation.document_id ? 'Saved web source' : 'Web'
  }
  if (isPptFileType(citation.file_type)) return 'PPT / PPTX'
  if (isImageFileType(citation.file_type)) return 'Image OCR'
  if (citation.file_type === 'pdf') return 'PDF'
  return 'Document'
}

function citationLocation(citation: Citation): string | null {
  if (citation.slide != null) return `· Slide ${citation.slide}`
  if (citation.page != null) return `· Page ${citation.page}`
  return null
}

export function SourcesPanel({ message, onClose }: SourcesPanelProps) {
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveResult, setSaveResult] = useState<WebSourceSaveResponse | null>(
    null,
  )
  const messageId = message?.id ?? null

  useEffect(() => {
    setSelected(new Set())
    setSaveError(null)
    setSaveResult(null)
    setIsSaving(false)
  }, [messageId])

  if (!message) return null

  const citations = message.citations ?? []
  const selectableWeb = citations.filter(
    (citation) => citation.source_type === 'web' && Boolean(citation.url),
  )

  function toggleSelection(id: number) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  async function handleSaveWebSources() {
    const chosen = citations.filter(
      (citation) => selected.has(citation.id) && citation.url,
    )
    if (chosen.length === 0 || isSaving) return
    setSaveError(null)
    setSaveResult(null)
    setIsSaving(true)
    try {
      const response = await saveWebSources(
        chosen.map((citation) => ({
          title: citation.title.slice(0, 300),
          url: citation.url ?? '',
          content: (citation.snippet ?? '').slice(0, 10_000),
          published_date: citation.published_date ?? null,
        })),
      )
      setSaveResult(response)
      setSelected(new Set())
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Could not save the selected web results.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        aria-label="Sources"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold">Sources</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {citations.length} cited{' '}
              {citations.length === 1 ? 'source' : 'sources'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sources panel"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {citations.map((citation) => {
            const isWeb = citation.source_type === 'web'
            const canSave = isWeb && Boolean(citation.url)
            const location = citationLocation(citation)
            const isSelected = selected.has(citation.id)
            return (
              <article
                key={citation.id}
                className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800"
              >
                <div className="flex items-start gap-2.5">
                  {canSave ? (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      aria-label={`Select web source ${citation.id}: ${citation.title}`}
                      onClick={() => toggleSelection(citation.id)}
                      className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-300 bg-white text-transparent hover:border-indigo-400 dark:border-slate-600 dark:bg-slate-950'
                      }`}
                    >
                      <Check className="size-3.5" />
                    </button>
                  ) : (
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-indigo-50 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      {citation.id}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                      {isWeb ? (
                        <Globe className="size-3.5" />
                      ) : (
                        <FileText className="size-3.5" />
                      )}
                      {citationTypeLabel(citation)}
                      {location && <span>{location}</span>}
                      {isWeb && citation.published_date && (
                        <span>· {citation.published_date}</span>
                      )}
                    </div>
                    <div className="mt-1 flex items-start gap-1.5">
                      {canSave && (
                        <span className="mt-0.5 text-[11px] font-semibold text-slate-400">
                          [{citation.id}]
                        </span>
                      )}
                      {citation.url ? (
                        <a
                          href={citation.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start gap-1 break-words text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          <span className="break-words">{citation.title}</span>
                          <ExternalLink className="mt-0.5 size-3.5 shrink-0" />
                        </a>
                      ) : (
                        <p className="break-words text-sm font-medium">
                          {citation.title}
                        </p>
                      )}
                    </div>
                    {isWeb && citation.url && (
                      <p className="mt-0.5 break-all text-[11px] text-slate-400 dark:text-slate-500">
                        {citation.url}
                      </p>
                    )}
                    {citation.snippet && (
                      <p className="mt-1.5 line-clamp-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {citation.snippet}
                      </p>
                    )}
                    {citation.document_id && (
                      <Link
                        to={`/documents/${citation.document_id}${
                          citation.chunk_index != null
                            ? `?chunk=${citation.chunk_index}`
                            : ''
                        }`}
                        onClick={onClose}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        {isWeb ? 'Open stored copy' : 'Open source'}
                        <ExternalLink className="size-3" />
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            )
          })}

          {selectableWeb.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                <Database className="size-3.5 text-indigo-500" />
                Save web results to your knowledge base
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                Tick the web sources you want to keep. Nothing is saved until you
                click the button below. Saved pages are indexed for semantic
                search, document RAG, and knowledge graph extraction.
              </p>
              <button
                type="button"
                onClick={() => void handleSaveWebSources()}
                disabled={selected.size === 0 || isSaving}
                className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSaving ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Database className="size-3.5" />
                )}
                Add Web Results to Knowledge Base
                {selected.size > 0 ? ` (${selected.size})` : ''}
              </button>
              {saveError && (
                <p
                  role="alert"
                  className="mt-2 text-xs text-red-600 dark:text-red-400"
                >
                  {saveError}
                </p>
              )}
              {saveResult && (
                <div className="mt-2 space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    Saved {saveResult.saved_count} of {saveResult.results.length}{' '}
                    selected web{' '}
                    {saveResult.results.length === 1 ? 'result' : 'results'}.
                  </p>
                  <ul className="space-y-1">
                    {saveResult.results.map((result, index) => (
                      <li
                        key={`${result.url}-${index}`}
                        className="rounded-md bg-white px-2 py-1.5 text-[11px] text-slate-600 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <span className="font-medium capitalize">
                          {result.status}
                        </span>
                        {result.message ? ` · ${result.message}` : ''}
                        {result.document && (
                          <Link
                            to={`/documents/${result.document.id}`}
                            onClick={onClose}
                            className="ml-1 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            Open document
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>
      </aside>
    </>
  )
}
