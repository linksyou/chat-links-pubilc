import Dexie, { type Table } from 'dexie'
import type { AttachmentRecord } from '../utils/attachments'

export type SessionStatus = 'idle' | 'streaming' | 'stopped' | 'error'

export interface SessionRecord {
  id: string
  title: string
  customTitle?: string | null
  preview: string
  activeMessageId?: string | null
  createdAt: number
  updatedAt: number
}

export interface MessageRecord {
  id: string
  sessionId: string
  parentId?: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  attachments?: AttachmentRecord[]
  reasoningContent?: string
  status?: SessionStatus
  agentSteps?: AgentStepRecord[]
  citations?: AgentCitationRecord[]
  createdAt: number
  updatedAt: number
}

export interface AgentStepRecord {
  id: string
  runId: string
  stepIndex: number
  type: 'thought' | 'tool_call' | 'tool_result' | 'final'
  toolName: string | null
  input?: unknown
  output?: unknown
  status: 'running' | 'completed' | 'error'
  latencyMs: number | null
  createdAt: number
  updatedAt: number
}

export interface AgentCitationRecord {
  chunkId: string
  documentId: string
  title: string
  chunkIndex: number
  pageStart: number | null
  pageEnd: number | null
  score: number
}

class ChatLinksDatabase extends Dexie {
  sessions!: Table<SessionRecord, string>
  messages!: Table<MessageRecord, string>

  constructor() {
    super('chatlinks-db')

    this.version(1).stores({
      sessions: 'id, updatedAt, createdAt',
      messages: 'id, sessionId, updatedAt, createdAt'
    })

    this.version(2)
      .stores({
        sessions: 'id, updatedAt, createdAt, activeMessageId',
        messages: 'id, sessionId, parentId, updatedAt, createdAt'
      })
      .upgrade(async (tx) => {
        const sessionTable = tx.table('sessions') as Table<SessionRecord, string>
        const messageTable = tx.table('messages') as Table<MessageRecord, string>
        const sessions = await sessionTable.toArray()
        const messages = await messageTable.orderBy('createdAt').toArray()

        const messagesBySessionId = messages.reduce<Record<string, MessageRecord[]>>((acc, message) => {
          if (!acc[message.sessionId]) {
            acc[message.sessionId] = []
          }

          acc[message.sessionId].push(message)
          return acc
        }, {})

        const nextMessages: MessageRecord[] = []
        const nextSessions: SessionRecord[] = sessions.map((session) => {
          const sessionMessages = messagesBySessionId[session.id] ?? []
          let previousMessageId: string | undefined

          for (const message of sessionMessages) {
            nextMessages.push({
              ...message,
              parentId: message.parentId ?? previousMessageId
            })
            previousMessageId = message.id
          }

          return {
            ...session,
            activeMessageId: session.activeMessageId ?? previousMessageId ?? null
          }
        })

        if (nextMessages.length > 0) {
          await messageTable.bulkPut(nextMessages)
        }

        if (nextSessions.length > 0) {
          await sessionTable.bulkPut(nextSessions)
        }
      })

    this.version(3).stores({
      sessions: 'id, updatedAt, createdAt, activeMessageId',
      messages: 'id, sessionId, parentId, updatedAt, createdAt'
    })

    this.version(4).stores({
      sessions: 'id, updatedAt, createdAt, activeMessageId',
      messages: 'id, sessionId, parentId, updatedAt, createdAt'
    })

    this.version(5).stores({
      sessions: 'id, updatedAt, createdAt, activeMessageId',
      messages: 'id, sessionId, parentId, updatedAt, createdAt'
    })
  }
}

export const chatDb = new ChatLinksDatabase()
