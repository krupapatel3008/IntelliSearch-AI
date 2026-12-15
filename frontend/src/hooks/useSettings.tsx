import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

import type { UserSettings } from '../types/settings'

const STORAGE_KEY = 'intellisearch-settings-v1'

export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'system',
  provider: 'ollama',
  model: 'llama3.2',
  chunkSize: 800,
  chunkOverlap: 120,
  topK: 5,
  chatMode: 'chat',
}

function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    const parsed = JSON.parse(raw) as Partial<UserSettings>
    const merged = { ...DEFAULT_SETTINGS, ...parsed }
    if (
      merged.chatMode !== 'chat' &&
      merged.chatMode !== 'documents' &&
      merged.chatMode !== 'web'
    ) {
      merged.chatMode = 'chat'
    }
    return merged
  } catch {
    return DEFAULT_SETTINGS
  }
}

interface SettingsContextValue {
  settings: UserSettings
  updateSettings: (patch: Partial<UserSettings>) => void
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<UserSettings>(loadSettings)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  }, [settings])

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((current) => ({ ...current, ...patch }))
  }, [])

  const value = useMemo(
    () => ({ settings, updateSettings }),
    [settings, updateSettings],
  )

  return (
    <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
  )
}

export function useSettings() {
  const context = useContext(SettingsContext)
  if (!context) {
    throw new Error('useSettings must be used within SettingsProvider')
  }
  return context
}
