import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import type { AgentCitationRecord, AgentStepRecord, MessageRecord, SessionRecord } from '../db/chat'
import {
  createSession as createSessionRequest,
  deleteSession as deleteSessionRequest,
  getSession,
  listSessionMessages,
  listSessions,
  selectMessageBranch,
  updateSession
} from '../api/sessions'
import { recordMessageBaseline } from '../utils/metrics'
import type { AttachmentRecord } from '../utils/attachments'

const ACTIVE_SESSION_STORAGE_KEY = 'chat-link-active-session-id'

interface AssistantBranchState {
  siblingIds: string[]
  currentIndex: number
  total: number
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

function cloneAttachment(attachment: AttachmentRecord): AttachmentRecord {
  return {
    id: attachment.id,
    attachmentId: attachment.attachmentId,
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.size,
    kind: attachment.kind,
    status: attachment.status,
    uploadProgress: attachment.uploadProgress,
    errorMessage: attachment.errorMessage
  }
}

function cloneAgentStep(step: AgentStepRecord): AgentStepRecord {
  return {
    id: step.id,
    runId: step.runId,
    stepIndex: step.stepIndex,
    type: step.type,
    toolName: step.toolName,
    input: step.input,
    output: step.output,
    status: step.status,
    latencyMs: step.latencyMs,
    createdAt: step.createdAt,
    updatedAt: step.updatedAt
  }
}

function cloneCitation(citation: AgentCitationRecord): AgentCitationRecord {
  return {
    chunkId: citation.chunkId,
    documentId: citation.documentId,
    title: citation.title,
    chunkIndex: citation.chunkIndex,
    pageStart: citation.pageStart,
    pageEnd: citation.pageEnd,
    score: citation.score
  }
}

function cloneMessage(message: MessageRecord): MessageRecord {
  const rawMessage = toRaw(message)

  return {
    id: rawMessage.id,
    sessionId: rawMessage.sessionId,
    parentId: rawMessage.parentId,
    role: rawMessage.role,
    content: rawMessage.content,
    attachments: rawMessage.attachments?.map(cloneAttachment),
    reasoningContent: rawMessage.reasoningContent,
    status: rawMessage.status,
    agentSteps: rawMessage.agentSteps?.map(cloneAgentStep),
    citations: rawMessage.citations?.map(cloneCitation),
    createdAt: rawMessage.createdAt,
    updatedAt: rawMessage.updatedAt
  }
}

function cloneSession(session: SessionRecord): SessionRecord {
  const rawSession = toRaw(session)

  return {
    id: rawSession.id,
    title: rawSession.title,
    customTitle: rawSession.customTitle ?? null,
    preview: rawSession.preview,
    activeMessageId: rawSession.activeMessageId ?? null,
    createdAt: rawSession.createdAt,
    updatedAt: rawSession.updatedAt
  }
}

function compareMessages(left: MessageRecord, right: MessageRecord): number {
  return left.createdAt - right.createdAt || left.updatedAt - right.updatedAt || left.id.localeCompare(right.id)
}

function buildActivePath(messages: MessageRecord[], activeMessageId?: string | null): MessageRecord[] {
  if (!activeMessageId) {
    return []
  }

  const messageMap = new Map(messages.map((message) => [message.id, cloneMessage(message)]))
  const path: MessageRecord[] = []
  let currentId: string | undefined | null = activeMessageId

  while (currentId) {
    const message = messageMap.get(currentId)
    if (!message) {
      break
    }

    path.push(message)
    currentId = message.parentId
  }

  return path.reverse()
}

function deriveTitle(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized ? normalized.slice(0, 30) : 'New Chat'
}

function derivePreview(messages: MessageRecord[], activeMessageId?: string | null): string {
  const activePath = buildActivePath(messages, activeMessageId)
  const firstUserMessage =
    activePath.find((message) => message.role === 'user') ??
    messages.find((message) => message.role === 'user')

  return deriveTitle(firstUserMessage?.content ?? '')
}

export const useSessionStore = defineStore('sessions', () => {
  const sessions = ref<SessionRecord[]>([])
  const messagesBySessionId = ref<Record<string, MessageRecord[]>>({})
  const activeSessionId = ref<string | null>(null)
  const isLoaded = ref(false)

  const sortedSessions = computed(() =>
    [...sessions.value].sort((left, right) => right.updatedAt - left.updatedAt)
  )

  const activeSession = computed(() =>
    activeSessionId.value
      ? sessions.value.find((session) => session.id === activeSessionId.value) ?? null
      : null
  )

  const activeMessages = computed(() =>
    activeSessionId.value
      ? buildActivePath(
          messagesBySessionId.value[activeSessionId.value] ?? [],
          activeSession.value?.activeMessageId ?? null
        )
      : []
  )

  const hasActiveSession = computed(() => activeSessionId.value !== null)
  const hasStartedChat = computed(() => activeMessages.value.length > 0)

  function isSessionEmpty(session: SessionRecord): boolean {
    const sessionMessages = messagesBySessionId.value[session.id] ?? []

    return sessionMessages.length === 0 && !session.activeMessageId && !session.preview.trim()
  }

  function findReusableEmptySession(): SessionRecord | null {
    if (activeSessionId.value) {
      const currentActiveSession = sessions.value.find((session) => session.id === activeSessionId.value)
      if (currentActiveSession && isSessionEmpty(currentActiveSession)) {
        return currentActiveSession
      }
    }

    return sessions.value.find((session) => isSessionEmpty(session)) ?? null
  }

  function setActiveSession(sessionId: string | null) {
    activeSessionId.value = sessionId

    if (sessionId) {
      localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, sessionId)
      syncMessageBaseline(sessionId)
      return
    }

    localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY)
    syncMessageBaseline()
  }

