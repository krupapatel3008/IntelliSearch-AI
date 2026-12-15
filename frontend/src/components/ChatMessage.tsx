import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import { useState } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'

import type { ChatMessage as ChatMessageType, Citation } from '../types/chat'
import { isImageFileType, isPptFileType } from '../utils/files'
import { MarkdownRenderer } from './MarkdownRenderer'

const actionButtonClasses =
  'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'

interface ChatMessageProps {
  message: ChatMessageType
  isStreaming?: boolean
  statusText?: string
  onRegenerate?: () => void
  onShowSources?: (message: ChatMessageType) => void
}

function citationMeta(citation: Citation): string {
  if (isPptFileType(citation.file_type) && citation.slide != null) {
    return ` · Slide ${citation.slide}`
  }
  if (citation.slide != null) return ` · Slide ${citation.slide}`
  if (citation.page != null) return ` · Page ${citation.page}`
  if (isImageFileType(citation.file_type)) return ' · Image OCR'
  return ''
}

function CitationChip({ citation }: { citation: Citation }) {
  const inRouter = useInRouterContext()
  const content = (
    <>
      {citation.source_type === 'web' ? (
        <Globe className="size-3 shrink-0" />
      ) : (
        <FileText className="size-3 shrink-0" />
      )}
      <span className="max-w-[220px] truncate">
        [{citation.id}] {citation.title}
      </span>
      <span className="shrink-0 text-slate-400">
        {citationMeta(citation)}
      </span>
    </>
  )
  const className =
    'inline-flex max-w-full items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-700 dark:hover:text-indigo-400'

  if (citation.source_type === 'web' && citation.url) {
    return (
      <a
        href={citation.url}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        title={citation.title}
      >
        {content}
        <ExternalLink className="size-2.5 shrink-0" />
      </a>
    )
  }
  if (citation.source_type === 'document' && citation.document_id) {
    const to = `/documents/${citation.document_id}${
      citation.chunk_index != null ? `?chunk=${citation.chunk_index}` : ''
    }`
    if (inRouter) {
      return (
        <Link to={to} className={className} title={citation.title}>
          {content}
        </Link>
      )
    }
    return (
      <a href={to} className={className} title={citation.title}>
        {content}
      </a>
    )
  }
  return (
    <span className={className} title={citation.title}>
      {content}
    </span>
  )
}

export function ChatMessage({
  message,
  isStreaming = false,
  statusText,
  onRegenerate,
  onShowSources,
}: ChatMessageProps) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // The Clipboard API is unavailable on insecure origins; ignore.
    }
  }

  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm">
          {message.content}
        </div>
      </div>
    )
  }

  const citations = message.citations ?? []

  if (isStreaming) {
    return (
      <div className="flex gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white"
        >
          <Sparkles className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          {message.content ? (
            <MarkdownRenderer content={message.content} />
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Thinking…
            </p>
          )}
          <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
            <Loader2 className="size-3.5 animate-spin" />
            {statusText ?? 'Generating answer…'}
          </div>
        </div>
      </div>
    )
  }

  const hasWeb = citations.some((citation) => citation.source_type === 'web')
  const hasDocuments = citations.some(
    (citation) => citation.source_type === 'document',
  )
  const groundedLabel =
    hasWeb && hasDocuments
      ? 'Grounded in documents + web'
      : hasWeb
        ? 'Grounded in web sources'
        : hasDocuments
          ? 'Grounded in your documents'
          : null

  return (
    <div className="flex gap-3">
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white"
      >
        <Sparkles className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <MarkdownRenderer content={message.content} />
        {citations.length > 0 && (
          <div
            className="mt-2 flex flex-wrap items-center gap-1.5"
            aria-label="Citations"
          >
            {citations.map((citation) => (
              <CitationChip key={citation.id} citation={citation} />
            ))}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            title="Copy answer"
            className={actionButtonClasses}
          >
            {copied ? (
              <Check className="size-3.5 text-emerald-600" />
            ) : (
              <Copy className="size-3.5" />
            )}
            {copied ? 'Copied' : 'Copy'}
          </button>
          {onRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              title="Regenerate answer"
              className={actionButtonClasses}
            >
              <RotateCcw className="size-3.5" />
              Regenerate
            </button>
          )}
          {citations.length > 0 && onShowSources && (
            <button
              type="button"
              onClick={() => onShowSources(message)}
              title="Show sources"
              className={actionButtonClasses}
            >
              {citations[0].source_type === 'web' ? (
                <Globe className="size-3.5" />
              ) : (
                <FileText className="size-3.5" />
              )}
              Sources ({citations.length})
            </button>
          )}
          {groundedLabel && (
            <span className="ml-1 text-[11px] text-slate-400 dark:text-slate-500">
              {groundedLabel}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
