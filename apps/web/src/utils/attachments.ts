export const MAX_ATTACHMENT_COUNT = 5
export const MAX_TOTAL_ATTACHMENT_BYTES = 30 * 1024 * 1024
export const MAX_IMAGE_ATTACHMENT_BYTES = 8 * 1024 * 1024
export const MAX_PDF_ATTACHMENT_BYTES = 20 * 1024 * 1024

export const ACCEPTED_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf'
] as const

export const ATTACHMENT_ACCEPT_ATTRIBUTE = '.png,.jpg,.jpeg,.webp,.gif,.pdf'

export type AttachmentKind = 'image' | 'pdf'
export type AttachmentStatus = 'uploading' | 'ready' | 'error'

export interface AttachmentRecord {
  id: string
  attachmentId: string
  name: string
  mimeType: string
  size: number
  kind: AttachmentKind
  status: AttachmentStatus
  previewUrl?: string
  uploadProgress?: number | null
  errorMessage?: string
}

export function createAttachmentId(): string {
  return `attachment_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function getAttachmentKind(mimeType: string): AttachmentKind | null {
  if (mimeType.startsWith('image/')) {
    return 'image'
  }

  if (mimeType === 'application/pdf') {
    return 'pdf'
  }

  return null
}

export function isAcceptedAttachmentType(mimeType: string): boolean {
  return ACCEPTED_ATTACHMENT_MIME_TYPES.includes(
    mimeType as (typeof ACCEPTED_ATTACHMENT_MIME_TYPES)[number]
  )
}

export function formatAttachmentSize(size: number): string {
  if (size >= 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(1)} MB`
  }

  if (size >= 1024) {
    return `${Math.round(size / 1024)} KB`
  }

  return `${size} B`
}

export function formatAttachmentType(mimeType: string): string {
  if (mimeType === 'application/pdf') {
    return 'PDF'
  }

  if (mimeType.startsWith('image/')) {
    return mimeType.slice('image/'.length).toUpperCase()
  }

  return mimeType || 'FILE'
}
