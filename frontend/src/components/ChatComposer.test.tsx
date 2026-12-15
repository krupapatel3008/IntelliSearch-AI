import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { ChatComposer } from './ChatComposer'

function ControlledComposer({
  onSubmit,
}: {
  onSubmit: (value: string) => void
}) {
  const [value, setValue] = useState('')
  return (
    <ChatComposer
      value={value}
      onChange={setValue}
      onSubmit={() => onSubmit(value)}
    />
  )
}

describe('ChatComposer', () => {
  it('disables send when empty and submits on Enter', () => {
    const onSubmit = vi.fn()
    render(<ControlledComposer onSubmit={onSubmit} />)

    const sendButton = screen.getByRole('button', { name: 'Send message' })
    expect(sendButton).toBeDisabled()

    const textarea = screen.getByLabelText('Message')
    fireEvent.change(textarea, { target: { value: 'Hello world' } })
    expect(sendButton).toBeEnabled()

    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledWith('Hello world')
  })

  it('does not submit on Shift+Enter or whitespace only', () => {
    const onSubmit = vi.fn()
    render(<ControlledComposer onSubmit={onSubmit} />)

    const textarea = screen.getByLabelText('Message')
    fireEvent.change(textarea, { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()

    fireEvent.change(textarea, { target: { value: 'line one' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
