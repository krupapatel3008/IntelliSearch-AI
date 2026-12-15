export const MAX_UPLOAD_MB = 20
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
export const ALLOWED_EXTENSIONS = [
  'pdf',
  'txt',
  'docx',
  'ppt',
  'pptx',
  'png',
  'jpg',
  'jpeg',
  'webp',
] as const
export const ACCEPT_ATTRIBUTE =
  '.pdf,.txt,.docx,.ppt,.pptx,.png,.jpg,.jpeg,.webp'

export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase()
}

export function validateUploadFile(file: File): string | null {
  const extension = getFileExtension(file.name)
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(extension)) {
    return `"${file.name}" is not supported. Only PDF, TXT, DOCX, PPT, PPTX, PNG, JPG, JPEG, and WEBP files are allowed.`
  }
  if (file.size === 0) {
    return `"${file.name}" is empty.`
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `"${file.name}" is larger than ${MAX_UPLOAD_MB} MB.`
  }
  return null
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function isPptFileType(fileType: string | null | undefined): boolean {
  return fileType === 'ppt' || fileType === 'pptx'
}

export function isImageFileType(fileType: string | null | undefined): boolean {
  return (
    fileType === 'png' ||
    fileType === 'jpg' ||
    fileType === 'jpeg' ||
    fileType === 'webp'
  )
}
