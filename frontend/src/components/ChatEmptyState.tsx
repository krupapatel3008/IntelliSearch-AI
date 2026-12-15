import { BookOpen, Code2, FileText, Globe, Search } from 'lucide-react'

import type { ChatMode } from '../types/settings'

const suggestions: {
  icon: typeof Globe
  title: string
  description: string
  prompt: string
  mode?: ChatMode
}[] = [
  {
    icon: Globe,
    title: 'Search the web',
    description: 'Latest developments in open-source LLMs',
    prompt: 'What are the latest developments in open-source LLMs?',
    mode: 'web',
  },
  {
    icon: FileText,
    title: 'Ask your documents',
    description: 'Summarize key findings from a PDF',
    prompt: 'Summarize the key findings of my uploaded document.',
    mode: 'documents',
  },
  {
    icon: BookOpen,
    title: 'Explain a concept',
    description: 'RAG with a simple example',
    prompt: 'Explain Retrieval-Augmented Generation (RAG) with a simple example.',
  },
  {
    icon: Code2,
    title: 'Write some code',
    description: 'FastAPI streaming endpoint',
    prompt: 'Show me a Python FastAPI endpoint that streams a response.',
  },
]

export function ChatEmptyState({
  onSelectSuggestion,
}: {
  onSelectSuggestion: (prompt: string, mode?: ChatMode) => void
}) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-2xl text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/20">
          <Search className="size-6" />
        </span>
        <h2 className="mt-5 text-2xl font-semibold tracking-tight sm:text-3xl">
          What would you like to research?
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
          Ask a question, search the web with citations, or explore your uploaded
          documents.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          {suggestions.map(({ icon: Icon, title, description, prompt, mode }) => (
            <button
              key={title}
              type="button"
              onClick={() => onSelectSuggestion(prompt, mode)}
              className="group flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-all hover:border-indigo-300 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 transition-colors group-hover:bg-indigo-50 group-hover:text-indigo-600 dark:bg-slate-800 dark:text-slate-300 dark:group-hover:bg-indigo-950 dark:group-hover:text-indigo-300">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{title}</span>
                <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
                  {description}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
