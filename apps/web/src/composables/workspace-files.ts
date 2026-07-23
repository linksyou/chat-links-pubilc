export const MAX_READ_BYTES = 384 * 1024
export const MAX_WRITE_BYTES = 512 * 1024
const MAX_SEARCH_FILES = 400
const MAX_SEARCH_BYTES = 4 * 1024 * 1024

const IGNORED_DIRECTORIES = new Set([
  '.git',
  '.next',
  '.nuxt',
  '.output',
  'coverage',
  'dist',
  'build',
  'node_modules',
  'target'
])

export type WorkspaceToolErrorCode =
  | 'BINARY_FILE'
  | 'CHANGE_APPROVAL_PENDING'
  | 'FILE_ALREADY_EXISTS'
  | 'FILE_CONFLICT'
  | 'FILE_NOT_FOUND'
  | 'FILE_TOO_LARGE'
  | 'INVALID_TOOL_INPUT'
  | 'SENSITIVE_PATH'
  | 'USER_REJECTED'
  | 'WORKSPACE_CANCELLED'
  | 'WORKSPACE_NOT_READY'
  | 'WORKSPACE_PERMISSION_REQUIRED'
  | 'WORKSPACE_TOOL_FAILED'
  | 'WRITE_VERIFICATION_FAILED'

export type WorkspaceWriteOperation = 'create' | 'replace'

export interface PreparedWorkspaceWrite {
  path: string
  operation: WorkspaceWriteOperation
  oldContent: string
  newContent: string
}

export class WorkspaceToolError extends Error {
  readonly code: WorkspaceToolErrorCode

  constructor(code: WorkspaceToolErrorCode, message: string) {
    super(message)
    this.name = 'WorkspaceToolError'
    this.code = code
  }
}

export function throwIfWorkspaceCancelled(signal: AbortSignal) {
  if (signal.aborted) {
    throw new WorkspaceToolError('WORKSPACE_CANCELLED', 'Workspace operation was cancelled')
  }
}

export function isSensitiveWorkspaceName(rawName: string) {
  const name = rawName.normalize('NFKC').toLowerCase()
  return (
    name === '.env' ||
    name.startsWith('.env.') ||
    name === '.git' ||
    name.endsWith('.pem') ||
    name.endsWith('.key') ||
    name === 'id_rsa' ||
    name === 'id_ed25519'
  )
}

export function isWorkspaceEntryBlocked(name: string, kind: FileSystemHandle['kind']) {
  const normalizedName = name.normalize('NFKC').toLowerCase()
  return (
    isSensitiveWorkspaceName(normalizedName) ||
    (kind === 'directory' && IGNORED_DIRECTORIES.has(normalizedName))
  )
}

export function normalizeWorkspacePath(rawPath: unknown, allowRoot = false) {
  if (typeof rawPath !== 'string') {
    throw new WorkspaceToolError('INVALID_TOOL_INPUT', 'Workspace path must be a string')
  }
  const normalized = rawPath.normalize('NFKC').replace(/\\/g, '/').trim()
  if (!normalized && allowRoot) {
    return []
  }
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.includes('\0')) {
    throw new WorkspaceToolError('INVALID_TOOL_INPUT', 'Workspace path must be relative')
  }
  const segments = normalized.split('/')
  if (
    segments.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        /[\u0000-\u001f\u007f]/.test(segment)
    )
  ) {
    throw new WorkspaceToolError('INVALID_TOOL_INPUT', 'Workspace path contains a blocked segment')
  }
  if (segments.some(isSensitiveWorkspaceName)) {
    throw new WorkspaceToolError('SENSITIVE_PATH', 'Workspace path is sensitive and cannot be accessed')
  }
  if (segments.some((segment) => IGNORED_DIRECTORIES.has(segment.toLowerCase()))) {
    throw new WorkspaceToolError('INVALID_TOOL_INPUT', 'Workspace path contains a blocked segment')
  }
  return segments
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function joinPath(segments: string[]) {
  return segments.join('/')
}

async function getDirectory(
  root: FileSystemDirectoryHandle,
  segments: string[],
  create = false,
  signal?: AbortSignal
) {
  let current = root
  for (const segment of segments) {
    if (signal) throwIfWorkspaceCancelled(signal)
    current = await current.getDirectoryHandle(segment, { create })
  }
  return current
}

function isNotFoundError(error: unknown) {
  return error instanceof DOMException && error.name === 'NotFoundError'
}

async function sha256(buffer: ArrayBuffer) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function readTextSnapshot(file: File, maxBytes: number, signal: AbortSignal) {
  throwIfWorkspaceCancelled(signal)
  if (file.size > maxBytes) {
    throw new WorkspaceToolError('FILE_TOO_LARGE', `File exceeds the ${maxBytes} byte limit`)
  }
  const buffer = await file.arrayBuffer()
  throwIfWorkspaceCancelled(signal)
  const bytes = new Uint8Array(buffer)
  if (bytes.includes(0)) {
    throw new WorkspaceToolError('BINARY_FILE', 'Binary files are not supported')
  }
  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new WorkspaceToolError('BINARY_FILE', 'File is not valid UTF-8 text')
  }
  const digest = await sha256(buffer)
  throwIfWorkspaceCancelled(signal)
  return {
    content,
    byteSize: buffer.byteLength,
    sha256: digest
  }
}

