import { apiFetchResponse, apiRequest } from './auth'
import type { AgentCitationRecord, AgentStepRecord, MessageRecord, SessionRecord } from '../db/chat'
import { getAttachmentKind, type AttachmentRecord } from '../utils/attachments'

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'
export type ResponseMode = 'quick' | 'thinking'
export type WebSearchMode = 'auto' | 'off'

export interface ChatFilePart {
  type: 'file'
  file: {
    filename: string
    attachment_id: string
    mime_type: string
  }
}

export interface ChatTextPart {
  type: 'text'
  text: string
}

export type ChatContentPart = ChatTextPart | ChatFilePart

export interface ChatMessage {
  role: ChatRole
  content: string | ChatContentPart[]
  reasoningContent?: string
}

export interface StreamUsage {
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
  promptTokens: number | null
  completionTokens: number | null
  estimated: boolean
}

interface ApiStreamUsage {
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
}

interface SendStreamInput {
  content: string
  attachmentIds?: string[]
  responseMode?: ResponseMode
  webSearchMode?: WebSearchMode
  regenerate?: boolean
  knowledgeMode?: boolean
  workspaceEnabled?: boolean
  workspaceName?: string
}

interface StreamHandlers {
  signal?: AbortSignal
  onCreated?: (payload: StreamCreatedPayload) => void
  onChunk?: (chunk: string, assistantMessageId?: string) => void
  onReasoningChunk?: (chunk: string, assistantMessageId?: string) => void
  onUsage?: (usage: StreamUsage) => void
  onAgentRun?: (run: AgentRunRecord) => void
  onAgentStep?: (step: AgentStepRecord) => void
  onToolCall?: (payload: ToolCallPayload) => void
  onClientToolCall?: (payload: ClientToolCallPayload) => void | Promise<void>
  onToolResult?: (payload: ToolResultPayload) => void
  onCitation?: (payload: CitationPayload) => void
  onDone?: (payload: StreamDonePayload) => void
  onError?: (message: string, assistantMessageId?: string) => void
}

interface StreamResult {
  content: string
  reasoningContent: string
  usage: StreamUsage
  startedAt: number
  firstChunkAt: number | null
  completedAt: number
  chunkCount: number
  userMessage?: MessageRecord
  assistantMessage?: MessageRecord
  session?: SessionRecord
}

export interface StreamCreatedPayload {
  userMessage: MessageRecord
  assistantMessage: MessageRecord
  session: SessionRecord
}

export interface StreamDonePayload extends StreamCreatedPayload {
  usage: StreamUsage
}

export interface AgentRunRecord {
  id: string
  sessionId: string
  userMessageId: string
  assistantMessageId: string
  mode: 'knowledge'
  status: 'running' | 'completed' | 'error' | 'stopped'
  startedAt: string | number | Date
  completedAt: string | number | Date | null
  errorMessage: string | null
  createdAt: string | number | Date
  updatedAt: string | number | Date
}

export interface ToolCallPayload {
  runId: string
  stepId: string
  toolName: string
  input: unknown
}

export interface ToolResultPayload {
  runId: string
  stepId: string
  toolName: string
  latencyMs: number
  status: 'completed' | 'error'
  output: unknown
}

export interface ClientToolCallPayload {
  runId: string
  stepId: string
  callId: string
  toolName: string
  input: unknown
  timeoutMs: number
}

export type ClientToolCompletion =
  | { ok: true; output: unknown }
  | { ok: false; errorCode: string; errorMessage: string }

export interface CitationPayload {
  runId: string
  assistantMessageId: string
  citations: AgentCitationRecord[]
}

interface ApiSessionResponse {
  id: string
  title: string
  customTitle: string | null
  preview: string
  activeMessageId: string | null
  createdAt: string | number | Date
  updatedAt: string | number | Date
}

interface ApiMessageResponse {
  id: string
  sessionId: string
  parentId: string | null
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  reasoningContent: string
  status: MessageRecord['status']
  attachments?: ApiAttachmentResponse[]
  agentSteps?: ApiAgentStepResponse[]
  citations?: AgentCitationRecord[]
  createdAt: string | number | Date
  updatedAt: string | number | Date
}

interface ApiAgentStepResponse {
  id: string
  runId: string
  stepIndex: number
  type: AgentStepRecord['type']
  toolName: string | null
  input?: unknown
  output?: unknown
  status: AgentStepRecord['status']
  latencyMs: number | null
  createdAt: string | number | Date
  updatedAt: string | number | Date
}

interface ApiAttachmentResponse {
  id: string
  originalName: string
  mimeType: string
  byteSize: number
  kind?: 'image' | 'pdf' | 'other'
}

