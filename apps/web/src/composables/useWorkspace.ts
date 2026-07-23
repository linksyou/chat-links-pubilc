import Dexie, { type Table } from 'dexie'
import { computed, ref } from 'vue'
import type { ClientToolCallPayload } from '../api/chat'
import {
  isWorkspaceEntryBlocked,
  normalizeWorkspacePath as normalizePath,
  prepareWorkspaceWrite,
  readWorkspaceFile,
  searchWorkspaceDirectory,
  throwIfWorkspaceCancelled,
  WorkspaceToolError,
  writeWorkspaceFile
} from './workspace-files'
import {
  type AppliedWorkspaceChange,
  createWorkspaceChange,
  runWorkspaceChange,
  type WorkspaceApprovalMode,
  WorkspaceChangeApprovalGate
} from './workspace-change'

export { WorkspaceToolError } from './workspace-files'

const ACTIVE_WORKSPACE_ID = 'active'
const MAX_LIST_ENTRIES = 500
type WorkspaceStatus = 'unsupported' | 'disconnected' | 'permission-required' | 'ready' | 'error'

interface WorkspaceHandleRecord {
  id: string
  name: string
  handle: FileSystemDirectoryHandle
}

interface WorkspaceEntry {
  path: string
  type: 'file' | 'directory'
  byteSize?: number
}

class WorkspaceDatabase extends Dexie {
  handles!: Table<WorkspaceHandleRecord, string>

  constructor() {
    super('chatlinks-workspace-db')
    this.version(1).stores({ handles: 'id' })
  }
}

const workspaceDb = new WorkspaceDatabase()
const directoryHandle = ref<FileSystemDirectoryHandle | null>(null)
const workspaceName = ref('')
const workspaceStatus = ref<WorkspaceStatus>('disconnected')
const workspaceError = ref('')
const approvalMode = ref<WorkspaceApprovalMode>('ask')
const appliedChanges = ref<AppliedWorkspaceChange[]>([])
let initialized = false
const changeApproval = new WorkspaceChangeApprovalGate()
let changeId = 0

function isSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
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

async function ensureWorkspaceReady(signal: AbortSignal) {
  throwIfWorkspaceCancelled(signal)
  const handle = directoryHandle.value
  if (!handle) {
    throw new WorkspaceToolError('WORKSPACE_NOT_READY', 'Select a project folder before using workspace tools')
  }
  throwIfWorkspaceCancelled(signal)
  const permission = await handle.queryPermission({ mode: 'readwrite' })
  throwIfWorkspaceCancelled(signal)
  if (permission !== 'granted') {
    workspaceStatus.value = 'permission-required'
    throw new WorkspaceToolError('WORKSPACE_PERMISSION_REQUIRED', 'Project folder permission is required')
  }
  workspaceStatus.value = 'ready'
  return handle
}

async function listWorkspace(input: unknown, signal: AbortSignal) {
  const root = await ensureWorkspaceReady(signal)
  const params = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const baseSegments = normalizePath(params.path ?? '', true)
  const requestedDepth = Number(params.depth ?? 2)
  const depth = Number.isInteger(requestedDepth) ? Math.max(1, Math.min(requestedDepth, 4)) : 2
  const baseDirectory = await getDirectory(root, baseSegments, false, signal)
  const entries: WorkspaceEntry[] = []
  const pending = [{ directory: baseDirectory, segments: baseSegments, depth: 0 }]

  while (pending.length > 0 && entries.length < MAX_LIST_ENTRIES) {
    throwIfWorkspaceCancelled(signal)
    const current = pending.shift()!
    const children: Array<[string, FileSystemHandle]> = []
    for await (const child of current.directory.entries()) {
      throwIfWorkspaceCancelled(signal)
      children.push(child)
    }
    children.sort(([left], [right]) => left.localeCompare(right))
    for (const [name, handle] of children) {
      throwIfWorkspaceCancelled(signal)
      if (isWorkspaceEntryBlocked(name, handle.kind)) {
        continue
      }
      const segments = [...current.segments, name]
      if (handle.kind === 'directory') {
        entries.push({ path: joinPath(segments), type: 'directory' })
        if (current.depth + 1 < depth) {
          pending.push({ directory: handle as FileSystemDirectoryHandle, segments, depth: current.depth + 1 })
        }
      } else {
        throwIfWorkspaceCancelled(signal)
        const file = await (handle as FileSystemFileHandle).getFile()
        throwIfWorkspaceCancelled(signal)
        entries.push({ path: joinPath(segments), type: 'file', byteSize: file.size })
      }
      if (entries.length >= MAX_LIST_ENTRIES) {
        break
      }
    }
  }

  return {
    root: workspaceName.value,
    path: joinPath(baseSegments) || '.',
    entries,
    truncated: entries.length >= MAX_LIST_ENTRIES
  }
}

async function searchWorkspace(input: unknown, signal: AbortSignal) {
  return searchWorkspaceDirectory(await ensureWorkspaceReady(signal), input, signal)
}