  function syncMessageBaseline(preferredSessionId?: string | null) {
    const targetSessionId = preferredSessionId ?? activeSessionId.value ?? sessions.value[0]?.id ?? null
    const activeSessionRecord = targetSessionId
      ? sessions.value.find((session) => session.id === targetSessionId) ?? null
      : null
    const activeSessionMessages = targetSessionId ? messagesBySessionId.value[targetSessionId] ?? [] : []
    const totalMessages = Object.values(messagesBySessionId.value).reduce(
      (sum, sessionMessages) => sum + sessionMessages.length,
      0
    )

    recordMessageBaseline({
      totalMessages,
      activeSessionMessages: activeSessionMessages.length,
      activePathMessages: targetSessionId
        ? buildActivePath(activeSessionMessages, activeSessionRecord?.activeMessageId ?? null).length
        : 0,
      sessionCount: sessions.value.length,
      activeSessionId: targetSessionId
    })
  }

  function upsertSessionState(
    sessionId: string,
    nextMessages: MessageRecord[],
    activeMessageId?: string | null
  ): SessionRecord {
    const currentSession = sessions.value.find((session) => session.id === sessionId)
    const now = Date.now()
    const nextActiveMessageId =
      activeMessageId === undefined ? currentSession?.activeMessageId ?? null : activeMessageId
    const nextPreview = derivePreview(nextMessages, nextActiveMessageId)
    const resolvedTitle = currentSession?.customTitle?.trim() || nextPreview || currentSession?.title || 'New Chat'

    const nextSession: SessionRecord = {
      id: sessionId,
      title: resolvedTitle,
      customTitle: currentSession?.customTitle?.trim() || null,
      preview: nextPreview,
      activeMessageId: nextActiveMessageId,
      createdAt: currentSession?.createdAt ?? now,
      updatedAt: now
    }

    messagesBySessionId.value = {
      ...messagesBySessionId.value,
      [sessionId]: nextMessages.map(cloneMessage)
    }

    const filteredSessions = sessions.value.filter((session) => session.id !== sessionId)
    sessions.value = [nextSession, ...filteredSessions]
    syncMessageBaseline(activeSessionId.value ?? sessionId)

    return cloneSession(nextSession)
  }

  function replaceSessionState(nextSession: SessionRecord) {
    const clonedSession = cloneSession(nextSession)
    const filteredSessions = sessions.value.filter((session) => session.id !== clonedSession.id)
    sessions.value = [clonedSession, ...filteredSessions]
    syncMessageBaseline(activeSessionId.value ?? clonedSession.id)
    return clonedSession
  }

  async function persistSessionState(
    sessionId: string,
    nextMessages: MessageRecord[],
    activeMessageId?: string | null
  ) {
    const serializableMessages = nextMessages.map(cloneMessage)
    upsertSessionState(sessionId, serializableMessages, activeMessageId)
  }

  function setSessionState(sessionId: string, nextMessages: MessageRecord[], activeMessageId?: string | null) {
    upsertSessionState(sessionId, nextMessages, activeMessageId)
  }

  function getSessionMessages(sessionId: string): MessageRecord[] {
    return (messagesBySessionId.value[sessionId] ?? []).map(cloneMessage)
  }

  function getActiveMessageChain(sessionId: string): MessageRecord[] {
    const session = sessions.value.find((item) => item.id === sessionId)
    return buildActivePath(getSessionMessages(sessionId), session?.activeMessageId ?? null)
  }