async function getExistingFileHandle(
  root: FileSystemDirectoryHandle,
  segments: string[],
  signal: AbortSignal
) {
  try {
    throwIfWorkspaceCancelled(signal)
    const parent = await getDirectory(root, segments.slice(0, -1), false, signal)
    throwIfWorkspaceCancelled(signal)
    return await parent.getFileHandle(segments.at(-1)!)
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new WorkspaceToolError('FILE_NOT_FOUND', `Workspace file does not exist: ${joinPath(segments)}`)
    }
    throw error
  }
}

export async function readWorkspaceFile(
  root: FileSystemDirectoryHandle,
  input: unknown,
  signal: AbortSignal
) {
  throwIfWorkspaceCancelled(signal)
  const params = isRecord(input) ? input : {}
  const segments = normalizeWorkspacePath(params.path)
  const handle = await getExistingFileHandle(root, segments, signal)
  throwIfWorkspaceCancelled(signal)
  const file = await handle.getFile()
  const snapshot = await readTextSnapshot(file, MAX_READ_BYTES, signal)
  return {
    path: joinPath(segments),
    content: snapshot.content,
    byteSize: snapshot.byteSize,
    sha256: snapshot.sha256
  }
}

export async function searchWorkspaceDirectory(
  root: FileSystemDirectoryHandle,
  input: unknown,
  signal: AbortSignal
) {
  throwIfWorkspaceCancelled(signal)
  const params = isRecord(input) ? input : {}
  if (typeof params.query !== 'string' || !params.query.trim()) {
    throw new WorkspaceToolError('INVALID_TOOL_INPUT', 'Search query must be a non-empty string')
  }
  const query = params.query
  const lowerQuery = query.toLocaleLowerCase()
  const baseSegments = normalizeWorkspacePath(params.path ?? '', true)
  const requestedMax = Number(params.maxResults ?? 50)
  const maxResults = Number.isInteger(requestedMax) ? Math.max(1, Math.min(requestedMax, 100)) : 50
  const baseDirectory = await getDirectory(root, baseSegments, false, signal)
  const pending = [{ directory: baseDirectory, segments: baseSegments }]
  const matches: Array<{ path: string; line: number; text: string }> = []
  let filesScanned = 0
  let bytesScanned = 0

  while (pending.length > 0 && matches.length < maxResults && filesScanned < MAX_SEARCH_FILES) {
    throwIfWorkspaceCancelled(signal)
    const current = pending.pop()!
    for await (const [name, handle] of current.directory.entries()) {
      throwIfWorkspaceCancelled(signal)
      if (isWorkspaceEntryBlocked(name, handle.kind)) continue
      if (handle.kind === 'directory') {
        pending.push({ directory: handle as FileSystemDirectoryHandle, segments: [...current.segments, name] })
        continue
      }

      throwIfWorkspaceCancelled(signal)
      const file = await (handle as FileSystemFileHandle).getFile()
      if (file.size > MAX_READ_BYTES || bytesScanned + file.size > MAX_SEARCH_BYTES) continue
      filesScanned += 1
      bytesScanned += file.size

      let content: string
      try {
        content = (await readTextSnapshot(file, MAX_READ_BYTES, signal)).content
      } catch {
        throwIfWorkspaceCancelled(signal)
        continue
      }
      for (const [index, line] of content.split(/\r?\n/).entries()) {
        throwIfWorkspaceCancelled(signal)
        if (matches.length < maxResults && line.toLocaleLowerCase().includes(lowerQuery)) {
          matches.push({
            path: joinPath([...current.segments, name]),
            line: index + 1,
            text: line.trim().slice(0, 500)
          })
        }
      }
      if (matches.length >= maxResults || filesScanned >= MAX_SEARCH_FILES) break
    }
  }

  return {
    query,
    matches,
    filesScanned,
    bytesScanned,
    truncated: matches.length >= maxResults || filesScanned >= MAX_SEARCH_FILES
  }
}

function parseWorkspaceWriteInput(input: unknown) {
  const params = isRecord(input) ? input : {}
  const segments = normalizeWorkspacePath(params.path)
  const path = joinPath(segments)
  if (typeof params.content !== 'string') {
    throw new WorkspaceToolError('INVALID_TOOL_INPUT', 'Workspace file content must be a string')
  }
  if (params.operation !== 'create' && params.operation !== 'replace') {
    throw new WorkspaceToolError('INVALID_TOOL_INPUT', 'Workspace write operation must be create or replace')
  }
  const contentBytes = new TextEncoder().encode(params.content)
  if (contentBytes.includes(0)) {
    throw new WorkspaceToolError('BINARY_FILE', 'Binary file content is not supported')
  }
  if (contentBytes.byteLength > MAX_WRITE_BYTES) {
    throw new WorkspaceToolError(
      'FILE_TOO_LARGE',
      `Content exceeds the ${MAX_WRITE_BYTES} byte write limit`
    )
  }

  return {
    content: params.content,
    contentBytes,
    expectedSha256: params.expectedSha256,
    operation: params.operation as WorkspaceWriteOperation,
    path,
    segments
  }
}