type SendStreamEvent =
  | {
      event: 'message'
      data: {
        type: 'created'
        userMessage: ApiMessageResponse
        assistantMessage: ApiMessageResponse
        session: ApiSessionResponse
      }
    }
  | {
      event: 'message'
      data: {
        type: 'delta'
        assistantMessageId: string
        delta: string
      }
    }
  | {
      event: 'reasoning'
      data: {
        assistantMessageId: string
        delta: string
      }
    }
  | {
      event: 'usage'
      data: ApiStreamUsage
    }
  | {
      event: 'agent_run'
      data: AgentRunRecord
    }
  | {
      event: 'agent_step'
      data: AgentStepRecord
    }
  | {
      event: 'tool_call'
      data: ToolCallPayload
    }
  | {
      event: 'tool_result'
      data: ToolResultPayload
    }
  | {
      event: 'client_tool_call'
      data: ClientToolCallPayload
    }
  | {
      event: 'citation'
      data: CitationPayload
    }
  | {
      event: 'error'
      data: {
        assistantMessageId?: string
        message: string
        error?: {
          code: string
          message: string
          statusCode: number
          timestamp: string
          path?: string
          details?: unknown
        }
      }
    }
  | {
      event: 'done'
      data: {
        userMessage: ApiMessageResponse
        assistantMessage: ApiMessageResponse
        session: ApiSessionResponse
        usage: ApiStreamUsage
      }
    }

const EMPTY_USAGE: StreamUsage = {
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  promptTokens: null,
  completionTokens: null,
  estimated: false
}

export function getResolvedModelName(): string {
  return 'server-configured'
}

function toTimestamp(value: string | number | Date): number {
  if (typeof value === 'number') {
    return value
  }

  if (value instanceof Date) {
    return value.getTime()
  }

  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : Date.now()
}

function toSessionRecord(session: ApiSessionResponse): SessionRecord {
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

function toMessageRecord(message: ApiMessageResponse): MessageRecord {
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

function toAgentStepRecord(step: ApiAgentStepResponse): AgentStepRecord {
  return {
    ...step,
    createdAt: toTimestamp(step.createdAt),
    updatedAt: toTimestamp(step.updatedAt)
  }
}

function toAttachmentRecord(attachment: ApiAttachmentResponse): AttachmentRecord {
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

function normalizeUsage(usage?: ApiStreamUsage): StreamUsage {
  if (!usage) {
    return { ...EMPTY_USAGE }
  }

  return {
    inputTokens: usage.promptTokens,
    outputTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    estimated: false
  }
}

function parseStreamEvent(rawEvent: string): { event: string; data: string } | null {
  const lines = rawEvent.replace(/\r/g, '').split('\n')
  let event = 'message'
  const dataLines: string[] = []

  for (const line of lines) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim()
      continue
    }

    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim())
    }
  }

  if (dataLines.length === 0) {
    return null
  }

  return {
    event,
    data: dataLines.join('')
  }
}

function parseJsonEvent(event: string, data: string): SendStreamEvent {
  return {
    event,
    data: JSON.parse(data) as SendStreamEvent['data']
  } as SendStreamEvent
}

function streamPath(sessionId: string, regenerate?: boolean, agentMode?: boolean) {
  if (agentMode) {
    return `/sessions/${encodeURIComponent(sessionId)}/${regenerate ? 'agent-regenerate-stream' : 'agent-stream'}`
  }

  return `/sessions/${encodeURIComponent(sessionId)}/${regenerate ? 'regenerate-stream' : 'send-stream'}`
}

