import { computed, ref } from 'vue'
import {
  getResolvedModelName,
  requestAiReplyStream,
  submitClientToolResult,
  type ChatContentPart,
  type ChatMessage,
  type ResponseMode,
  type StreamUsage,
  type WebSearchMode
} from '../api/chat'
import { deleteAttachment, uploadAttachment } from '../api/attachments'
import type { AgentCitationRecord, AgentStepRecord, MessageRecord, SessionStatus } from '../db/chat'
import { useSessionStore } from '../store/sessions'
import { useWorkspace, WorkspaceToolError } from './useWorkspace'
import { getSessionWorkspaceChanges } from './workspace-change'
import type { RequestStatus } from '../types/developerMetrics'
import { normalizeUsageWithEstimate, recordRequestMetric } from '../utils/developerMetrics'
import {
  createAttachmentId,
  getAttachmentKind,
  isAcceptedAttachmentType,
  MAX_ATTACHMENT_COUNT,
  MAX_IMAGE_ATTACHMENT_BYTES,
  MAX_PDF_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
  type AttachmentRecord
} from '../utils/attachments'

const DEFAULT_STREAM_UPDATE_THROTTLE_MS = 120
const RESPONSE_MODE_STORAGE_KEY = 'chat-link-response-mode'
const WEB_SEARCH_MODE_STORAGE_KEY = 'chat-link-web-search-mode'
const KNOWLEDGE_MODE_STORAGE_KEY = 'chat-link-knowledge-mode'
const MIXED_ATTACHMENT_ERROR =
  'qwen3.6-plus currently requires separate requests for images and PDFs. Please send only images or only one PDF in a message.'

type RuntimeState = 'idle' | 'streaming' | 'stopping'

type SessionStore = ReturnType<typeof useSessionStore>

interface ActiveRun {
  id: number
  sessionId: string
  messageId?: string
  controller: AbortController
  completion: Promise<void>
}

interface RequestMetricContext {
  requestMessages: ChatMessage[]
  inputChars: number
  hasAttachments: boolean
  responseMode: ResponseMode
  webSearchMode: WebSearchMode
}

interface UseChatRuntimeOptions {
  scrollToBottom?: () => Promise<void> | void
  requestStream?: typeof requestAiReplyStream
  sessionStore?: SessionStore
  streamUpdateThrottleMs?: number
}

function createRequestContent(message: MessageRecord): string | ChatContentPart[] {
  const attachments = message.attachments ?? []
  if (attachments.length === 0) {
    return message.content
  }

  const parts: ChatContentPart[] = []

  if (message.content.trim()) {
    parts.push({
      type: 'text',
      text: message.content
    })
  }

  for (const attachment of attachments) {
    parts.push({
      type: 'file',
      file: {
        filename: attachment.name,
        attachment_id: attachment.attachmentId,
        mime_type: attachment.mimeType
      }
    })
  }

  if (parts.length === 0) {
    parts.push({
      type: 'text',
      text: 'Please use the attached files to answer.'
    })
  }

  return parts
}

function createRequestMessages(sourceMessages: MessageRecord[]): ChatMessage[] {
  return sourceMessages.map((message) => ({
    role: message.role,
    content: createRequestContent(message),
    reasoningContent: message.reasoningContent
  }))
}

function messagesHaveAttachments(messages: ChatMessage[]): boolean {
  return messages.some(
    (message) => Array.isArray(message.content) && message.content.some((part) => part.type === 'file')
  )
}

function getMessageCharLength(message: ChatMessage): number {
  if (typeof message.content === 'string') {
    return message.content.length
  }

  return message.content.reduce((sum, part) => {
    if (part.type === 'text') {
      return sum + part.text.length
    }

    return sum + part.file.filename.length
  }, 0)
}