  function upsertMessage(message: MessageRecord) {
    const currentSession = sessions.value.find((session) => session.id === message.sessionId)
    const existingMessage = getSessionMessages(message.sessionId).find((item) => item.id === message.id)
    const nextMessage = {
      ...message,
      agentSteps: message.agentSteps ?? existingMessage?.agentSteps,
      citations: message.citations ?? existingMessage?.citations
    }
    const nextMessages = [
      ...getSessionMessages(message.sessionId).filter((item) => item.id !== message.id),
      cloneMessage(nextMessage)
    ].sort(compareMessages)

    setSessionState(message.sessionId, nextMessages, currentSession?.activeMessageId ?? message.id)
  }

  function upsertServerState(input: {
    session?: SessionRecord
    messages?: MessageRecord[]
  }) {
    if (input.session) {
      replaceSessionState(input.session)
    }

    for (const message of input.messages ?? []) {
      upsertMessage(message)
    }

    if (input.session) {
      replaceSessionState(input.session)
    }
  }

  async function loadSessions() {
    const serverSessions = await listSessions()

    sessions.value = serverSessions.map(cloneSession)
    messagesBySessionId.value = serverSessions.reduce<Record<string, MessageRecord[]>>((acc, session) => {
      acc[session.id] = messagesBySessionId.value[session.id]?.map(cloneMessage) ?? []
      return acc
    }, {})
    isLoaded.value = true

    if (sessions.value.length === 0) {
      setActiveSession(null)
      return
    }

    const cachedActiveSessionId = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)
    const existingSession =
      sessions.value.find((session) => session.id === cachedActiveSessionId) ?? sessions.value[0]

