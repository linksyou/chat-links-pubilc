import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'vitest'
import {
  normalizeWorkspacePath,
  prepareWorkspaceWrite,
  readWorkspaceFile,
  searchWorkspaceDirectory,
  WorkspaceToolError,
  writeWorkspaceFile
} from '../src/composables/workspace-files.ts'
import {
  createWorkspaceChange,
  getSessionWorkspaceChanges,
  runWorkspaceChange,
  WorkspaceChangeApprovalGate
} from '../src/composables/workspace-change.ts'
import { createWorkspaceDiffDisplayRows } from '../src/components/chat/workspace-diff-display.ts'

class MemoryFileHandle {
  readonly kind = 'file'
  content: string
  readonly name: string
  onGetFile?: () => void
  transformOnClose?: (content: string) => string

  constructor(name: string, content: string) {
    this.name = name
    this.content = content
  }

  async getFile() {
    this.onGetFile?.()
    return new File([this.content], this.name, { type: 'text/plain' })
  }

  async createWritable() {
    let nextContent = ''
    return {
      write: async (content: string) => {
        nextContent = content
      },
      close: async () => {
        this.content = this.transformOnClose?.(nextContent) ?? nextContent
      },
      abort: async () => {
        nextContent = ''
      }
    }
  }
}

class MemoryDirectoryHandle {
  readonly kind = 'directory'
  readonly name: string
  readonly directories = new Map<string, MemoryDirectoryHandle>()
  readonly files = new Map<string, MemoryFileHandle>()

  constructor(name = 'workspace') {
    this.name = name
  }

  async *entries() {
    yield* this.directories.entries()
    yield* this.files.entries()
  }

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
    const existing = this.directories.get(name)
    if (existing) return existing
    if (!options.create) throw new DOMException('Directory not found', 'NotFoundError')
    const created = new MemoryDirectoryHandle(name)
    this.directories.set(name, created)
    return created
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}) {
    const existing = this.files.get(name)
    if (existing) return existing
    if (!options.create) throw new DOMException('File not found', 'NotFoundError')
    const created = new MemoryFileHandle(name, '')
    this.files.set(name, created)
    return created
  }
}

function asDirectoryHandle(directory: MemoryDirectoryHandle) {
  return directory as unknown as FileSystemDirectoryHandle
}

