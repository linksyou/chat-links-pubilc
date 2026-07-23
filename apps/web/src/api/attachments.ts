import { apiRequest } from './auth'
import type { AttachmentKind } from '../utils/attachments'

export interface AttachmentResponse {
  id: string
  originalName: string
  mimeType: string
  byteSize: number
  kind: AttachmentKind | 'other'
  createdAt: string | number | Date
  updatedAt: string | number | Date
}

export async function uploadAttachment(file: File) {
  const formData = new FormData()
  formData.append('file', file, file.name)

  return apiRequest<AttachmentResponse>('/attachments', {
    method: 'POST',
    body: formData
  })
}

export function deleteAttachment(attachmentId: string) {
  return apiRequest<{ success: true }>(`/attachments/${encodeURIComponent(attachmentId)}`, {
    method: 'DELETE'
  })
}