    await selectSession(existingSession.id)
  }

  async function createSession(options?: { forceNew?: boolean }) {
    const reusableSession = options?.forceNew ? null : findReusableEmptySession()
    if (reusableSession) {
      setActiveSession(reusableSession.id)
      return reusableSession
    }

    const session = await createSessionRequest()
    replaceSessionState(session)
    messagesBySessionId.value = {
      ...messagesBySessionId.value,
      [session.id]: []
    }
    setActiveSession(session.id)
    return session
  }

  async function ensureActiveSession() {
    if (activeSessionId.value) {
      const existingSession = sessions.value.find((session) => session.id === activeSessionId.value)
      if (existingSession) {
        return existingSession
      }
    }

    return createSession()
  }

  async function selectSession(sessionId: string, options?: { preserveCachedStreaming?: boolean }) {
    if (!sessions.value.some((session) => session.id === sessionId)) {
      return
    }

    const cachedMessages = messagesBySessionId.value[sessionId] ?? []
    if (
      options?.preserveCachedStreaming &&
      cachedMessages.some((message) => message.status === 'streaming')
    ) {
      setActiveSession(sessionId)
      return
    }

    const [session, messages] = await Promise.all([
      getSession(sessionId),
      listSessionMessages(sessionId)
    ])

    replaceSessionState(session)
    messagesBySessionId.value = {
      ...messagesBySessionId.value,
      [sessionId]: messages.map(cloneMessage)
    }
    setActiveSession(sessionId)
  }

  async function deleteSession(
    sessionId: string,
    options?: { preserveStreamingSessionId?: string | null }
  ) {
    const sessionExists = sessions.value.some((session) => session.id === sessionId)
    if (!sessionExists) {
      return
    }

    await deleteSessionRequest(sessionId)

    sessions.value = sessions.value.filter((session) => session.id !== sessionId)

    const nextMessagesBySessionId = { ...messagesBySessionId.value }
    delete nextMessagesBySessionId[sessionId]
    messagesBySessionId.value = nextMessagesBySessionId

    if (activeSessionId.value !== sessionId) {
      return
    }

    const nextActiveSession = [...sessions.value].sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null
    if (nextActiveSession) {
      await selectSession(nextActiveSession.id, {
        preserveCachedStreaming: options?.preserveStreamingSessionId === nextActiveSession.id
      })
      return
    }

    setActiveSession(null)
  }

  async function renameSession(sessionId: string, title: string) {
    const currentSession = sessions.value.find((session) => session.id === sessionId)
    if (!currentSession) {
      return
    }

    const normalizedTitle = title.replace(/\s+/g, ' ').trim()
    const fallbackTitle = currentSession.preview || 'New Chat'
    const nextCustomTitle = normalizedTitle || null
    const nextSession = await updateSession(sessionId, {
      title: nextCustomTitle || fallbackTitle,
      customTitle: nextCustomTitle
    })

    replaceSessionState(nextSession)
  }

  function getAssistantBranchState(sessionId: string, messageId: string): AssistantBranchState | null {
    const messages = getSessionMessages(sessionId)
    const message = messages.find((item) => item.id === messageId)
    if (!message || message.role !== 'assistant') {
      return null
    }

    const siblingMessages = messages
      .filter((item) => item.role === 'assistant' && item.parentId === message.parentId)
      .sort(compareMessages)
    const currentIndex = siblingMessages.findIndex((item) => item.id === message.id)

    if (currentIndex === -1) {
      return null
    }

    return {
      siblingIds: siblingMessages.map((item) => item.id),
      currentIndex,
      total: siblingMessages.length
    }
  }

  async function selectAssistantBranch(sessionId: string, targetMessageId: string) {
    const currentSession = sessions.value.find((session) => session.id === sessionId)
    if (!currentSession) {
      return
    }

    const messages = getSessionMessages(sessionId)
    const targetMessage = messages.find((message) => message.id === targetMessageId)
    if (!targetMessage || targetMessage.role !== 'assistant') {
      return
    }

    const currentPath = buildActivePath(messages, currentSession.activeMessageId ?? null)
    if (currentPath.some((message) => message.id === targetMessageId)) {
      return
    }

    const nextSession = await selectMessageBranch(targetMessageId)
    replaceSessionState(nextSession)
  }

  async function appendUserMessage(content: string, sessionId?: string, attachments?: AttachmentRecord[]) {
    const ensuredSession = sessionId
      ? sessions.value.find((session) => session.id === sessionId) ?? await ensureActiveSession()
      : await ensureActiveSession()
    const targetSessionId = sessionId ?? ensuredSession.id
    const currentSession = sessions.value.find((session) => session.id === targetSessionId) ?? ensuredSession
    const nextMessage: MessageRecord = {
      id: createId('message'),
      sessionId: targetSessionId,
      parentId: currentSession.activeMessageId ?? undefined,
      role: 'user',
      content,
      attachments: attachments?.map((attachment) => ({ ...attachment })),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    const nextMessages = [
      ...getSessionMessages(targetSessionId),
      nextMessage
    ]

    await persistSessionState(targetSessionId, nextMessages, nextMessage.id)
  }

  async function appendAssistantPlaceholder(sessionId?: string, parentId?: string) {
    const ensuredSession = sessionId
      ? sessions.value.find((session) => session.id === sessionId) ?? await ensureActiveSession()
      : await ensureActiveSession()
    const targetSessionId = sessionId ?? ensuredSession.id
    const currentSession = sessions.value.find((session) => session.id === targetSessionId) ?? ensuredSession
    const nextMessage: MessageRecord = {
      id: createId('message'),
      sessionId: targetSessionId,
      parentId: parentId ?? currentSession.activeMessageId ?? undefined,
      role: 'assistant',
      content: '',
      reasoningContent: '',
      status: 'streaming',
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    const nextMessages = [
      ...getSessionMessages(targetSessionId),
      nextMessage
    ]

    await persistSessionState(targetSessionId, nextMessages, nextMessage.id)
    return nextMessage
  }

  async function patchMessage(
    sessionId: string,
    messageId: string,
    updater: (message: MessageRecord) => MessageRecord,
    options?: { persist?: boolean }
  ) {
    const currentSession = sessions.value.find((session) => session.id === sessionId)
    const currentMessages = getSessionMessages(sessionId)
    const targetMessage = currentMessages.find((message) => message.id === messageId)
    if (!targetMessage) {
      return
    }

    const nextMessages = currentMessages.map((message) =>
      message.id === messageId
        ? {
            ...updater(message),
            updatedAt: Date.now()
          }
        : message
    )

    if (options?.persist === false) {
      setSessionState(sessionId, nextMessages, currentSession?.activeMessageId ?? null)
      return
    }

    await persistSessionState(sessionId, nextMessages, currentSession?.activeMessageId ?? null)
  }

  async function regenerateLastAssistantReply(sessionId: string) {
    const currentSession = sessions.value.find((session) => session.id === sessionId)
    if (!currentSession) {
      return null
    }

    const activePath = buildActivePath(getSessionMessages(sessionId), currentSession.activeMessageId ?? null)
    const currentAssistant = activePath[activePath.length - 1]
    const parentMessage = activePath[activePath.length - 2]

    if (currentAssistant?.role !== 'assistant' || !parentMessage) {
      return null
    }

    const requestMessages = activePath.slice(0, -1).map(cloneMessage)

    const placeholder = await appendAssistantPlaceholder(sessionId, parentMessage.id)

    return {
      requestMessages,
      messageId: placeholder.id,
      parentId: parentMessage.id
    }
  }

  return {
    sessions: sortedSessions,
    activeMessages,
    activeSessionId,
    hasActiveSession,
    hasStartedChat,
    isLoaded,
    appendAssistantPlaceholder,
    appendUserMessage,
    createSession,
    ensureActiveSession,
    deleteSession,
    renameSession,
    getAssistantBranchState,
    getActiveMessageChain,
    getSessionMessages,
    loadSessions,
    patchMessage,
    regenerateLastAssistantReply,
    selectAssistantBranch,
    selectSession,
    upsertServerState
  }
})
