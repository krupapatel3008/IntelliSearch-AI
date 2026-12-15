import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'

import type { DocumentStatus } from '../types/document'

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  if (status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-950 dark:text-sky-300">
        <Loader2 className="size-3 animate-spin" />
        Processing
      </span>
    )
  }
  if (status === 'ready') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
        <CheckCircle2 className="size-3" />
        Ready
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-950 dark:text-red-300">
      <AlertCircle className="size-3" />
      Failed
    </span>
  )
}
