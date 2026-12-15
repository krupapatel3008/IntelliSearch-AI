import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { ChatMessage } from './ChatMessage'
import type { ChatMessage as ChatMessageType } from '../types/chat'

const assistantMessage: ChatMessageType = {
  id: 'm2',
  conversation_id: 'c1',
  role: 'assistant',
  content: 'The answer is **42**.',
  created_at: '2026-12-14T10:00:00Z',
}

describe('ChatMessage', () => {
  it('renders copy and regenerate actions for a finished answer', async () => {
    const onRegenerate = vi.fn()
    render(<ChatMessage message={assistantMessage} onRegenerate={onRegenerate} />)

    expect(screen.getByTitle('Copy answer')).toBeInTheDocument()
    const regenerateButton = screen.getByTitle('Regenerate answer')
    await userEvent.click(regenerateButton)
    expect(onRegenerate).toHaveBeenCalledTimes(1)
  })

  it('hides regenerate when no callback is provided', () => {
    render(<ChatMessage message={assistantMessage} />)

    expect(screen.getByTitle('Copy answer')).toBeInTheDocument()
    expect(screen.queryByTitle('Regenerate answer')).not.toBeInTheDocument()
  })

  it('shows a generating indicator while streaming without action buttons', () => {
    render(
      <ChatMessage
        message={{ ...assistantMessage, content: '' }}
        isStreaming
        onRegenerate={vi.fn()}
      />,
    )

    expect(screen.getByText('Thinking…')).toBeInTheDocument()
    expect(screen.getByText('Generating answer…')).toBeInTheDocument()
    expect(screen.queryByTitle('Copy answer')).not.toBeInTheDocument()
    expect(screen.queryByTitle('Regenerate answer')).not.toBeInTheDocument()
  })

  it('renders streamed markdown content while streaming', () => {
    render(
      <ChatMessage
        message={{ ...assistantMessage, content: 'Partial answer' }}
        isStreaming
      />,
    )

    expect(screen.getByText('Partial answer')).toBeInTheDocument()
    expect(screen.getByText('Generating answer…')).toBeInTheDocument()
  })

  it('shows custom streaming progress text such as web search status', () => {
    render(
      <ChatMessage
        message={{ ...assistantMessage, content: '' }}
        isStreaming
        statusText="Searching the web…"
      />,
    )

    expect(screen.getByText('Searching the web…')).toBeInTheDocument()
  })

  it('renders clickable document and web citation chips with source labels', () => {
    const citedMessage: ChatMessageType = {
      ...assistantMessage,
      citations: [
        {
          id: 1,
          title: 'AI_Research.pptx',
          source_type: 'document',
          page: 5,
          slide: 5,
          file_type: 'pptx',
          document_id: 'd1',
          chunk_index: 2,
        },
        {
          id: 2,
          title: 'Example Article',
          source_type: 'web',
          url: 'https://example.com/article',
          snippet: 'Snippet',
        },
      ],
    }
    render(
      <MemoryRouter>
        <ChatMessage message={citedMessage} onShowSources={vi.fn()} />
      </MemoryRouter>,
    )

    const documentChip = screen.getByRole('link', {
      name: /\[1\] AI_Research\.pptx/,
    })
    expect(documentChip).toHaveAttribute('href', '/documents/d1?chunk=2')
    expect(documentChip).toHaveTextContent('Slide 5')

    const webChip = screen.getByRole('link', { name: /\[2\] Example Article/ })
    expect(webChip).toHaveAttribute('href', 'https://example.com/article')
    expect(webChip).toHaveAttribute('target', '_blank')

    expect(screen.getByText('Grounded in documents + web')).toBeInTheDocument()
  })
})
