import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import {
  createBundledHighlighter,
  type DynamicImportLanguageRegistration,
  type DynamicImportThemeRegistration,
  type HighlighterGeneric
} from 'shiki/core'
import { createOnigurumaEngine } from 'shiki/engine/oniguruma'
import onigWasm from 'shiki/wasm'
import { unified } from 'unified'
import { recordMarkdownRenderMetric } from './markdownMetrics'

type CodeBlock = {
  language: string
  code: string
}

interface RenderMarkdownOptions {
  cacheKey?: string
}

const CODE_BLOCK_TOKEN_PREFIX = '@@CHATLINKS_CODE_BLOCK_'
const SHIKI_THEME = 'github-dark'
const MARKDOWN_RENDER_CACHE_LIMIT = 300

type SupportedLanguage =
  | 'markdown'
  | 'bash'
  | 'json'
  | 'typescript'
  | 'vue'
  | 'javascript'
  | 'html'
  | 'css'

type MarkdownHighlighter = HighlighterGeneric<SupportedLanguage, typeof SHIKI_THEME>

const DEFAULT_LANGUAGES: SupportedLanguage[] = ['markdown', 'bash', 'json', 'typescript', 'vue']

const LANGUAGE_LOADERS: Record<SupportedLanguage, DynamicImportLanguageRegistration> = {
  markdown: () => import('@shikijs/langs/md'),
  bash: () => import('@shikijs/langs/bash'),
  json: () => import('@shikijs/langs/json'),
  typescript: () => import('@shikijs/langs/typescript'),
  vue: () => import('@shikijs/langs/vue'),
  javascript: () => import('@shikijs/langs/javascript'),
  html: () => import('@shikijs/langs/html'),
  css: () => import('@shikijs/langs/css')
}

const LANGUAGE_ALIASES: Record<string, SupportedLanguage | 'text'> = {
  '': 'text',
  text: 'text',
  plain: 'text',
  plaintext: 'text',
  txt: 'text',
  md: 'markdown',
  markdown: 'markdown',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  zsh: 'bash',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  js: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  vue: 'vue',
  html: 'html',
  xml: 'html',
  css: 'css'
}

const createHighlighter = createBundledHighlighter({
  engine: () => createOnigurumaEngine(onigWasm),
  themes: {
    [SHIKI_THEME]: (() => import('@shikijs/themes/github-dark')) satisfies DynamicImportThemeRegistration
  } satisfies Record<typeof SHIKI_THEME, DynamicImportThemeRegistration>,
  langs: LANGUAGE_LOADERS
})

let highlighterPromise: Promise<MarkdownHighlighter> | null = null
const languageLoadPromises = new Map<SupportedLanguage, Promise<void>>()
const markdownRenderCache = new Map<string, Promise<string>>()

function getHighlighter() {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: [SHIKI_THEME],
      langs: DEFAULT_LANGUAGES
    })
  }

  return highlighterPromise
}

function normalizeLanguage(language: string): SupportedLanguage | 'text' {
  const normalized = language.trim().toLowerCase()
  return LANGUAGE_ALIASES[normalized] ?? 'text'
}

async function ensureLanguageLoaded(highlighter: MarkdownHighlighter, language: SupportedLanguage) {
  const loadedLanguages = new Set(highlighter.getLoadedLanguages().map((item) => String(item)))
  if (loadedLanguages.has(language)) {
    return
  }

  const existingPromise = languageLoadPromises.get(language)
  if (existingPromise) {
    await existingPromise
    return
  }

  const loadPromise = highlighter.loadLanguage(language)
  languageLoadPromises.set(language, loadPromise)

  try {
    await loadPromise
  } finally {
    languageLoadPromises.delete(language)
  }
}

function normalizeFenceMarkers(source: string) {
  return source
    .replace(/^[ \t]+(```|~~~)/gm, '$1')
    .replace(/^[ \t]*\\(```|~~~)/gm, '$1')
}

