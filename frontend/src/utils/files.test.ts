import { describe, expect, it } from 'vitest'

import { formatFileSize, validateUploadFile } from './files'

function makeFile(name: string, size: number): File {
  const file = new File(['x'], name)
  if (size !== file.size) {
    Object.defineProperty(file, 'size', { value: size })
  }
  return file
}

describe('validateUploadFile', () => {
  it('accepts PDF, TXT, DOCX, PPT/PPTX, and PNG/JPG/WEBP image files', () => {
    expect(validateUploadFile(makeFile('notes.pdf', 1024))).toBeNull()
    expect(validateUploadFile(makeFile('notes.TXT', 1024))).toBeNull()
    expect(validateUploadFile(makeFile('report.docx', 2048))).toBeNull()
    expect(validateUploadFile(makeFile('deck.pptx', 2048))).toBeNull()
    expect(validateUploadFile(makeFile('legacy.PPT', 2048))).toBeNull()
    expect(validateUploadFile(makeFile('scan.png', 2048))).toBeNull()
    expect(validateUploadFile(makeFile('photo.JPG', 2048))).toBeNull()
    expect(validateUploadFile(makeFile('photo.jpeg', 2048))).toBeNull()
    expect(validateUploadFile(makeFile('figure.webp', 2048))).toBeNull()
  })

  it('rejects unsupported file types', () => {
    expect(validateUploadFile(makeFile('script.exe', 100))).toMatch(/not supported/)
    expect(validateUploadFile(makeFile('image.gif', 100))).toMatch(/not supported/)
    expect(validateUploadFile(makeFile('noextension', 100))).toMatch(/not supported/)
    expect(
      validateUploadFile(makeFile('image.gif', 100)),
    ).toMatch(/PDF, TXT, DOCX, PPT, PPTX, PNG, JPG, JPEG, and WEBP/)
  })

  it('rejects empty and oversized files', () => {
    expect(validateUploadFile(makeFile('empty.pdf', 0))).toMatch(/empty/)
    expect(validateUploadFile(makeFile('huge.pdf', 25 * 1024 * 1024))).toMatch(
      /larger than 20 MB/,
    )
  })
})

describe('formatFileSize', () => {
  it('formats bytes, kilobytes, and megabytes', () => {
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(2048)).toBe('2.0 KB')
    expect(formatFileSize(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})
