import {
  AlertCircle,
  ArrowRight,
  FileText,
  Globe,
  Loader2,
  Search,
  SearchCode,
} from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { semanticSearch } from '../services/api'
import type { SemanticSearchResult } from '../types/search'
import { isImageFileType, isPptFileType } from '../utils/files'

const TOP_K_OPTIONS = [5, 10, 20]

function similarityPercent(similarity: number): number {
  return Math.max(0, Math.min(100, Math.round(similarity * 100)))
}

export function SemanticSearchPage() {
  const [query, setQuery] = useState('')
  const [topK, setTopK] = useState(10)
  const [results, setResults] = useState<SemanticSearchResult[] | null>(null)
  const [searchedQuery, setSearchedQuery] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)

  async function runSearch(event?: FormEvent) {
    event?.preventDefault()
    const cleaned = query.trim()
    if (!cleaned) {
      setValidationError('Enter a search query to search your documents.')
      return
    }
    setValidationError(null)
    setError(null)
    setIsSearching(true)
    try {
      const response = await semanticSearch({ query: cleaned, topK })
      setResults(response.results)
      setSearchedQuery(response.query)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Semantic search failed.')
    } finally {
      setIsSearching(false)
    }
  }

  const inputClasses =
    'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header>
          <h2 className="text-2xl font-semibold tracking-tight">
            Semantic search
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Find the most relevant excerpts from your PDFs, slides, OCR images,
            and saved web sources by meaning, not just keywords. Results are
            ranked by embedding similarity.
          </p>
        </header>

        <form onSubmit={(event) => void runSearch(event)} className="mt-6">
          <label
            htmlFor="semantic-query"
            className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            Search query
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="semantic-query"
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="e.g. How does the project store meeting notes?"
              maxLength={2000}
              className={inputClasses}
            />
            <label htmlFor="semantic-top-k" className="sr-only">
              Number of results
            </label>
            <select
              id="semantic-top-k"
              value={topK}
              onChange={(event) => setTopK(Number(event.target.value))}
              className={`${inputClasses} sm:w-36`}
            >
              {TOP_K_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  Top {option}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={isSearching}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSearching ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Search className="size-4" />
              )}
              {isSearching ? 'Searching…' : 'Search'}
            </button>
          </div>
          {validationError && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
              {validationError}
            </p>
          )}
          {error && (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
            >
              <span className="flex items-center gap-1.5">
                <AlertCircle className="size-3.5 shrink-0" />
                {error}
              </span>
              <button
                type="button"
                onClick={() => void runSearch()}
                className="rounded-md border border-red-300 px-2 py-1 font-medium transition-colors hover:bg-red-100 dark:border-red-800 dark:hover:bg-red-950"
              >
                Try again
              </button>
            </div>
          )}
        </form>

        {isSearching && (
          <div className="mt-8 flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-6 py-12 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            <Loader2 className="size-4 animate-spin" />
            Searching your documents…
          </div>
        )}

        {!isSearching && results === null && !error && (
          <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center dark:border-slate-700 dark:bg-slate-900">
            <span className="mx-auto flex size-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300">
              <SearchCode className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium">
              Search your indexed knowledge
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              Your query is embedded locally with a 384-dimension Sentence
              Transformers model, compared with every stored chunk in ChromaDB
              using cosine similarity, and ranked by relevance.
            </p>
            <Link
              to="/documents"
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Upload or manage documents
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        )}

        {!isSearching && results !== null && (
          <section className="mt-8" aria-label="Search results">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-medium">
                {results.length}{' '}
                {results.length === 1 ? 'result' : 'results'} for{' '}
                <span className="text-indigo-600 dark:text-indigo-400">
                  “{searchedQuery}”
                </span>
              </h3>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                Ranked by cosine similarity
              </span>
            </div>

            {results.length === 0 ? (
              <div className="mt-3 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
                <Search className="size-7 text-slate-400" />
                <p className="mt-3 text-sm font-medium">No matching excerpts</p>
                <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                  No indexed chunks matched that query. Try different wording,
                  or upload documents first.
                </p>
                <Link
                  to="/documents"
                  className="mt-4 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  Manage documents
                </Link>
              </div>
            ) : (
              <ul className="mt-3 space-y-3">
                {results.map((result) => {
                  const percent = similarityPercent(result.similarity)
                  const sourceUrl = `/documents/${result.document_id}?chunk=${result.chunk_index}`
                  const isPpt = isPptFileType(result.file_type)
                  const isImage = isImageFileType(result.file_type)
                  const isWeb = result.file_type === 'web'
                  return (
                    <li key={result.chunk_id}>
                      <article className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {isWeb ? (
                                <Globe className="size-4 shrink-0 text-slate-400" />
                              ) : (
                                <FileText className="size-4 shrink-0 text-slate-400" />
                              )}
                              <Link
                                to={sourceUrl}
                                className="min-w-0 break-words text-sm font-medium hover:text-indigo-600 hover:underline dark:hover:text-indigo-400"
                              >
                                {result.filename}
                              </Link>
                              {result.page != null && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                  {isPpt ? `Slide ${result.page}` : `Page ${result.page}`}
                                </span>
                              )}
                              {isImage && (
                                <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-900/50 dark:text-violet-300">
                                  Image OCR
                                </span>
                              )}
                              {isWeb && (
                                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
                                  Web source
                                </span>
                              )}
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                Chunk {result.chunk_index + 1}
                              </span>
                            </div>
                          </div>
                          <div className="w-28 shrink-0 text-right">
                            <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                              Similarity {percent}%
                            </p>
                            <div
                              className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                              aria-hidden="true"
                            >
                              <div
                                className="h-full rounded-full bg-indigo-500"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </div>
                        </div>
                        <p className="mt-2.5 line-clamp-5 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                          {result.content}
                        </p>
                        <Link
                          to={sourceUrl}
                          className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          {isWeb ? 'Open source web page' : 'Open source document'}
                          <ArrowRight className="size-3.5" />
                        </Link>
                      </article>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="mt-4 text-[11px] leading-relaxed text-slate-400 dark:text-slate-500">
              Similarity is the cosine similarity between the query embedding
              and each chunk embedding, shown as a percentage.
            </p>
          </section>
        )}
      </div>
    </div>
  )
}
