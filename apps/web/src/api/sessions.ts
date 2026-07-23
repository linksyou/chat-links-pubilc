import { apiRequest } from './auth'
import type { AgentCitationRecord, AgentStepRecord, MessageRecord, SessionRecord, SessionStatus } from '../db/chat'
import { getAttachmentKind, type AttachmentRecord } from '../utils/attachments'

type ApiDate = string | number | Date

interface SessionResponse {
  id: string
  title: string
  customTitle: string | null
  preview: string
  activeMessageId: string | null
  createdAt: ApiDate
  updatedAt: ApiDate
}

interface MessageResponse {
  id: string
  sessionId: string
  parentId: string | null
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  reasoningContent: string
  status: SessionStatus
  attachments?: AttachmentResponse[]
  agentSteps?: AgentStepResponse[]
  citations?: AgentCitationRecord[]
  createdAt: ApiDate
  updatedAt: ApiDate
}

interface AgentStepResponse {
  id: string
  runId: string
  stepIndex: number
  type: AgentStepRecord['type']
  toolName: string | null
  input?: unknown
  output?: unknown
  status: AgentStepRecord['status']
  latencyMs: number | null
  createdAt: ApiDate
  updatedAt: ApiDate
}

interface AttachmentResponse {
  id: string
  originalName: string
  mimeType: string
  byteSize: number
  kind?: 'image' | 'pdf' | 'other'
}

function toTimestamp(value: ApiDate): number {
  if (typeof value === 'number') {
    return value
  }

  if (value instanceof Date) {
    return value.getTime()
  }

  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : Date.now()
}

function toSessionRecord(session: SessionResponse): SessionRecord {
  return {
    id: session.id,
    title: session.title,
    customTitle: session.customTitle,
    preview: session.preview,
    activeMessageId: session.activeMessageId,
    createdAt: toTimestamp(session.createdAt),
    updatedAt: toTimestamp(session.updatedAt)
  }
}

function toMessageRecord(message: MessageResponse): MessageRecord {
  return {
    id: message.id,
    sessionId: message.sessionId,
    parentId: message.parentId ?? undefined,
    role: message.role,
    content: message.content,
    attachments: message.attachments?.map(toAttachmentRecord),
    reasoningContent: message.reasoningContent,
    status: message.status,
    agentSteps: message.agentSteps?.map(toAgentStepRecord),
    citations: message.citations,
    createdAt: toTimestamp(message.createdAt),
    updatedAt: toTimestamp(message.updatedAt)
  }
}

function toAgentStepRecord(step: AgentStepResponse): AgentStepRecord {
  return {
    ...step,
    createdAt: toTimestamp(step.createdAt),
    updatedAt: toTimestamp(step.updatedAt)
  }
}

function toAttachmentRecord(attachment: AttachmentResponse): AttachmentRecord {
  const kind = getAttachmentKind(attachment.mimeType) ?? (attachment.kind === 'pdf' ? 'pdf' : 'image')

  return {
    id: attachment.id,
    attachmentId: attachment.id,
    name: attachment.originalName,
    mimeType: attachment.mimeType,
    size: attachment.byteSize,
    kind,
    status: 'ready'
  }
}

export async function listSessions() {
  const sessions = await apiRequest<SessionResponse[]>('/sessions')
  return sessions.map(toSessionRecord)
}

export async function createSession() {
  const session = await apiRequest<SessionResponse>('/sessions', {
    method: 'POST',
    body: JSON.stringify({})
  })
  return toSessionRecord(session)
}

export async function getSession(sessionId: string) {
  const session = await apiRequest<SessionResponse>(`/sessions/${encodeURIComponent(sessionId)}`)
  return toSessionRecord(session)
}

export async function listSessionMessages(sessionId: string) {
  const messages = await apiRequest<MessageResponse[]>(
    `/sessions/${encodeURIComponent(sessionId)}/messages`
  )
  return messages.map(toMessageRecord)
}

export async function updateSession(sessionId: string, input: {
  title?: string
  customTitle?: string | null
  preview?: string
}) {
  const session = await apiRequest<SessionResponse>(`/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input)
  })
  return toSessionRecord(session)
}

export async function deleteSession(sessionId: string) {
  const session = await apiRequest<SessionResponse>(`/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE'
  })
  return toSessionRecord(session)
}

export async function selectMessageBranch(messageId: string) {
  const session = await apiRequest<SessionResponse>(
    `/messages/${encodeURIComponent(messageId)}/select-branch`,
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  )
  return toSessionRecord(session)
}