export function useWorkspace() {
  const supported = computed(isSupported)
  const connected = computed(() => workspaceStatus.value === 'ready' && directoryHandle.value !== null)

  const initialize = async () => {
    if (initialized) {
      return
    }
    initialized = true
    if (!isSupported()) {
      workspaceStatus.value = 'unsupported'
      return
    }
    const stored = await workspaceDb.handles.get(ACTIVE_WORKSPACE_ID)
    if (!stored) {
      workspaceStatus.value = 'disconnected'
      return
    }
    directoryHandle.value = stored.handle
    workspaceName.value = stored.name
    const permission = await stored.handle.queryPermission({ mode: 'readwrite' })
    workspaceStatus.value = permission === 'granted' ? 'ready' : 'permission-required'
  }

  const select = async () => {
    workspaceError.value = ''
    if (!window.showDirectoryPicker) {
      workspaceStatus.value = 'unsupported'
      return
    }
    try {
      const handle = await window.showDirectoryPicker({ id: 'chatlinks-project', mode: 'readwrite' })
      const permission = await handle.requestPermission({ mode: 'readwrite' })
      if (permission !== 'granted') {
        workspaceStatus.value = 'permission-required'
        return
      }
      directoryHandle.value = handle
      workspaceName.value = handle.name
      workspaceStatus.value = 'ready'
      approvalMode.value = 'ask'
      appliedChanges.value = []
      await workspaceDb.handles.put({ id: ACTIVE_WORKSPACE_ID, name: handle.name, handle })
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') {
        return
      }
      workspaceStatus.value = 'error'
      workspaceError.value = error instanceof Error ? error.message : 'Unable to open project folder'
    }
  }

  const requestPermission = async () => {
    if (!directoryHandle.value) {
      return select()
    }
    workspaceError.value = ''
    const permission = await directoryHandle.value.requestPermission({ mode: 'readwrite' })
    workspaceStatus.value = permission === 'granted' ? 'ready' : 'permission-required'
  }

  const disconnect = async () => {
    directoryHandle.value = null
    workspaceName.value = ''
    workspaceStatus.value = isSupported() ? 'disconnected' : 'unsupported'
    workspaceError.value = ''
    approvalMode.value = 'ask'
    appliedChanges.value = []
    await workspaceDb.handles.delete(ACTIVE_WORKSPACE_ID)
  }

  const setApprovalMode = (mode: WorkspaceApprovalMode) => {
    approvalMode.value = mode
    if (mode === 'full-access') changeApproval.approve()
  }

  const clearAppliedChanges = (sessionId: string) => {
    appliedChanges.value = appliedChanges.value.filter((change) => change.sessionId !== sessionId)
  }

  const execute = async (call: ClientToolCallPayload, signal: AbortSignal, sessionId: string) => {
    workspaceError.value = ''
    try {
      throwIfWorkspaceCancelled(signal)
      if (call.toolName === 'workspace_list') return await listWorkspace(call.input, signal)
      if (call.toolName === 'workspace_read') {
        return await readWorkspaceFile(await ensureWorkspaceReady(signal), call.input, signal)
      }
      if (call.toolName === 'workspace_search') return await searchWorkspace(call.input, signal)
      if (call.toolName === 'workspace_write') {
        const root = await ensureWorkspaceReady(signal)
        const applied = await runWorkspaceChange(
          approvalMode.value,
          changeApproval,
          signal,
          async () => createWorkspaceChange(await prepareWorkspaceWrite(root, call.input, signal)),
          async (change) => ({
            ...await writeWorkspaceFile(root, call.input, signal),
            additions: change.additions,
            deletions: change.deletions
          })
        )
        const record: AppliedWorkspaceChange = {
          ...applied.change,
          id: `workspace-change-${Date.now()}-${changeId += 1}`,
          sessionId,
          appliedAt: Date.now()
        }
        const sessionChanges = [
          record,
          ...appliedChanges.value.filter((change) => change.sessionId === sessionId)
        ].slice(0, 100)
        const otherSessionChanges = appliedChanges.value.filter(
          (change) => change.sessionId !== sessionId
        )
        appliedChanges.value = [...sessionChanges, ...otherSessionChanges].slice(0, 500)
        return applied.result
      }
      throw new WorkspaceToolError('INVALID_TOOL_INPUT', `Unsupported browser tool: ${call.toolName}`)
    } catch (error) {
      const toolError = error instanceof WorkspaceToolError
        ? error
        : new WorkspaceToolError(
            'WORKSPACE_TOOL_FAILED',
            error instanceof Error ? error.message : 'Workspace tool failed'
          )
      if (toolError.code !== 'WORKSPACE_CANCELLED') {
        workspaceError.value = toolError.message
      }
      throw toolError
    }
  }

  return {
    approveChange: () => changeApproval.approve(),
    appliedChanges,
    approvalMode,
    clearAppliedChanges,
    connected,
    disconnect,
    execute,
    initialize,
    pendingChange: changeApproval.pendingChange,
    rejectChange: () => changeApproval.reject(),
    requestPermission,
    select,
    setApprovalMode,
    supported,
    workspaceError,
    workspaceName,
    workspaceStatus
  }
}
