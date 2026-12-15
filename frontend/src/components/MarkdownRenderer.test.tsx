import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { MarkdownRenderer } from './MarkdownRenderer'

describe('MarkdownRenderer', () => {
  it('renders headings, lists, and bold text', () => {
    render(
      <MarkdownRenderer
        content={'## Answer\n\n- **RAG** combines retrieval\n- with generation'}
      />,
    )

    expect(
      screen.getByRole('heading', { level: 2, name: 'Answer' }),
    ).toBeInTheDocument()
    expect(screen.getByText('RAG').tagName).toBe('STRONG')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('highlights fenced code blocks', () => {
    const { container } = render(
      <MarkdownRenderer
        content={'```python\ndef hello():\n    return "hi"\n```'}
      />,
    )

    const code = container.querySelector('pre code')
    expect(code).not.toBeNull()
    expect(code?.className).toContain('hljs')
    expect(code?.textContent).toContain('def hello()')
  })
})
