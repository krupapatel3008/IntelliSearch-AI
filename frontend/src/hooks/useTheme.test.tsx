import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'

import { SettingsProvider } from './useSettings'
import { useTheme } from './useTheme'

const wrapper = ({ children }: { children: ReactNode }) => (
  <SettingsProvider>{children}</SettingsProvider>
)

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.classList.remove('dark')
  })

  it('resolves the system theme and toggles the dark class', () => {
    const { result } = renderHook(() => useTheme(), { wrapper })

    expect(result.current.resolvedTheme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    act(() => result.current.setTheme('dark'))

    expect(result.current.resolvedTheme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    const stored = JSON.parse(
      localStorage.getItem('intellisearch-settings-v1') ?? '{}',
    ) as { theme?: string }
    expect(stored.theme).toBe('dark')
  })
})