function sha256(content: string) {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

function activeSignal() {
  return new AbortController().signal
}

test('workspace_read returns UTF-8 content, byte size, and SHA-256', async () => {
  const root = new MemoryDirectoryHandle()
  root.files.set('hello.txt', new MemoryFileHandle('hello.txt', 'hello'))

  const result = await readWorkspaceFile(asDirectoryHandle(root), { path: 'hello.txt' }, activeSignal())

  assert.deepEqual(result, {
    path: 'hello.txt',
    content: 'hello',
    byteSize: 5,
    sha256: sha256('hello')
  })
})

test('workspace paths normalize relative separators and reject traversal', () => {
  assert.deepEqual(normalizeWorkspacePath('src\\features\\agent.ts'), [
    'src',
    'features',
    'agent.ts'
  ])
  assert.deepEqual(normalizeWorkspacePath(' src/agent.ts '), ['src', 'agent.ts'])

  for (const path of ['../outside.txt', 'src/../outside.txt', './src/app.ts', '/absolute.txt', 'C:\\secret.txt']) {
    assert.throws(
      () => normalizeWorkspacePath(path),
      (error: unknown) => error instanceof WorkspaceToolError && error.code === 'INVALID_TOOL_INPUT'
    )
  }
})

test('workspace_write refuses to create a file that already exists', async () => {
  const root = new MemoryDirectoryHandle()
  root.files.set('existing.txt', new MemoryFileHandle('existing.txt', 'keep me'))

  await assert.rejects(
    writeWorkspaceFile(asDirectoryHandle(root), {
      path: 'existing.txt',
      content: 'overwrite',
      operation: 'create'
    }, activeSignal()),
    (error: unknown) => error instanceof WorkspaceToolError && error.code === 'FILE_ALREADY_EXISTS'
  )
  assert.equal(root.files.get('existing.txt')?.content, 'keep me')
})

test('workspace_write refuses a replace when the expected SHA-256 is stale', async () => {
  const root = new MemoryDirectoryHandle()
  root.files.set('existing.txt', new MemoryFileHandle('existing.txt', 'current content'))

  await assert.rejects(
    writeWorkspaceFile(asDirectoryHandle(root), {
      path: 'existing.txt',
      content: 'replacement',
      operation: 'replace',
      expectedSha256: sha256('stale content')
    }, activeSignal()),
    (error: unknown) => error instanceof WorkspaceToolError && error.code === 'FILE_CONFLICT'
  )
  assert.equal(root.files.get('existing.txt')?.content, 'current content')
})

test('workspace_write preparation reads old content without changing the file', async () => {
  const root = new MemoryDirectoryHandle()
  root.files.set('existing.txt', new MemoryFileHandle('existing.txt', 'old content\n'))

  const prepared = await prepareWorkspaceWrite(asDirectoryHandle(root), {
    path: 'existing.txt',
    content: 'new content\n',
    operation: 'replace',
    expectedSha256: sha256('old content\n')
  }, activeSignal())

  assert.deepEqual(prepared, {
    path: 'existing.txt',
    operation: 'replace',
    oldContent: 'old content\n',
    newContent: 'new content\n'
  })
  assert.equal(root.files.get('existing.txt')?.content, 'old content\n')
})

test('workspace_write verifies a completed create and returns its SHA-256', async () => {
  const root = new MemoryDirectoryHandle()

  const result = await writeWorkspaceFile(asDirectoryHandle(root), {
    path: 'nested/created.txt',
    content: 'created content',
    operation: 'create'
  }, activeSignal())

  assert.deepEqual(result, {
    path: 'nested/created.txt',
    created: true,
    byteSize: 15,
    sha256: sha256('created content')
  })
})

test('workspace_write fails when rereading does not match the intended content', async () => {
  const root = new MemoryDirectoryHandle()
  const file = new MemoryFileHandle('existing.txt', 'before')
  file.transformOnClose = (content) => `${content} changed`
  root.files.set(file.name, file)

  await assert.rejects(
    writeWorkspaceFile(asDirectoryHandle(root), {
      path: file.name,
      content: 'after',
      operation: 'replace',
      expectedSha256: sha256('before')
    }, activeSignal()),
    (error: unknown) =>
      error instanceof WorkspaceToolError && error.code === 'WRITE_VERIFICATION_FAILED'
  )
})

test('workspace paths block sensitive names without regard to case', () => {
  const blockedPaths = [
    '.env',
    '.ENV.local',
    '.GiT/config',
    'certificates/CLIENT.PEM',
    'secrets/service.Key',
    'keys/ID_RSA',
    'keys/id_ED25519'
  ]

  for (const path of blockedPaths) {
    assert.throws(
      () => normalizeWorkspacePath(path),
      (error: unknown) => error instanceof WorkspaceToolError && error.code === 'SENSITIVE_PATH'
    )
  }
})

test('line diff reports additions, deletions, and stable old/new line numbers', () => {
  const change = createWorkspaceChange({
    path: 'src/example.ts',
    operation: 'replace',
    oldContent: 'alpha\nbeta\ngamma\n',
    newContent: 'alpha\nupdated\ngamma\nextra\n'
  })

  assert.equal(change.additions, 2)
  assert.equal(change.deletions, 1)
  assert.deepEqual(
    change.lines.map((line) => [line.type, line.oldLine, line.newLine, line.content]),
    [
      ['context', 1, 1, 'alpha'],
      ['remove', 2, null, 'beta'],
      ['add', null, 2, 'updated'],
      ['context', 3, 3, 'gamma'],
      ['add', null, 4, 'extra']
    ]
  )
})

test('diff display collapses unchanged ranges around hunks', () => {
  const contextLine = (line: number) => ({
    type: 'context' as const,
    oldLine: line,
    newLine: line,
    content: `line ${line}`
  })
  const lines = [
    contextLine(1),
    contextLine(2),
    { type: 'remove' as const, oldLine: 3, newLine: null, content: 'before' },
    { type: 'add' as const, oldLine: null, newLine: 3, content: 'after' },
    ...Array.from({ length: 12 }, (_, index) => contextLine(index + 4)),
    { type: 'remove' as const, oldLine: 16, newLine: null, content: 'removed' }
  ]

  const rows = createWorkspaceDiffDisplayRows(lines)

  assert.deepEqual(
    rows.map((row) => row.type === 'collapsed' ? ['collapsed', row.count] : [row.type, row.oldLine, row.newLine]),
    [
      ['collapsed', 1],
      ['context', 2, 2],
      ['remove', 3, null],
      ['add', null, 3],
      ['context', 4, 4],
      ['collapsed', 10],
      ['context', 15, 15],
      ['remove', 16, null]
    ]
  )
})

test('workspace changes are isolated by chat session', () => {
  const base = {
    operation: 'replace' as const,
    additions: 1,
    deletions: 0,
    lines: [],
    appliedAt: 1
  }
  const changes = [
    { ...base, id: 'a-1', sessionId: 'session-a', path: 'src/a.ts' },
    { ...base, id: 'b-1', sessionId: 'session-b', path: 'src/b.ts' },
    { ...base, id: 'a-2', sessionId: 'session-a', path: 'src/a-2.ts' }
  ]

  assert.deepEqual(
    getSessionWorkspaceChanges(changes, 'session-a').map((change) => change.id),
    ['a-1', 'a-2']
  )
  assert.deepEqual(getSessionWorkspaceChanges(changes, 'session-b').map((change) => change.id), ['b-1'])
  assert.deepEqual(getSessionWorkspaceChanges(changes, null), [])
})

test('workspace approval waits before applying and rejects duplicate pending writes', async () => {
  const gate = new WorkspaceChangeApprovalGate()
  const signal = activeSignal()
  let applyCount = 0
  const pending = gate.run(
    signal,
    async () => createWorkspaceChange({
      path: 'created.txt',
      operation: 'create',
      oldContent: '',
      newContent: 'created\n'
    }),
    async (change) => {
      applyCount += 1
      return { additions: change.additions, deletions: change.deletions }
    }
  )
  await Promise.resolve()

  assert.equal(applyCount, 0)
  assert.equal(gate.pendingChange.value?.path, 'created.txt')
  await assert.rejects(
    gate.run(
      signal,
      async () => createWorkspaceChange({
        path: 'second.txt',
        operation: 'create',
        oldContent: '',
        newContent: 'second\n'
      }),
      async () => 'second'
    ),
    (error: unknown) => error instanceof WorkspaceToolError && error.code === 'CHANGE_APPROVAL_PENDING'
  )

  gate.approve()
  assert.deepEqual(await pending, { additions: 1, deletions: 0 })
  assert.equal(applyCount, 1)
  assert.equal(gate.pendingChange.value, null)
})

test('full access applies the prepared change without opening the approval gate', async () => {
  const gate = new WorkspaceChangeApprovalGate()
  const events: string[] = []

  const applied = await runWorkspaceChange(
    'full-access',
    gate,
    activeSignal(),
    async () => {
      events.push('prepare')
      return createWorkspaceChange({
        path: 'src/direct.ts',
        operation: 'create',
        oldContent: '',
        newContent: 'export const ready = true\n'
      })
    },
    async (change) => {
      events.push('apply')
      return { path: change.path, written: true }
    }
  )

  assert.deepEqual(events, ['prepare', 'apply'])
  assert.equal(gate.pendingChange.value, null)
  assert.equal(applied.change.path, 'src/direct.ts')
  assert.deepEqual(applied.result, { path: 'src/direct.ts', written: true })
})

test('workspace approval rejection preserves USER_REJECTED and never applies', async () => {
  const gate = new WorkspaceChangeApprovalGate()
  let applied = false
  const pending = gate.run(
    activeSignal(),
    async () => createWorkspaceChange({
      path: 'rejected.txt',
      operation: 'create',
      oldContent: '',
      newContent: 'nope\n'
    }),
    async () => {
      applied = true
    }
  )
  await Promise.resolve()

  gate.reject()
  await assert.rejects(
    pending,
    (error: unknown) =>
      error instanceof WorkspaceToolError &&
      error.code === 'USER_REJECTED' &&
      error.message === 'User rejected workspace change: rejected.txt'
  )
  assert.equal(applied, false)
  assert.equal(gate.pendingChange.value, null)
})

test('workspace search stops with WORKSPACE_CANCELLED during traversal', async () => {
  const root = new MemoryDirectoryHandle()
  const controller = new AbortController()
  const file = new MemoryFileHandle('first.txt', 'needle')
  file.onGetFile = () => controller.abort()
  root.files.set(file.name, file)
  root.files.set('second.txt', new MemoryFileHandle('second.txt', 'needle'))

  await assert.rejects(
    searchWorkspaceDirectory(asDirectoryHandle(root), { query: 'needle' }, controller.signal),
    (error: unknown) =>
      error instanceof WorkspaceToolError && error.code === 'WORKSPACE_CANCELLED'
  )
})

test('workspace approval cancellation closes the pending change and never applies', async () => {
  const gate = new WorkspaceChangeApprovalGate()
  const controller = new AbortController()
  let applied = false
  const pending = gate.run(
    controller.signal,
    async () => createWorkspaceChange({
      path: 'cancelled.txt',
      operation: 'create',
      oldContent: '',
      newContent: 'cancelled\n'
    }),
    async () => {
      applied = true
    }
  )
  await Promise.resolve()

  controller.abort()

  await assert.rejects(
    pending,
    (error: unknown) =>
      error instanceof WorkspaceToolError && error.code === 'WORKSPACE_CANCELLED'
  )
  assert.equal(applied, false)
  assert.equal(gate.pendingChange.value, null)
})

test('workspace write detects a file conflict introduced during approval', async () => {
  const gate = new WorkspaceChangeApprovalGate()
  const root = new MemoryDirectoryHandle()
  const file = new MemoryFileHandle('existing.txt', 'original\n')
  root.files.set(file.name, file)
  const signal = activeSignal()
  const input = {
    path: file.name,
    content: 'approved replacement\n',
    operation: 'replace' as const,
    expectedSha256: sha256(file.content)
  }
  const pending = gate.run(
    signal,
    async () => createWorkspaceChange(
      await prepareWorkspaceWrite(asDirectoryHandle(root), input, signal)
    ),
    async () => writeWorkspaceFile(asDirectoryHandle(root), input, signal)
  )
  await Promise.resolve()

  file.content = 'external change\n'
  gate.approve()

  await assert.rejects(
    pending,
    (error: unknown) => error instanceof WorkspaceToolError && error.code === 'FILE_CONFLICT'
  )
  assert.equal(file.content, 'external change\n')
  assert.equal(gate.pendingChange.value, null)
})
