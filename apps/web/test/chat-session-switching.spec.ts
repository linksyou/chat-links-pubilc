import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StreamCreatedPayload, StreamDonePayload } from '../src/api/chat'
import { useChatRuntime } from '../src/composables/useChatRuntime'
import type { MessageRecord, SessionRecord } from '../src/db/chat'
import { useSessionStore } from '../src/store/sessions'

const EMPTY_USAGE = {
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  promptTokens: null,
  completionTokens: null,
  estimated: false
}

function session(id: string): SessionRecord {
  return {
    id,
    title: id,
    customTitle: null,
    preview: id,
    activeMessageId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function message(overrides: Partial<MessageRecord> & Pick<MessageRecord, 'id' | 'sessionId' | 'role'>): MessageRecord {
  return {
    content: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('chat session switching during generation', () => {
  it('keeps the original session stream alive while another session is selected', async () => {
    let finishStream!: (payload: StreamDonePayload) => void
    let streamSignal: AbortSignal | undefined
    const streamDone = new Promise<StreamDonePayload>((resolve) => {
      finishStream = resolve
    })
    const createSession = vi.fn(async () => session('session-b'))
    const deleteSession = vi.fn(async () => undefined)
    const mockSessionStore = reactive({
      activeSessionId: 'session-a' as string | null,
      createSession,
      deleteSession,
      getActiveMessageChain: () => [],
      getSessionMessages: () => [],
      ensureActiveSession: async () => session('session-a'),
      patchMessage: async () => undefined,
      upsertServerState: () => undefined,
      selectSession: async (sessionId: string) => {
        mockSessionStore.activeSessionId = sessionId
      }
    })
    const sessionStore = mockSessionStore as unknown as ReturnType<typeof useSessionStore>
    const requestStream = vi.fn(async (_sessionId, _input, handlers) => {
      streamSignal = handlers.signal
      const payload = await streamDone
      handlers.onDone?.(payload)
      return {
        content: payload.assistantMessage.content,
        reasoningContent: payload.assistantMessage.reasoningContent ?? '',
        usage: payload.usage,
        startedAt: 1,
        firstChunkAt: 2,
        completedAt: 3,
        chunkCount: 1,
        ...payload
      }
    })
    const runtime = useChatRuntime({
      sessionStore,
      requestStream: requestStream as Parameters<typeof useChatRuntime>[0]['requestStream']
    })

    runtime.prompt.value = 'hello'
    const sendPromise = runtime.send()
    await vi.waitFor(() => expect(requestStream).toHaveBeenCalledOnce())

    expect(runtime.generatingSessionIds.value).toEqual(['session-a'])
    expect(runtime.isSending.value).toBe(true)

    await runtime.selectSession('session-b')
    await runtime.stop()
    await runtime.createSession()
    await runtime.deleteSession('session-b')

    expect(streamSignal?.aborted).toBe(false)
    expect(createSession).toHaveBeenCalledWith({ forceNew: true })
    expect(deleteSession).toHaveBeenCalledWith('session-b', {
      preserveStreamingSessionId: 'session-a'
    })
    expect(runtime.generatingSessionIds.value).toEqual(['session-a'])
    expect(runtime.isGenerationActive.value).toBe(true)
    expect(runtime.isSending.value).toBe(false)

    const created: StreamCreatedPayload = {
      session: session('session-a'),
      userMessage: message({ id: 'user-a', sessionId: 'session-a', role: 'user', content: 'hello' }),
      assistantMessage: message({ id: 'assistant-a', sessionId: 'session-a', role: 'assistant', content: 'done' })
    }
    finishStream({ ...created, usage: EMPTY_USAGE })
    await sendPromise

    expect(runtime.generatingSessionIds.value).toEqual([])
    expect(runtime.state.value).toBe('idle')
  })

  it('activates a cached streaming session without replacing its local messages', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key)
    })
    setActivePinia(createPinia())
    const store = useSessionStore()
    const streamingMessage = message({
      id: 'assistant-a',
      sessionId: 'session-a',
      role: 'assistant',
      content: 'partial answer',
      status: 'streaming'
    })

    store.upsertServerState({
      session: { ...session('session-a'), activeMessageId: streamingMessage.id },
      messages: [streamingMessage]
    })
    await store.selectSession('session-a', { preserveCachedStreaming: true })

    expect(store.activeSessionId).toBe('session-a')
    expect(store.getSessionMessages('session-a')).toEqual([streamingMessage])
  })
})
