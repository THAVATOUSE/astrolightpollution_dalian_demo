import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const tpkxPath = path.resolve('E:/aaaaaweb/class/Atlas/world_atlas_2015_light_pollution.tpkx')
const outputDir = path.resolve(repoRoot, 'public/tiles/world_atlas')
const outputParent = path.resolve(repoRoot, 'public/tiles')

const BUNDLE_PACKET_SIZE = 128
const BUNDLE_HEADER_BYTES = 64
const BUNDLE_INDEX_BYTES = 8
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

main()

function main() {
  if (!fs.existsSync(tpkxPath)) {
    throw new Error(`TPKX not found: ${tpkxPath}`)
  }

  ensureSafeOutputPath()
  fs.mkdirSync(outputParent, { recursive: true })
  fs.rmSync(outputDir, { recursive: true, force: true })
  fs.mkdirSync(outputDir, { recursive: true })

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-atlas-tpkx-'))
  try {
    extractPackage(tempDir)
    const rootJson = readJson(path.join(tempDir, 'root.json'))
    const itemInfo = readJson(path.join(tempDir, 'iteminfo.json'))
    const tileRoot = path.join(tempDir, 'tile')
    const bundles = findBundleFiles(tileRoot)

    const counts = new Map()
    let total = 0
    let skipped = 0

    for (const bundlePath of bundles) {
      const result = extractBundle(bundlePath, outputDir)
      total += result.total
      skipped += result.skipped
      counts.set(result.level, (counts.get(result.level) || 0) + result.total)
    }

    writeMetadata(tempDir, outputDir, rootJson, itemInfo, counts, total, skipped)

    console.log(`Extracted ${total} PNG tiles to ${outputDir}`)
    console.log(`Skipped ${skipped} empty or invalid entries`)
    console.log(
      Array.from(counts.entries())
        .sort(([a], [b]) => a - b)
        .map(([level, count]) => `z${level}: ${count}`)
        .join(', '),
    )
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

function ensureSafeOutputPath() {
  const relative = path.relative(outputParent, outputDir)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Refusing to remove output outside ${outputParent}: ${outputDir}`)
  }
}

function extractPackage(tempDir) {
  const result = spawnSync('tar', ['-xf', tpkxPath, '-C', tempDir], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  if (result.status !== 0) {
    throw new Error(`Failed to extract TPKX:\n${result.stderr || result.stdout}`)
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function findBundleFiles(rootDir) {
  const files = []
  const stack = [rootDir]

  while (stack.length) {
    const current = stack.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.bundle')) {
        files.push(fullPath)
      }
    }
  }

  return files.sort()
}

function extractBundle(bundlePath, targetRoot) {
  const match = bundlePath.match(/[\\/]L([0-9A-Fa-f]+)[\\/]R([0-9A-Fa-f]+)C([0-9A-Fa-f]+)\.bundle$/)
  if (!match) {
    throw new Error(`Unexpected bundle path: ${bundlePath}`)
  }

  const [, levelHex, rowHex, colHex] = match
  const level = parseInt(levelHex, 16)
  const rowBase = parseInt(rowHex, 16)
  const colBase = parseInt(colHex, 16)
  const buffer = fs.readFileSync(bundlePath)
  let total = 0
  let skipped = 0

  for (let localRow = 0; localRow < BUNDLE_PACKET_SIZE; localRow += 1) {
    for (let localCol = 0; localCol < BUNDLE_PACKET_SIZE; localCol += 1) {
      const index = localRow * BUNDLE_PACKET_SIZE + localCol
      const indexOffset = BUNDLE_HEADER_BYTES + index * BUNDLE_INDEX_BYTES
      const tileOffset = readUInt40LE(buffer, indexOffset)
      const tileSize = readUInt24LE(buffer, indexOffset + 5)

      if (!tileOffset || !tileSize || tileOffset + tileSize > buffer.length) {
        skipped += 1
        continue
      }

      const tile = buffer.subarray(tileOffset, tileOffset + tileSize)
      if (!tile.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        skipped += 1
        continue
      }

      const row = rowBase + localRow
      const col = colBase + localCol
      const colDir = path.join(targetRoot, String(level), String(col))
      fs.mkdirSync(colDir, { recursive: true })
      fs.writeFileSync(path.join(colDir, `${row}.png`), tile)
      total += 1
    }
  }

  return { level, total, skipped }
}

function readUInt40LE(buffer, offset) {
  return buffer.readUInt32LE(offset) + buffer[offset + 4] * 2 ** 32
}

function readUInt24LE(buffer, offset) {
  return buffer[offset] + (buffer[offset + 1] << 8) + (buffer[offset + 2] << 16)
}

function writeMetadata(tempDir, targetRoot, rootJson, itemInfo, counts, total, skipped) {
  const metadataDir = path.join(targetRoot, 'metadata')
  fs.mkdirSync(metadataDir, { recursive: true })

  for (const fileName of ['root.json', 'iteminfo.json', 'thumbnail.png']) {
    const source = path.join(tempDir, fileName)
    if (fs.existsSync(source)) {
      fs.copyFileSync(source, path.join(metadataDir, fileName))
    }
  }

  const manifest = {
    source: tpkxPath,
    title: itemInfo.title,
    extent: itemInfo.extent,
    spatialReference: rootJson.spatialReference,
    minLOD: rootJson.minLOD,
    maxLOD: rootJson.maxLOD,
    tileUrl: '/tiles/world_atlas/{z}/{x}/{y}.png',
    generatedAt: new Date().toISOString(),
    totalTiles: total,
    skippedEntries: skipped,
    tilesByLevel: Object.fromEntries(Array.from(counts.entries()).sort(([a], [b]) => a - b)),
  }

  fs.writeFileSync(path.join(metadataDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
}
