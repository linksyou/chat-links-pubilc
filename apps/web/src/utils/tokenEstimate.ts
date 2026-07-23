import type { ChatMessage } from '../api/chat'

export function estimateTextTokens(text: string): number {
  if (!text.trim()) {
    return 0
  }

  const chineseChars = (text.match(/[\u4e00-\u9fff]/g) ?? []).length
  const totalChars = text.length
  const nonChineseChars = Math.max(totalChars - chineseChars, 0)
  const codeFenceChars = (text.match(/```[\s\S]*?```/g) ?? []).join('').length
  const chineseTokens = chineseChars / 1.6
  const nonChineseTokens = nonChineseChars / 4
  const codeTokens = codeFenceChars / 3

  return Math.max(1, Math.round(chineseTokens + nonChineseTokens + codeTokens))
}

export function estimateMessagesTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => {
    if (typeof message.content === 'string') {
      return sum + estimateTextTokens(message.content) + 4
    }

    const partTokens = message.content.reduce((partSum, part) => {
      if (part.type === 'text') {
        return partSum + estimateTextTokens(part.text)
      }

      return partSum + estimateTextTokens(part.file.filename) + 16
    }, 0)

    return sum + partTokens + 4
  }, 0)
}

export function estimateOutputTokens(content: string, reasoningContent = ''): number {
  return estimateTextTokens(content) + estimateTextTokens(reasoningContent)
}
