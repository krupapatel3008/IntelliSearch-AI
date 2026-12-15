import { ArrowUp, Loader2 } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent } from 'react'

interface ChatComposerProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  placeholder?: string
  isBusy?: boolean
}

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  placeholder = 'Ask anything, search the web, or query your documents…',
  isBusy = false,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`
  }, [value])

  const canSubmit = value.trim().length > 0 && !isBusy

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (canSubmit) onSubmit()
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm transition-shadow focus-within:border-indigo-400 focus-within:ring-4 focus-within:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-900 dark:focus-within:border-indigo-500">
      <label htmlFor="chat-composer-input" className="sr-only">
        Message
      </label>
      <textarea
        id="chat-composer-input"
        ref={textareaRef}
        rows={1}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="block max-h-[200px] w-full resize-none bg-transparent px-4 pb-2 pt-3.5 text-sm leading-relaxed text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
      />
      <div className="flex items-center justify-between gap-3 px-3 pb-3">
        <span className="hidden text-xs text-slate-400 dark:text-slate-500 sm:block">
          Enter to send · Shift+Enter for a new line
        </span>
        <button
          type="button"
          onClick={onSubmit}
          disabled={!canSubmit}
          aria-label="Send message"
          className="ml-auto flex size-9 items-center justify-center rounded-full bg-indigo-600 text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-700 dark:disabled:text-slate-500"
        >
          {isBusy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <ArrowUp className="size-4" />
          )}
        </button>
      </div>
    </div>
  )
}