export async function prepareWorkspaceWrite(
  root: FileSystemDirectoryHandle,
  input: unknown,
  signal: AbortSignal
): Promise<PreparedWorkspaceWrite> {
  throwIfWorkspaceCancelled(signal)
  const parsed = parseWorkspaceWriteInput(input)

  if (parsed.operation === 'create') {
    try {
      await getExistingFileHandle(root, parsed.segments, signal)
      throw new WorkspaceToolError('FILE_ALREADY_EXISTS', `Workspace file already exists: ${parsed.path}`)
    } catch (error) {
      if (!(error instanceof WorkspaceToolError) || error.code !== 'FILE_NOT_FOUND') {
        throw error
      }
    }

    return {
      path: parsed.path,
      operation: parsed.operation,
      oldContent: '',
      newContent: parsed.content
    }
  }

  if (typeof parsed.expectedSha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(parsed.expectedSha256)) {
    throw new WorkspaceToolError(
      'INVALID_TOOL_INPUT',
      'expectedSha256 must be a 64-character SHA-256 value for replace operations'
    )
  }
  const handle = await getExistingFileHandle(root, parsed.segments, signal)
  throwIfWorkspaceCancelled(signal)
  const current = await readTextSnapshot(await handle.getFile(), MAX_WRITE_BYTES, signal)
  if (current.sha256 !== parsed.expectedSha256.toLowerCase()) {
    throw new WorkspaceToolError('FILE_CONFLICT', `Workspace file changed since it was read: ${parsed.path}`)
  }

  return {
    path: parsed.path,
    operation: parsed.operation,
    oldContent: current.content,
    newContent: parsed.content
  }
}

export async function writeWorkspaceFile(
  root: FileSystemDirectoryHandle,
  input: unknown,
  signal: AbortSignal
) {
  throwIfWorkspaceCancelled(signal)
  const parsed = parseWorkspaceWriteInput(input)
  const intendedSha256 = await sha256(parsed.contentBytes.buffer)
  throwIfWorkspaceCancelled(signal)

  let handle: FileSystemFileHandle
  if (parsed.operation === 'create') {
    const parent = await getDirectory(root, parsed.segments.slice(0, -1), true, signal)
    throwIfWorkspaceCancelled(signal)
    try {
      await parent.getFileHandle(parsed.segments.at(-1)!)
      throw new WorkspaceToolError('FILE_ALREADY_EXISTS', `Workspace file already exists: ${parsed.path}`)
    } catch (error) {
      if (!isNotFoundError(error)) throw error
    }
    throwIfWorkspaceCancelled(signal)
    handle = await parent.getFileHandle(parsed.segments.at(-1)!, { create: true })
  } else {
    if (typeof parsed.expectedSha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(parsed.expectedSha256)) {
      throw new WorkspaceToolError(
        'INVALID_TOOL_INPUT',
        'expectedSha256 must be a 64-character SHA-256 value for replace operations'
      )
    }
    handle = await getExistingFileHandle(root, parsed.segments, signal)
    throwIfWorkspaceCancelled(signal)
    const current = await readTextSnapshot(await handle.getFile(), MAX_WRITE_BYTES, signal)
    if (current.sha256 !== parsed.expectedSha256.toLowerCase()) {
      throw new WorkspaceToolError('FILE_CONFLICT', `Workspace file changed since it was read: ${parsed.path}`)
    }
  }

  // This is the last cancellable boundary before the browser starts the write.
  throwIfWorkspaceCancelled(signal)
  const writable = await handle.createWritable({ keepExistingData: false })
  try {
    throwIfWorkspaceCancelled(signal)
    await writable.write(parsed.content)
    throwIfWorkspaceCancelled(signal)
    await writable.close()
  } catch (error) {
    try {
      await writable.abort()
    } catch {
      // Preserve the original cancellation or write error.
    }
    throw error
  }

  throwIfWorkspaceCancelled(signal)
  const verified = await readTextSnapshot(await handle.getFile(), MAX_WRITE_BYTES, signal)
  if (verified.content !== parsed.content || verified.sha256 !== intendedSha256) {
    throw new WorkspaceToolError(
      'WRITE_VERIFICATION_FAILED',
      `Workspace file write could not be verified: ${parsed.path}`
    )
  }

  return {
    path: parsed.path,
    created: parsed.operation === 'create',
    byteSize: verified.byteSize,
    sha256: verified.sha256
  }
}
