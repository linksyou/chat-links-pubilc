import type { MessageRecord } from '../../db/chat'

export interface AssistantBranchView {
  siblingIds: string[]
  currentIndex: number
  total: number
}

export type ViewMessage = Pick<
  MessageRecord,
  | 'id'
  | 'role'
  | 'content'
  | 'attachments'
  | 'reasoningContent'
  | 'status'
  | 'updatedAt'
  | 'agentSteps'
  | 'citations'
> & {
  branchState?: AssistantBranchView | null
}
