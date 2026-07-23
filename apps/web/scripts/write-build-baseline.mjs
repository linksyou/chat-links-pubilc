import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const projectRoot = process.cwd()
const workspaceRoot = resolve(projectRoot, '../..')
const assetsDir = resolve(projectRoot, 'dist/assets')
const outputDir = resolve(workspaceRoot, 'artifacts')
const outputFile = join(outputDir, 'perf-baseline.json')

function toKiB(bytes) {
  return Number((bytes / 1024).toFixed(2))
}

function getJavaScriptChunks() {
  return readdirSync(assetsDir)
    .filter((fileName) => fileName.endsWith('.js'))
    .map((fileName) => {
      const absolutePath = join(assetsDir, fileName)
      const content = readFileSync(absolutePath)
      const rawBytes = content.length

      return {
        file: fileName,
        rawBytes,
        rawKiB: toKiB(rawBytes),
        gzipBytes: gzipSync(content).length,
        absolutePath
      }
    })
    .sort((left, right) => right.rawBytes - left.rawBytes)
}

function findMainChunk(chunks) {
  return chunks.find((chunk) => /^index-[^.]+\.js$/.test(chunk.file)) ?? chunks[0] ?? null
}

const chunks = getJavaScriptChunks()
const mainChunk = findMainChunk(chunks)

if (!mainChunk) {
  throw new Error('No JavaScript chunks found in dist/assets.')
}

mkdirSync(outputDir, { recursive: true })

const baseline = {
  generatedAt: new Date().toISOString(),
  mainChunk: {
    file: mainChunk.file,
    rawBytes: mainChunk.rawBytes,
    rawKiB: mainChunk.rawKiB,
    gzipBytes: mainChunk.gzipBytes,
    gzipKiB: toKiB(mainChunk.gzipBytes)
  },
  largestChunk: {
    file: chunks[0].file,
    rawBytes: chunks[0].rawBytes,
    rawKiB: chunks[0].rawKiB,
    gzipBytes: chunks[0].gzipBytes,
    gzipKiB: toKiB(chunks[0].gzipBytes)
  }
}

writeFileSync(outputFile, `${JSON.stringify(baseline, null, 2)}\n`)

console.log(
  `Main chunk baseline recorded: ${mainChunk.file} (${mainChunk.rawKiB} KiB raw / ${toKiB(mainChunk.gzipBytes)} KiB gzip)`
)