function stripEmptyCodeFences(source: string) {
  let nextSource = source

  // Remove malformed empty fenced blocks like:
  // ```
  // ```
  // or:
  // ```js
  // ```
  for (;;) {
    const updated = nextSource.replace(/(^|\n)(```|~~~)([\w-]+)?[ \t]*\n[ \t]*\n?\2(?=\n|$)/g, '$1')
    if (updated === nextSource) {
      return updated
    }

    nextSource = updated
  }
}

function extractCodeBlocks(source: string) {
  const codeBlocks: CodeBlock[] = []

  const markdown = source.replace(/(^|\n)(```|~~~)([\w-]+)?\n([\s\S]*?)\n\2(?=\n|$)/g, (_, prefix = '', __, language = '', code = '') => {
    const index = codeBlocks.length
    codeBlocks.push({
      language: language.trim().toLowerCase(),
      code: code.trimEnd()
    })
    return `${prefix}${CODE_BLOCK_TOKEN_PREFIX}${index}@@`
  })

  return { markdown, codeBlocks }
}

function getMeaningfulLines(block: string) {
  return block
    .split('\n')
    .map((line) => line.replace(/\s+$/g, ''))
    .filter((line) => line.trim().length > 0)
}

function getLastMeaningfulLine(block: string) {
  const lines = getMeaningfulLines(block)
  return lines[lines.length - 1]?.trim() ?? ''
}

function isLikelyMethodSignatureLine(line: string) {
  const trimmed = line.trim()

  if (!trimmed || /^(if|for|while|switch|catch|function)\b/.test(trimmed)) {
    return false
  }

  return /^(?:(?:public|private|protected|static|readonly|override|abstract|async|get|set)\s+)*(?:\*?\s*)?(?:[#\w$]+|\[[^\]]+\])(?:<[^>\n]+>)?\s*\([^)]*\)\s*(?::\s*[^={;]+)?\s*(?:\{|=>|;|,\s*$)/.test(
    trimmed
  )
}

function isTypeScriptPropertySignatureLine(line: string) {
  const trimmed = line.trim()

  if (!trimmed || /^(if|for|while|switch|return)\b/.test(trimmed)) {
    return false
  }

  return /^(?:(?:public|private|protected|static|readonly|declare)\s+)*(?:[#\w$]+|\[[^\]]+\])\??:\s*(?:readonly\s+)?[A-Za-z_$][\w<>\[\]., |&?:]*[;,]?$/.test(
    trimmed
  )
}

function isStructuralCodeLine(line: string) {
  const trimmed = line.trim()
  return /^[{}()[\],.;]+$/.test(trimmed)
}

function isLikelyCodeLine(line: string) {
  const trimmed = line.trim()

  if (!trimmed) {
    return false
  }

  if (/^(#{1,6}\s|\*\s|-\s|\d+\.\s|>\s)/.test(trimmed)) {
    return false
  }

  if (/^\|.*\|$/.test(trimmed)) {
    return false
  }

  return (
    isLikelyMethodSignatureLine(trimmed) ||
    isTypeScriptPropertySignatureLine(trimmed) ||
    isStructuralCodeLine(trimmed) ||
    /^(\/\*\*?|\*\/|\* |\/\/|function\s|\w+\s*\(|if\s*\(|for\s*\(|while\s*\(|switch\s*\(|try\s*\{|catch\s*\(|return\b|const\b|let\b|var\b|import\b|export\b|class\b)/.test(
      trimmed
    ) ||
    /[{};]$/.test(trimmed) ||
    /=>\s*[{(]?/.test(trimmed)
  )
}

function isLikelySingleLineCode(line: string) {
  const trimmed = line.trim()

  if (!trimmed || trimmed.length < 20) {
    return false
  }

  if (/^(#{1,6}\s|\*\s|-\s|\d+\.\s|>\s)/.test(trimmed)) {
    return false
  }

  if (/^\|.*\|$/.test(trimmed)) {
    return false
  }

  return (
    (/^(const|let|var|function|class|return|import|export)\b/.test(trimmed) ||
      isLikelyMethodSignatureLine(trimmed) ||
      isTypeScriptPropertySignatureLine(trimmed) ||
      /^[\w$.[\]]+\s*\([^)]*\)\s*\{/.test(trimmed) ||
      (((/=>/.test(trimmed) || /^[\w$.[\]]+\s*=/.test(trimmed)) && /[{};]/.test(trimmed)))) &&
    !/[\u3002\uff01\uff1f\uff1a]$/.test(trimmed)
  )
}

function isLikelyCodeBlock(block: string) {
  const lines = getMeaningfulLines(block)

  if (lines.length === 1) {
    return isLikelySingleLineCode(lines[0])
  }

  if (lines.length < 2) {
    return false
  }

  const codeLineCount = lines.filter(isLikelyCodeLine).length
  const braceBalance = lines.join('\n').match(/[{}]/g)?.length ?? 0

  return codeLineCount >= Math.max(2, Math.ceil(lines.length * 0.45)) || (codeLineCount >= 2 && braceBalance >= 2)
}

function detectCodeLanguage(block: string) {
  const sample = block.toLowerCase()
  const meaningfulLines = getMeaningfulLines(block)
  const firstLine = meaningfulLines[0]?.trim() ?? ''

  if (/<template\b|<script\b|<style\b/.test(sample)) {
    return 'vue'
  }

  if (/^\s*</m.test(block) && /<\/?[a-z]/i.test(block)) {
    return 'html'
  }

  if (
    /\b(interface|type|enum|implements|readonly|private|protected|public|abstract|override|declare|keyof|infer|satisfies|import\s+type)\b/.test(
      sample
    ) ||
    /\b(?:const|let|var)\s+\w+\s*:\s*[A-Za-z_$][\w<>\[\]., |&?:]*/.test(block) ||
    /\([^)]*:\s*[A-Za-z_$][\w<>\[\]., |&?:]*(?:\s*=\s*[^,)]+)?[^)]*\)/.test(block) ||
    /\)\s*:\s*[A-Za-z_$][\w<>\[\]., |&?:]*/.test(block) ||
    isTypeScriptPropertySignatureLine(firstLine)
  ) {
    return 'typescript'
  }

  if (
    /\b(const|let|var|function|class|=>)\b/.test(sample) ||
    isLikelyMethodSignatureLine(firstLine) ||
    /\b(?:on|off|emit|once|addlistener|removelistener)\s*\([^)]*\)\s*\{/.test(sample)
  ) {
    return 'javascript'
  }

  return ''
}

function resolveCodeBlockLanguage(block: CodeBlock) {
  const normalized = normalizeLanguage(block.language)
  if (normalized !== 'text') {
    return normalized
  }

  return detectCodeLanguage(block.code)
}

function isJavaScriptFamilyLanguage(language: string) {
  const normalized = normalizeLanguage(language)
  return normalized === 'javascript' || normalized === 'typescript'
}

function areCompatibleCodeLanguages(previousLanguage: string, currentLanguage: string) {
  if (!previousLanguage || !currentLanguage) {
    return true
  }

  if (previousLanguage === currentLanguage) {
    return true
  }

  return isJavaScriptFamilyLanguage(previousLanguage) && isJavaScriptFamilyLanguage(currentLanguage)
}

function hasOpenCodeContext(block: string) {
  const openingBraceCount = block.match(/\{/g)?.length ?? 0
  const closingBraceCount = block.match(/\}/g)?.length ?? 0

  if (openingBraceCount > closingBraceCount) {
    return true
  }

  const lastLine = getLastMeaningfulLine(block)
  return /(?:\{|=>\s*\{|=\s*\{|class\s+\w[^{]*\{|interface\s+\w[^{]*\{)\s*$/.test(lastLine)
}

function isLikelyContinuationBlock(block: string) {
  const lines = getMeaningfulLines(block)

  if (!lines.length) {
    return false
  }

  const firstCodeLine = lines[0].trim()
  if (isLikelyMethodSignatureLine(firstCodeLine) || isTypeScriptPropertySignatureLine(firstCodeLine)) {
    return true
  }

  if (/^@\w/.test(firstCodeLine) && lines.some((line) => isLikelyMethodSignatureLine(line))) {
    return true
  }

  return lines.every((line) => isStructuralCodeLine(line))
}

function mergeCodeBlocks(previous: CodeBlock, current: CodeBlock) {
  const mergedCode = [previous.code.trimEnd(), current.code.trim()].filter(Boolean).join('\n\n')
  const mergedLanguage = resolveCodeBlockLanguage({ language: previous.language, code: mergedCode })

  previous.code = mergedCode
  previous.language = mergedLanguage || previous.language || current.language
}

function getCodeBlockTokenIndex(segment: string) {
  const match = segment.trim().match(/^@@CHATLINKS_CODE_BLOCK_(\d+)@@$/)
  if (!match) {
    return null
  }

  return Number(match[1])
}

function normalizeLooseCodeBlocks(source: string, codeBlocks: CodeBlock[]) {
  const segments = source.split(/(\n\s*\n)/)
  const output: string[] = []
  let pendingDelimiter = ''
  let previousCodeBlockIndex: number | null = null

  for (const segment of segments) {
    if (!segment) {
      continue
    }

    if (/^\n\s*\n$/.test(segment)) {
      pendingDelimiter += segment
      continue
    }

    const tokenIndex = getCodeBlockTokenIndex(segment)
    if (tokenIndex !== null) {
      if (
        previousCodeBlockIndex !== null &&
        areCompatibleCodeLanguages(
          String(resolveCodeBlockLanguage(codeBlocks[previousCodeBlockIndex])),
          String(resolveCodeBlockLanguage(codeBlocks[tokenIndex]))
        ) &&
        hasOpenCodeContext(codeBlocks[previousCodeBlockIndex].code) &&
        isLikelyContinuationBlock(codeBlocks[tokenIndex].code)
      ) {
        mergeCodeBlocks(codeBlocks[previousCodeBlockIndex], codeBlocks[tokenIndex])
        pendingDelimiter = ''
        continue
      }

      output.push(pendingDelimiter, segment.trim())
      pendingDelimiter = ''
      previousCodeBlockIndex = tokenIndex
      continue
    }

    if (!segment.trim()) {
      pendingDelimiter += segment
      continue
    }

    if (!isLikelyCodeBlock(segment)) {
      output.push(pendingDelimiter, segment)
      pendingDelimiter = ''
      previousCodeBlockIndex = null
      continue
    }

    const nextCodeBlock: CodeBlock = {
      language: detectCodeLanguage(segment),
      code: segment.trim()
    }

    if (
      previousCodeBlockIndex !== null &&
      areCompatibleCodeLanguages(
        String(resolveCodeBlockLanguage(codeBlocks[previousCodeBlockIndex])),
        String(resolveCodeBlockLanguage(nextCodeBlock))
      ) &&
      hasOpenCodeContext(codeBlocks[previousCodeBlockIndex].code) &&
      isLikelyContinuationBlock(nextCodeBlock.code)
    ) {
      mergeCodeBlocks(codeBlocks[previousCodeBlockIndex], nextCodeBlock)
      pendingDelimiter = ''
      continue
    }

    const nextIndex = codeBlocks.length
    codeBlocks.push(nextCodeBlock)
    output.push(pendingDelimiter, `${CODE_BLOCK_TOKEN_PREFIX}${nextIndex}@@`)
    pendingDelimiter = ''
    previousCodeBlockIndex = nextIndex
  }

  output.push(pendingDelimiter)
  return { markdown: output.join(''), codeBlocks }
}

function createSanitizeSchema() {
  const attributes = defaultSchema.attributes ?? {}

  return {
    ...defaultSchema,
    tagNames: [...(defaultSchema.tagNames ?? []), 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    attributes: {
      ...attributes,
      a: [...(attributes.a ?? []), ['target', '_blank'], ['rel', 'noreferrer']],
      div: [...(attributes.div ?? []), ['className', 'table-wrapper']],
      table: [...(attributes.table ?? []), ['className']],
      th: [...(attributes.th ?? []), ['align']],
      td: [...(attributes.td ?? []), ['align']]
    }
  } as typeof defaultSchema
}

function formatLanguageLabel(language: string) {
  const normalized = language.trim().toLowerCase()

  if (!normalized) {
    return 'Plain text'
  }

  const labels: Record<string, string> = {
    bash: 'Bash',
    css: 'CSS',
    html: 'HTML',
    javascript: 'JavaScript',
    js: 'JavaScript',
    json: 'JSON',
    markdown: 'Markdown',
    md: 'Markdown',
    plaintext: 'Plain text',
    shell: 'Shell',
    sh: 'Shell',
    text: 'Plain text',
    typescript: 'TypeScript',
    ts: 'TypeScript',
    vue: 'Vue'
  }

  return labels[normalized] ?? normalized.charAt(0).toUpperCase() + normalized.slice(1)
}

function escapeHtml(source: string) {
  return source
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeAttribute(source: string) {
  return escapeHtml(source)
}

function decodeHtml(source: string) {
  return source
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function wrapCodeBlockHtml(html: string, language: string, code: string) {
  const label = escapeHtml(formatLanguageLabel(language))
  const encodedCode = escapeAttribute(encodeURIComponent(code))

  return [
    `<div class="code-block" data-language="${label}">`,
    '  <div class="code-block__header">',
    '    <div class="code-block__chrome" aria-hidden="true">',
    '      <span class="code-block__dot code-block__dot--red"></span>',
    '      <span class="code-block__dot code-block__dot--amber"></span>',
    '      <span class="code-block__dot code-block__dot--green"></span>',
    '    </div>',
    `    <span class="code-block__label">${label}</span>`,
    `    <button class="code-block__copy" type="button" data-code="${encodedCode}" aria-label="Copy code">Copy</button>`,
    '  </div>',
    `  <div class="code-block__body">${html}</div>`,
    '</div>'
  ].join('')
}

function wrapTables(html: string) {
  return html.replace(/<table>/g, '<div class="table-wrapper"><table>').replace(/<\/table>/g, '</table></div>')
}

async function renderCodeBlock(block: CodeBlock): Promise<string> {
  const sourceCode = block.code || ' '

  if (!sourceCode.trim()) {
    return ''
  }

  try {
    const highlighter = await getHighlighter()
    const resolvedLanguage = resolveCodeBlockLanguage(block)
    const language = normalizeLanguage(String(resolvedLanguage))

    if (language !== 'text') {
      await ensureLanguageLoaded(highlighter, language)
    }

    const html = highlighter.codeToHtml(sourceCode, {
      lang: language,
      theme: SHIKI_THEME
    })

    return wrapCodeBlockHtml(html, String(resolvedLanguage || language), block.code || '')
  } catch {
    const fallbackHtml = `<pre><code>${escapeHtml(sourceCode)}</code></pre>`
    return wrapCodeBlockHtml(fallbackHtml, String(resolveCodeBlockLanguage(block) || 'text'), block.code || '')
  }
}

async function replaceCodeBlockTokens(html: string, codeBlocks: CodeBlock[]) {
  let nextHtml = html

  for (let index = 0; index < codeBlocks.length; index += 1) {
    const token = `${CODE_BLOCK_TOKEN_PREFIX}${index}@@`
    const renderedBlock = await renderCodeBlock(codeBlocks[index])
    nextHtml = nextHtml.replace(`<p>${token}</p>`, renderedBlock).replace(token, renderedBlock)
  }

  return nextHtml
}

async function replaceHtmlPreBlocks(html: string) {
  const matches = Array.from(html.matchAll(/<pre><code(?: class="language-([^"]+)")?>([\s\S]*?)<\/code><\/pre>/g))
  let nextHtml = html

  for (const match of matches) {
    const [fullMatch, language = '', encodedCode = ''] = match
    const code = decodeHtml(encodedCode).replace(/\n$/, '')
    const renderedBlock = await renderCodeBlock({
      language: language || detectCodeLanguage(code),
      code
    })
    nextHtml = nextHtml.replace(fullMatch, renderedBlock)
  }

  return nextHtml
}

function fallbackPlainTextToHtml(source: string) {
  return source
    .trim()
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('\n')
}

function isPlainTextMessage(source: string) {
  return !/[`*_#[\]()>|~-]/.test(source) && !/^\s*(?:[-*+]\s|\d+\.\s|>)/m.test(source)
}

function setCachedRenderResult(cacheKey: string, value: Promise<string>) {
  if (markdownRenderCache.has(cacheKey)) {
    markdownRenderCache.delete(cacheKey)
  }

  markdownRenderCache.set(cacheKey, value)

  if (markdownRenderCache.size > MARKDOWN_RENDER_CACHE_LIMIT) {
    const oldestKey = markdownRenderCache.keys().next().value
    if (oldestKey) {
      markdownRenderCache.delete(oldestKey)
    }
  }
}

async function renderMarkdownToHtmlInternal(source: string): Promise<string> {
  if (!source.trim()) {
    return ''
  }

  const renderStart = performance.now()
  const normalizedSource = stripEmptyCodeFences(normalizeFenceMarkers(source.replace(/\r\n/g, '\n')))

  if (isPlainTextMessage(normalizedSource)) {
    const renderedHtml = fallbackPlainTextToHtml(normalizedSource)
    recordMarkdownRenderMetric(performance.now() - renderStart, source.length, renderedHtml.length)
    return renderedHtml
  }

  const extracted = extractCodeBlocks(normalizedSource)
  const normalized = normalizeLooseCodeBlocks(extracted.markdown, extracted.codeBlocks)
  let renderedHtml = ''

  try {
    const rendered = await unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkRehype)
      .use(rehypeSanitize, createSanitizeSchema())
      .use(rehypeStringify)
      .process(normalized.markdown)

    renderedHtml = wrapTables(
      await replaceHtmlPreBlocks(await replaceCodeBlockTokens(String(rendered), normalized.codeBlocks))
    )
    renderedHtml ||= fallbackPlainTextToHtml(normalizedSource)
  } catch {
    try {
      const html = await replaceCodeBlockTokens(fallbackPlainTextToHtml(normalized.markdown), normalized.codeBlocks)
      renderedHtml = wrapTables(await replaceHtmlPreBlocks(html)) || fallbackPlainTextToHtml(normalizedSource)
    } catch {
      renderedHtml = fallbackPlainTextToHtml(normalizedSource)
    }
  }

  recordMarkdownRenderMetric(performance.now() - renderStart, source.length, renderedHtml.length)
  return renderedHtml
}

export async function renderMarkdownToHtml(source: string, options: RenderMarkdownOptions = {}): Promise<string> {
  const cacheKey = options.cacheKey?.trim()
  if (!cacheKey) {
    return renderMarkdownToHtmlInternal(source)
  }

  const cached = markdownRenderCache.get(cacheKey)
  if (cached) {
    return cached
  }

  const pendingRender = renderMarkdownToHtmlInternal(source).catch((error) => {
    markdownRenderCache.delete(cacheKey)
    throw error
  })

  setCachedRenderResult(cacheKey, pendingRender)
  return pendingRender
}