export async function requestAiReplyStream(
  sessionId: string,
  input: SendStreamInput,
  handlers: StreamHandlers = {}
): Promise<StreamResult> {
  const startedAt = Date.now()
  const agentMode =
    input.knowledgeMode === true ||
    input.webSearchMode === 'auto' ||
    input.workspaceEnabled === true
  const response = await apiFetchResponse(streamPath(sessionId, input.regenerate, agentMode), {
    method: 'POST',
    signal: handlers.signal,
    body: JSON.stringify({
      content: input.content,
      attachmentIds: input.attachmentIds ?? [],
      responseMode: input.responseMode,
      webSearchMode: input.webSearchMode,
      knowledgeEnabled: input.knowledgeMode,
      workspaceEnabled: input.workspaceEnabled,
      workspaceName: input.workspaceName
    })
  })

  const reader = response.body?.getReader()
  if (!reader) {
    throw new Error('Streaming response body is unavailable')
  }

  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let fullText = ''
  let fullReasoningText = ''
  let usage = { ...EMPTY_USAGE }
  let firstChunkAt: number | null = null
  let chunkCount = 0
  let userMessage: MessageRecord | undefined
  let assistantMessage: MessageRecord | undefined
  let session: SessionRecord | undefined
  const streamError = {
    message: null as string | null
  }

  const handleEvent = (streamEvent: SendStreamEvent) => {
    if (streamEvent.event === 'message' && streamEvent.data.type === 'created') {
      userMessage = toMessageRecord(streamEvent.data.userMessage)
      assistantMessage = toMessageRecord(streamEvent.data.assistantMessage)
      session = toSessionRecord(streamEvent.data.session)
      handlers.onCreated?.({ userMessage, assistantMessage, session })
      return
    }

    if (streamEvent.event === 'message' && streamEvent.data.type === 'delta') {
      const chunk = streamEvent.data.delta
      if (chunk) {
        firstChunkAt ??= Date.now()
        chunkCount += 1
        fullText += chunk
        handlers.onChunk?.(chunk, streamEvent.data.assistantMessageId)
      }
      return
    }

    if (streamEvent.event === 'reasoning') {
      const chunk = streamEvent.data.delta
      if (chunk) {
        firstChunkAt ??= Date.now()
        chunkCount += 1
        fullReasoningText += chunk
        handlers.onReasoningChunk?.(chunk, streamEvent.data.assistantMessageId)
      }
      return
    }

    if (streamEvent.event === 'usage') {
      usage = normalizeUsage(streamEvent.data)
      handlers.onUsage?.(usage)
      return
    }

    if (streamEvent.event === 'agent_run') {
      handlers.onAgentRun?.(streamEvent.data)
      return
    }

    if (streamEvent.event === 'agent_step') {
      handlers.onAgentStep?.({
        ...streamEvent.data,
        createdAt: toTimestamp(streamEvent.data.createdAt),
        updatedAt: toTimestamp(streamEvent.data.updatedAt)
      })
      return
    }

    if (streamEvent.event === 'tool_call') {
      handlers.onToolCall?.(streamEvent.data)
      return
    }

    if (streamEvent.event === 'tool_result') {
      handlers.onToolResult?.(streamEvent.data)
      return
    }

    if (streamEvent.event === 'client_tool_call') {
      void handlers.onClientToolCall?.(streamEvent.data)
      return
    }

    if (streamEvent.event === 'citation') {
      handlers.onCitation?.(streamEvent.data)
      return
    }

    if (streamEvent.event === 'error') {
      streamError.message = streamEvent.data.error?.message ?? streamEvent.data.message
      handlers.onError?.(streamError.message, streamEvent.data.assistantMessageId)
      return
    }

    if (streamEvent.event === 'done') {
      userMessage = toMessageRecord(streamEvent.data.userMessage)
      assistantMessage = toMessageRecord(streamEvent.data.assistantMessage)
      session = toSessionRecord(streamEvent.data.session)
      usage = normalizeUsage(streamEvent.data.usage)
      fullText = assistantMessage.content
      fullReasoningText = assistantMessage.reasoningContent ?? ''
      handlers.onDone?.({ userMessage, assistantMessage, session, usage })
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) {
      break
    }

    buffer += decoder.decode(value, { stream: true })
    const events = buffer.replace(/\r\n/g, '\n').split('\n\n')
    buffer = events.pop() ?? ''

    for (const event of events) {
      const parsed = parseStreamEvent(event)
      if (!parsed) {
        continue
      }

      handleEvent(parseJsonEvent(parsed.event, parsed.data))
    }
  }

  buffer += decoder.decode()
  if (buffer.trim()) {
    const parsed = parseStreamEvent(buffer)
    if (parsed) {
      handleEvent(parseJsonEvent(parsed.event, parsed.data))
    }
  }

  if (streamError.message) {
    throw new Error(streamError.message)
  }

  return {
    content: fullText.trim(),
    reasoningContent: fullReasoningText.trim(),
    usage,
    startedAt,
    firstChunkAt,
    completedAt: Date.now(),
    chunkCount,
    userMessage,
    assistantMessage,
    session
  }
}

export function submitClientToolResult(
  payload: Pick<ClientToolCallPayload, 'runId' | 'callId'>,
  completion: ClientToolCompletion,
  signal?: AbortSignal
) {
  return apiRequest<{ accepted: true }>(
    `/agent-runs/${encodeURIComponent(payload.runId)}/client-tool-results/${encodeURIComponent(payload.callId)}`,
    {
      method: 'POST',
      signal,
      body: JSON.stringify(
        completion.ok
          ? { ok: true, output: completion.output }
          : {
              ok: false,
              errorCode: completion.errorCode,
              errorMessage: completion.errorMessage
            }
      )
    }
  )
}
