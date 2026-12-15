import {
  Bot,
  Database,
  Globe,
  Monitor,
  Moon,
  Palette,
  Server,
  Sun,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'

import { BackendStatus } from '../components/BackendStatus'
import { OllamaStatus } from '../components/OllamaStatus'
import { WebSearchStatus } from '../components/WebSearchStatus'
import { useSettings } from '../hooks/useSettings'
import { useTheme } from '../hooks/useTheme'
import {
  MODEL_SUGGESTIONS,
  PROVIDER_LABELS,
  type LlmProvider,
  type ThemePreference,
} from '../types/settings'

const inputClasses =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'

const themeOptions: { value: ThemePreference; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

function clampNumber(
  value: string,
  min: number,
  max: number,
  fallback: number,
): number {
  const parsed = Number.parseInt(value, 10)
  if (Number.isNaN(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function Section({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {icon}
        </span>
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {description}
          </p>
        </div>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  )
}

export function SettingsPage() {
  const { settings, updateSettings } = useSettings()
  const { theme, setTheme } = useTheme()

  function handleProviderChange(provider: LlmProvider) {
    updateSettings({ provider, model: MODEL_SUGGESTIONS[provider][0] })
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 py-8 sm:px-6">
        <header>
          <h2 className="text-2xl font-semibold tracking-tight">Settings</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Personalize the interface and configure how the assistant responds.
          </p>
        </header>

        <Section
          icon={<Palette className="size-4" />}
          title="Appearance"
          description="Choose how IntelliSearch AI looks. System follows your macOS setting."
        >
          <div className="grid grid-cols-3 gap-2">
            {themeOptions.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value)}
                aria-pressed={theme === value}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  theme === value
                    ? 'border-indigo-500 bg-indigo-50 font-medium text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950/50 dark:text-indigo-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="size-4" />
                {label}
              </button>
            ))}
          </div>
        </Section>

        <Section
          icon={<Bot className="size-4" />}
          title="AI model"
          description="Pick the LLM provider and model used for chat and RAG answers."
        >
          <div className="space-y-4">
            <div>
              <label
                htmlFor="provider-select"
                className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Provider
              </label>
              <select
                id="provider-select"
                value={settings.provider}
                onChange={(event) =>
                  handleProviderChange(event.target.value as LlmProvider)
                }
                className={inputClasses}
              >
                {(Object.keys(PROVIDER_LABELS) as LlmProvider[]).map((provider) => (
                  <option key={provider} value={provider}>
                    {PROVIDER_LABELS[provider]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="model-input"
                className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Model
              </label>
              <input
                id="model-input"
                type="text"
                list="model-suggestions"
                value={settings.model}
                onChange={(event) => updateSettings({ model: event.target.value })}
                placeholder={MODEL_SUGGESTIONS[settings.provider][0]}
                className={inputClasses}
              />
              <datalist id="model-suggestions">
                {MODEL_SUGGESTIONS[settings.provider].map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </div>

            {settings.provider === 'ollama' && (
              <OllamaStatus model={settings.model} />
            )}

            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <strong>Ollama (Local AI)</strong> is the default provider and
              runs entirely on your machine — no cloud API key is needed. Cloud
              providers are optional and only used if you select them. API keys
              are read from <code>backend/.env</code> on the server and are
              never stored in the browser or sent to the frontend.
            </p>
          </div>
        </Section>

        <Section
          icon={<Globe className="size-4" />}
          title="Web search"
          description="Web mode runs a live search and streams a summarized answer with cited sources."
        >
          <div className="mb-3">
            <WebSearchStatus />
          </div>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
            Web search uses Tavily. Add <code>TAVILY_API_KEY</code> to{' '}
            <code>backend/.env</code> and restart the backend (the key is never
            sent to the browser). <code>SEARCH_PROVIDER</code> defaults to{' '}
            <code>tavily</code> and <code>WEB_SEARCH_MAX_RESULTS</code> controls
            how many results are retrieved (default 5). Search results are
            treated as untrusted reference data, and answers are grounded only
            in them.
          </p>
        </Section>

        <Section
          icon={<Database className="size-4" />}
          title="Document retrieval"
          description="Chunking and top-K settings used when processing documents and answering in Documents mode."
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="chunk-size-input"
                className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Chunk size (chars)
              </label>
              <input
                id="chunk-size-input"
                type="number"
                min={200}
                max={4000}
                step={100}
                value={settings.chunkSize}
                onChange={(event) =>
                  updateSettings({
                    chunkSize: clampNumber(
                      event.target.value,
                      200,
                      4000,
                      settings.chunkSize,
                    ),
                  })
                }
                className={inputClasses}
              />
            </div>
            <div>
              <label
                htmlFor="chunk-overlap-input"
                className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Chunk overlap (chars)
              </label>
              <input
                id="chunk-overlap-input"
                type="number"
                min={0}
                max={1000}
                step={20}
                value={settings.chunkOverlap}
                onChange={(event) =>
                  updateSettings({
                    chunkOverlap: clampNumber(
                      event.target.value,
                      0,
                      1000,
                      settings.chunkOverlap,
                    ),
                  })
                }
                className={inputClasses}
              />
            </div>
            <div>
              <label
                htmlFor="top-k-input"
                className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Top-K results
              </label>
              <input
                id="top-k-input"
                type="number"
                min={1}
                max={20}
                step={1}
                value={settings.topK}
                onChange={(event) =>
                  updateSettings({
                    topK: clampNumber(event.target.value, 1, 20, settings.topK),
                  })
                }
                className={inputClasses}
              />
            </div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Chunk size and overlap apply to newly uploaded documents. Top-K
            controls how many document excerpts are retrieved for each
            Documents-mode question.
          </p>
        </Section>

        <Section
          icon={<Server className="size-4" />}
          title="System status"
          description="Connection between this frontend and the FastAPI backend."
        >
          <BackendStatus detailed />
          <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            The frontend calls the backend through the <code>/api</code> path. In
            development, Vite proxies <code>/api</code> to{' '}
            <code>http://127.0.0.1:8000</code>.
          </p>
        </Section>
      </div>
    </div>
  )
}