export function useChatRuntime(options: UseChatRuntimeOptions = {}) {
  const sessionStore = options.sessionStore ?? useSessionStore()
  const requestStream = options.requestStream ?? requestAiReplyStream
  const scrollToBottom = async () => {
    await options.scrollToBottom?.()
  }

  const prompt = ref('')
  const attachments = ref<AttachmentRecord[]>([])
  const attachmentError = ref('')
  const responseMode = ref<ResponseMode>(
    globalThis.localStorage?.getItem(RESPONSE_MODE_STORAGE_KEY) === 'thinking' ? 'thinking' : 'quick'
  )
  const webSearchMode = ref<WebSearchMode>(
    globalThis.localStorage?.getItem(WEB_SEARCH_MODE_STORAGE_KEY) === 'off' ? 'off' : 'auto'
  )
  const knowledgeMode = ref(globalThis.localStorage?.getItem(KNOWLEDGE_MODE_STORAGE_KEY) === 'on')
  const state = ref<RuntimeState>('idle')
  const activeRun = ref<ActiveRun | null>(null)
  const runIdSeed = ref(0)

  const hasActiveRun = computed(() => state.value !== 'idle')
  const isSending = computed(
    () => hasActiveRun.value && activeRun.value?.sessionId === sessionStore.activeSessionId
  )
  const generatingSessionIds = computed(() =>
    activeRun.value ? [activeRun.value.sessionId] : []
  )
  const hasPendingAttachment = computed(() =>
    attachments.value.some((attachment) => attachment.status === 'uploading')
  )
  const hasFailedAttachment = computed(() =>
    attachments.value.some((attachment) => attachment.status === 'error')
  )
  const canSend = computed(
    () =>
      (prompt.value.trim().length > 0 || attachments.value.some((attachment) => attachment.status === 'ready')) &&
      !hasActiveRun.value &&
      !hasPendingAttachment.value &&
      !hasFailedAttachment.value
  )

  const createMetricRecordId = () =>
    `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`

  const createChunkBuffer = (
    sessionId: string,
    messageId: string,
    field: 'content' | 'reasoningContent'
  ) => {
    let pendingText = ''
    let flushTimer: ReturnType<typeof globalThis.setTimeout> | null = null

    const flush = async () => {
      if (!pendingText) {
        return
      }

      const appendedText = pendingText
      pendingText = ''

      await sessionStore.patchMessage(
        sessionId,
        messageId,
        (message) => ({
          ...message,
          [field]: `${message[field] ?? ''}${appendedText}`,
          status: 'streaming'
        }),
        { persist: false }
      )
      if (sessionStore.activeSessionId === sessionId) {
        await scrollToBottom()
      }
    }

    const scheduleFlush = () => {
      if (flushTimer !== null) {
        return
      }

      flushTimer = globalThis.setTimeout(() => {
        flushTimer = null
        void flush()
      }, options.streamUpdateThrottleMs ?? DEFAULT_STREAM_UPDATE_THROTTLE_MS)
    }

    return {
      push(chunk: string) {
        pendingText += chunk
        scheduleFlush()
      },
      async flushNow() {
        if (flushTimer !== null) {
          globalThis.clearTimeout(flushTimer)
          flushTimer = null
        }

        await flush()
      },
      cancel() {
        if (flushTimer !== null) {
          globalThis.clearTimeout(flushTimer)
          flushTimer = null
        }

        pendingText = ''
      }
    }
  }

  const clearPrompt = () => {
    prompt.value = ''
  }

  const clearAttachmentError = () => {
    attachmentError.value = ''
  }

  const revokeAttachmentPreview = (attachment: AttachmentRecord) => {
    if (attachment.previewUrl) {
      globalThis.URL?.revokeObjectURL(attachment.previewUrl)
    }
  }
  const workspace = useWorkspace()
  const appliedChanges = computed(() =>
    getSessionWorkspaceChanges(workspace.appliedChanges.value, sessionStore.activeSessionId)
  )
  const pendingChange = computed(() =>
    activeRun.value?.sessionId === sessionStore.activeSessionId
      ? workspace.pendingChange.value
      : null
  )
  const clearAppliedChanges = () => {
    const sessionId = sessionStore.activeSessionId
    if (sessionId) workspace.clearAppliedChanges(sessionId)
  }

  const clearAttachments = () => {
    attachments.value.forEach(revokeAttachmentPreview)
    attachments.value = []
    clearAttachmentError()
  }

  const discardAttachments = async () => {
    const discardedAttachments = attachments.value.map((attachment) => ({ ...attachment }))
    clearAttachments()

    await Promise.all(
      discardedAttachments
        .filter((attachment) => attachment.attachmentId && attachment.status !== 'error')
        .map(async (attachment) => {
          try {
            await deleteAttachment(attachment.attachmentId)
          } catch {
            // Keep composer teardown responsive even if server cleanup fails.
          }
        })
    )
  }

  const clearComposer = () => {
    clearPrompt()
    clearAttachments()
  }

  const setResponseMode = (mode: ResponseMode) => {
    responseMode.value = mode
    globalThis.localStorage?.setItem(RESPONSE_MODE_STORAGE_KEY, mode)
  }

  const setWebSearchMode = (mode: WebSearchMode) => {
    webSearchMode.value = mode
    globalThis.localStorage?.setItem(WEB_SEARCH_MODE_STORAGE_KEY, mode)
  }

  const setKnowledgeMode = (enabled: boolean) => {
    knowledgeMode.value = enabled
    globalThis.localStorage?.setItem(KNOWLEDGE_MODE_STORAGE_KEY, enabled ? 'on' : 'off')
  }

  const getMessageContent = (sessionId: string, messageId: string) =>
    sessionStore.getSessionMessages(sessionId).find((message) => message.id === messageId)?.content ?? ''

  const getMessageReasoningContent = (sessionId: string, messageId: string) =>
    sessionStore.getSessionMessages(sessionId).find((message) => message.id === messageId)?.reasoningContent ?? ''

  const patchMessageStatus = async (
    sessionId: string,
    messageId: string,
    content: string,
    reasoningContent?: string,
    status?: SessionStatus
  ) => {
    await sessionStore.patchMessage(sessionId, messageId, (message) => ({
      ...message,
      content,
      reasoningContent,
      status
    }))
  }

  const recordDeveloperMetric = (input: {
    sessionId: string
    messageId: string
    context: RequestMetricContext
    usage: StreamUsage
    content: string
    reasoningContent: string
    startedAt: number
    firstChunkAt: number | null
    completedAt: number
    chunkCount: number
    status: RequestStatus
    errorMessage: string | null
  }) => {
    const normalizedUsage = normalizeUsageWithEstimate(
      input.usage,
      input.context.requestMessages,
      input.content,
      input.reasoningContent
    )

    recordRequestMetric({
      id: createMetricRecordId(),
      sessionId: input.sessionId,
      messageId: input.messageId,
      model: getResolvedModelName(),
      responseMode: input.context.responseMode,
      webSearchMode: input.context.webSearchMode,
      hasAttachments: input.context.hasAttachments,
      status: input.status,
      startedAt: input.startedAt,
      firstChunkAt: input.firstChunkAt,
      completedAt: input.completedAt,
      durationMs: Math.max(input.completedAt - input.startedAt, 0),
      firstChunkLatencyMs:
        input.firstChunkAt === null ? null : Math.max(input.firstChunkAt - input.startedAt, 0),
      chunkCount: input.chunkCount,
      inputChars: input.context.inputChars,
      outputChars: input.content.length,
      reasoningChars: input.reasoningContent.length,
      usage: normalizedUsage,
      errorMessage: input.errorMessage
    })
  }

  const finishRun = (runId: number) => {
    if (activeRun.value?.id === runId) {
      activeRun.value = null
      state.value = 'idle'
    }
  }

  const stop = async (options: { waitForCompletion?: boolean; sessionId?: string | null } = {}) => {
    const run = activeRun.value
    const targetSessionId = options.sessionId === undefined
      ? sessionStore.activeSessionId
      : options.sessionId

    if (!run || run.sessionId !== targetSessionId) {
      return
    }

    state.value = 'stopping'
    run.controller.abort()

    if (options.waitForCompletion) {
      await run.completion
    }
  }

  const removeAttachment = async (attachmentId: string) => {
    const targetAttachment = attachments.value.find((attachment) => attachment.id === attachmentId)
    if (!targetAttachment) {
      return
    }

    attachments.value = attachments.value.filter((attachment) => attachment.id !== attachmentId)
    revokeAttachmentPreview(targetAttachment)
    clearAttachmentError()

    if (targetAttachment.attachmentId && targetAttachment.status !== 'error') {
      try {
        await deleteAttachment(targetAttachment.attachmentId)
      } catch {
        // Keep local removal responsive even if server cleanup fails.
      }
    }
  }

  const patchAgentStep = async (sessionId: string, messageId: string, step: AgentStepRecord) => {
    await sessionStore.patchMessage(
      sessionId,
      messageId,
      (message) => {
        const steps = message.agentSteps ?? []
        const existingIndex = steps.findIndex((item) => item.id === step.id)
        const nextSteps =
          existingIndex >= 0
            ? steps.map((item) => (item.id === step.id ? step : item))
            : [...steps, step]

        return {
          ...message,
          agentSteps: nextSteps.sort((a, b) => a.stepIndex - b.stepIndex)
        }
      },
      { persist: false }
    )
  }

  const patchCitations = async (sessionId: string, messageId: string, citations: AgentCitationRecord[]) => {
    await sessionStore.patchMessage(
      sessionId,
      messageId,
      (message) => ({
        ...message,
        citations
      }),
      { persist: false }
    )
  }

  const addFiles = async (files: FileList | File[]) => {
    const nextFiles = Array.from(files)
    if (nextFiles.length === 0) {
      return
    }

    clearAttachmentError()

    if (attachments.value.length + nextFiles.length > MAX_ATTACHMENT_COUNT) {
      attachmentError.value = `You can attach up to ${MAX_ATTACHMENT_COUNT} files per message.`
      return
    }

    const currentTotalBytes = attachments.value.reduce((sum, attachment) => sum + attachment.size, 0)
    const nextTotalBytes = nextFiles.reduce((sum, file) => sum + file.size, currentTotalBytes)
    if (nextTotalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      attachmentError.value = 'Total attachment size must stay under 30 MB.'
      return
    }

    const nextAttachments: AttachmentRecord[] = []
    const existingKinds = new Set(attachments.value.map((attachment) => attachment.kind))

    for (const file of nextFiles) {
      if (!isAcceptedAttachmentType(file.type)) {
        attachmentError.value = `${file.name} is not a supported file type.`
        return
      }

      const kind = getAttachmentKind(file.type)
      if (!kind) {
        attachmentError.value = `${file.name} is not a supported file type.`
        return
      }

      if (
        (existingKinds.size > 0 && !existingKinds.has(kind)) ||
        nextAttachments.some((attachment) => attachment.kind !== kind)
      ) {
        attachmentError.value = MIXED_ATTACHMENT_ERROR
        return
      }

      const maxBytes = kind === 'image' ? MAX_IMAGE_ATTACHMENT_BYTES : MAX_PDF_ATTACHMENT_BYTES
      if (file.size > maxBytes) {
        attachmentError.value =
          kind === 'image'
            ? `${file.name} exceeds the 8 MB image limit.`
            : `${file.name} exceeds the 20 MB PDF limit.`
        return
      }

      nextAttachments.push({
        id: createAttachmentId(),
        attachmentId: '',
        name: file.name,
        mimeType: file.type,
        size: file.size,
        kind,
        previewUrl: kind === 'image' ? globalThis.URL?.createObjectURL(file) : undefined,
        uploadProgress: null,
        status: 'uploading'
      })
      existingKinds.add(kind)
    }

    attachments.value = [...attachments.value, ...nextAttachments]

    await Promise.all(
      nextFiles.map(async (file, index) => {
        const localAttachment = nextAttachments[index]

        try {
          const uploadedAttachment = await uploadAttachment(file)
          const stillAttached = attachments.value.some((attachment) => attachment.id === localAttachment.id)
          if (!stillAttached) {
            await deleteAttachment(uploadedAttachment.id)
            return
          }

          attachments.value = attachments.value.map((attachment) =>
            attachment.id === localAttachment.id
              ? {
                  ...attachment,
                  id: uploadedAttachment.id,
                  attachmentId: uploadedAttachment.id,
                  name: uploadedAttachment.originalName,
                  mimeType: uploadedAttachment.mimeType,
                  size: uploadedAttachment.byteSize,
                  kind: uploadedAttachment.kind === 'pdf' ? 'pdf' : attachment.kind,
                  uploadProgress: 100,
                  status: 'ready'
                }
              : attachment
          )
        } catch (error) {
          attachments.value = attachments.value.map((attachment) =>
            attachment.id === localAttachment.id
              ? {
                  ...attachment,
                  status: 'error',
                  errorMessage: error instanceof Error ? error.message : `Failed to upload ${file.name}.`
                }
              : attachment
          )
          attachmentError.value = error instanceof Error ? error.message : `Failed to upload ${file.name}.`
        }
      })
    )
  }

  const streamAssistantReply = async (input: {
    sessionId: string
    content: string
    attachmentIds?: string[]
    regenerate?: boolean
    metricContext: RequestMetricContext
  }) => {
    await scrollToBottom()

    const runId = ++runIdSeed.value
    const controller = new AbortController()
    let messageId: string | null = null
    let contentBuffer: ReturnType<typeof createChunkBuffer> | null = null
    let reasoningBuffer: ReturnType<typeof createChunkBuffer> | null = null
    let latestUsage: StreamUsage = {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      promptTokens: null,
      completionTokens: null,
      estimated: false
    }

    state.value = 'streaming'
    const requestStartedAt = Date.now()

    const ensureBuffers = (assistantMessageId?: string) => {
      if (!assistantMessageId) {
        return false
      }

      if (messageId !== assistantMessageId) {
        messageId = assistantMessageId
        contentBuffer = createChunkBuffer(input.sessionId, assistantMessageId, 'content')
        reasoningBuffer = createChunkBuffer(input.sessionId, assistantMessageId, 'reasoningContent')
      }

      return true
    }
    const flushBuffers = async () => {
      const flushes: Array<Promise<void>> = []
      if (contentBuffer) {
        flushes.push(contentBuffer.flushNow())
      }
      if (reasoningBuffer) {
        flushes.push(reasoningBuffer.flushNow())
      }
      await Promise.all(flushes)
    }
    const cancelBuffers = () => {
      if (contentBuffer) {
        contentBuffer.cancel()
      }
      if (reasoningBuffer) {
        reasoningBuffer.cancel()
      }
    }

    const completion = (async () => {
      try {
        const result = await requestStream(
          input.sessionId,
          {
            content: input.content,
            attachmentIds: input.attachmentIds,
            responseMode: responseMode.value,
            webSearchMode: webSearchMode.value,
            knowledgeMode: knowledgeMode.value,
            workspaceEnabled: workspace.connected.value,
            workspaceName: workspace.workspaceName.value,
            regenerate: input.regenerate
          },
          {
          signal: controller.signal,
          onCreated: (payload) => {
            sessionStore.upsertServerState({
              session: payload.session,
              messages: [payload.userMessage, payload.assistantMessage]
            })
            ensureBuffers(payload.assistantMessage.id)
            if (sessionStore.activeSessionId === input.sessionId) {
              void scrollToBottom()
            }
          },
          onChunk: (chunk, assistantMessageId) => {
            if (ensureBuffers(assistantMessageId ?? messageId ?? undefined)) {
              contentBuffer?.push(chunk)
            }
          },
          onReasoningChunk: (chunk, assistantMessageId) => {
            if (ensureBuffers(assistantMessageId ?? messageId ?? undefined)) {
              reasoningBuffer?.push(chunk)
            }
          },
          onUsage: (usage) => {
            latestUsage = usage
          },
          onAgentStep: (step) => {
            const targetMessageId = messageId
            if (!targetMessageId) {
              return
            }

            void patchAgentStep(input.sessionId, targetMessageId, step).then(() => {
              if (sessionStore.activeSessionId === input.sessionId) {
                return scrollToBottom()
              }
            })
          },
          onClientToolCall: async (payload) => {
            try {
              const output = await workspace.execute(payload, controller.signal, input.sessionId)
              if (controller.signal.aborted) return
              await submitClientToolResult(payload, { ok: true, output }, controller.signal)
            } catch (error) {
              if (
                controller.signal.aborted ||
                (error instanceof WorkspaceToolError && error.code === 'WORKSPACE_CANCELLED')
              ) {
                return
              }
              const message = error instanceof Error ? error.message : 'Browser workspace tool failed'
              try {
                await submitClientToolResult(payload, {
                  ok: false,
                  errorCode: error instanceof WorkspaceToolError ? error.code : 'WORKSPACE_TOOL_FAILED',
                  errorMessage: message
                }, controller.signal)
              } catch (submitError) {
                if (controller.signal.aborted) return
                workspace.workspaceError.value =
                  submitError instanceof Error ? submitError.message : 'Unable to return workspace tool result'
              }
            }
          },
          onCitation: (payload) => {
            void patchCitations(input.sessionId, payload.assistantMessageId, payload.citations)
          },
          onError: (errorMessage, assistantMessageId) => {
            if (!ensureBuffers(assistantMessageId ?? messageId ?? undefined) || !messageId) {
              return
            }

            void patchMessageStatus(
              input.sessionId,
              messageId,
              `Request failed: ${errorMessage}`,
              getMessageReasoningContent(input.sessionId, messageId).trim(),
              'error'
            )
          },
          onDone: (payload) => {
            sessionStore.upsertServerState({
              session: payload.session,
              messages: [payload.userMessage, payload.assistantMessage]
            })
            latestUsage = payload.usage
            ensureBuffers(payload.assistantMessage.id)
          }
        }
        )

        await flushBuffers()
        const resolvedMessageId = result.assistantMessage?.id ?? messageId
        if (resolvedMessageId) {
          await patchMessageStatus(
            input.sessionId,
            resolvedMessageId,
            result.content,
            result.reasoningContent,
            undefined
          )
        }
        recordDeveloperMetric({
          sessionId: input.sessionId,
          messageId: resolvedMessageId ?? `stream_${runId}`,
          context: input.metricContext,
          usage: latestUsage,
          content: result.content,
          reasoningContent: result.reasoningContent,
          startedAt: result.startedAt,
          firstChunkAt: result.firstChunkAt,
          completedAt: result.completedAt,
          chunkCount: result.chunkCount,
          status: 'success',
          errorMessage: null
        })
      } catch (error) {
        await flushBuffers()

        if (error instanceof DOMException && error.name === 'AbortError') {
          const resolvedMessageId = messageId
          const stoppedText = resolvedMessageId
            ? getMessageContent(input.sessionId, resolvedMessageId).trim() || 'Generation stopped'
            : 'Generation stopped'
          const stoppedReasoningText = resolvedMessageId
            ? getMessageReasoningContent(input.sessionId, resolvedMessageId).trim()
            : ''
          const completedAt = Date.now()
          if (resolvedMessageId) {
            await patchMessageStatus(input.sessionId, resolvedMessageId, stoppedText, stoppedReasoningText, 'stopped')
          }
          recordDeveloperMetric({
            sessionId: input.sessionId,
            messageId: resolvedMessageId ?? `stream_${runId}`,
            context: input.metricContext,
            usage: {
              inputTokens: null,
              outputTokens: null,
              totalTokens: null,
              promptTokens: null,
              completionTokens: null,
              estimated: false
            },
            content: stoppedText,
            reasoningContent: stoppedReasoningText,
            startedAt: requestStartedAt,
            firstChunkAt: null,
            completedAt,
            chunkCount: 0,
            status: 'stopped',
            errorMessage: null
          })
        } else {
          const errorText = error instanceof Error ? error.message : 'Unknown error'
          const resolvedMessageId = messageId
          const currentReasoningText = resolvedMessageId
            ? getMessageReasoningContent(input.sessionId, resolvedMessageId).trim()
            : ''
          const completedAt = Date.now()
          if (resolvedMessageId) {
            await patchMessageStatus(
              input.sessionId,
              resolvedMessageId,
              `Request failed: ${errorText}`,
              currentReasoningText,
              'error'
            )
          }
          recordDeveloperMetric({
            sessionId: input.sessionId,
            messageId: resolvedMessageId ?? `stream_${runId}`,
            context: input.metricContext,
            usage: {
              inputTokens: null,
              outputTokens: null,
              totalTokens: null,
              promptTokens: null,
              completionTokens: null,
              estimated: false
            },
            content: `Request failed: ${errorText}`,
            reasoningContent: currentReasoningText,
            startedAt: requestStartedAt,
            firstChunkAt: null,
            completedAt,
            chunkCount: 0,
            status: 'error',
            errorMessage: errorText
          })
        }
      } finally {
        cancelBuffers()

        if (messageId) {
          const currentContent = getMessageContent(input.sessionId, messageId)
          const currentReasoningContent = getMessageReasoningContent(input.sessionId, messageId)
          const currentMessage = sessionStore
            .getSessionMessages(input.sessionId)
            .find((message) => message.id === messageId)

          if (currentMessage?.status === 'streaming') {
            await patchMessageStatus(
              input.sessionId,
              messageId,
              currentContent,
              currentReasoningContent,
              undefined
            )
          }
        }

        finishRun(runId)
        if (sessionStore.activeSessionId === input.sessionId) {
          await scrollToBottom()
        }
      }
    })()

    activeRun.value = {
      id: runId,
      sessionId: input.sessionId,
      messageId: messageId ?? undefined,
      controller,
      completion
    }

    await completion
  }

  const createSession = async () => {
    clearPrompt()
    await discardAttachments()
    await sessionStore.createSession({ forceNew: hasActiveRun.value })
  }

  const selectSession = async (sessionId: string) => {
    if (sessionStore.activeSessionId === sessionId) {
      return
    }

    clearPrompt()
    await discardAttachments()
    await sessionStore.selectSession(sessionId, {
      preserveCachedStreaming: activeRun.value?.sessionId === sessionId
    })
    await scrollToBottom()
  }

  const deleteSession = async (sessionId: string) => {
    if (activeRun.value?.sessionId === sessionId) {
      await stop({ waitForCompletion: true, sessionId })
    }

    if (sessionStore.activeSessionId === sessionId) {
      clearPrompt()
      await discardAttachments()
    }

    await sessionStore.deleteSession(sessionId, {
      preserveStreamingSessionId: activeRun.value?.sessionId ?? null
    })
    await scrollToBottom()
  }

  const send = async () => {
    const userText = prompt.value.trim()
    const nextAttachments = attachments.value.map((attachment) => ({ ...attachment }))
    if ((!userText && nextAttachments.length === 0) || hasActiveRun.value) {
      return
    }

    if (nextAttachments.some((attachment) => attachment.status === 'uploading')) {
      attachmentError.value = 'Please wait for attachments to finish uploading.'
      return
    }

    if (nextAttachments.some((attachment) => attachment.status === 'error')) {
      attachmentError.value = 'Remove failed attachments before sending.'
      return
    }

    if (nextAttachments.some((attachment) => !attachment.attachmentId)) {
      attachmentError.value = 'Attachment upload is incomplete. Please re-attach the file.'
      return
    }

    const attachmentKinds = new Set(nextAttachments.map((attachment) => attachment.kind))
    if (attachmentKinds.size > 1) {
      attachmentError.value = MIXED_ATTACHMENT_ERROR
      return
    }

    const session = await sessionStore.ensureActiveSession()
    const sessionId = session.id

    const attachmentIds = nextAttachments.map((attachment) => attachment.attachmentId)

    const requestMessages = [
      ...createRequestMessages(sessionStore.getActiveMessageChain(sessionId)),
      {
        role: 'user' as const,
        content: nextAttachments.length > 0
          ? createRequestContent({
              id: 'pending-user-message',
              sessionId,
              role: 'user',
              content: userText,
              attachments: nextAttachments,
              createdAt: Date.now(),
              updatedAt: Date.now()
            })
          : userText
      }
    ]
    const metricContext: RequestMetricContext = {
      requestMessages,
      inputChars: requestMessages.reduce((sum, message) => sum + getMessageCharLength(message), 0),
      hasAttachments: nextAttachments.length > 0,
      responseMode: responseMode.value,
      webSearchMode: webSearchMode.value
    }

    clearComposer()
    await streamAssistantReply({
      sessionId,
      content: userText,
      attachmentIds,
      metricContext
    })
  }

  const regenerate = async () => {
    if (hasActiveRun.value || !sessionStore.activeSessionId) {
      return
    }

    const sessionId = sessionStore.activeSessionId
    const activePath = sessionStore.getActiveMessageChain(sessionId)
    const currentAssistant = activePath[activePath.length - 1]
    const parentMessage = activePath[activePath.length - 2]

    if (currentAssistant?.role !== 'assistant' || parentMessage?.role !== 'user') {
      return
    }

    const requestMessages = createRequestMessages(activePath.slice(0, -1))

    await scrollToBottom()
    await streamAssistantReply({
      sessionId,
      content: parentMessage.content,
      regenerate: true,
      metricContext: {
        requestMessages,
        inputChars: requestMessages.reduce((sum, message) => sum + getMessageCharLength(message), 0),
        hasAttachments: messagesHaveAttachments(requestMessages),
        responseMode: responseMode.value,
        webSearchMode: webSearchMode.value
      }
    })
  }

  const selectBranch = async (messageId: string) => {
    if (isSending.value || !sessionStore.activeSessionId) {
      return
    }

    await sessionStore.selectAssistantBranch(sessionStore.activeSessionId, messageId)
    await scrollToBottom()
  }

  return {
    activeRun,
    addFiles,
    attachmentError,
    attachments,
    canSend,
    clearAttachments,
    createSession,
    deleteSession,
    generatingSessionIds,
    isGenerationActive: hasActiveRun,
    isSending,
    prompt,
    regenerate,
    removeAttachment,
    responseMode,
    webSearchMode,
    knowledgeMode,
    appliedChanges,
    approvalMode: workspace.approvalMode,
    clearAppliedChanges,
    pendingChange,
    workspaceConnected: workspace.connected,
    workspaceError: workspace.workspaceError,
    workspaceName: workspace.workspaceName,
    workspaceStatus: workspace.workspaceStatus,
    workspaceSupported: workspace.supported,
    initializeWorkspace: workspace.initialize,
    selectWorkspace: workspace.select,
    requestWorkspacePermission: workspace.requestPermission,
    approveChange: workspace.approveChange,
    rejectChange: workspace.rejectChange,
    setWorkspaceApprovalMode: workspace.setApprovalMode,
    disconnectWorkspace: workspace.disconnect,
    selectBranch,
    selectSession,
    send,
    setResponseMode,
    setWebSearchMode,
    setKnowledgeMode,
    state,
    stop
  }
}
