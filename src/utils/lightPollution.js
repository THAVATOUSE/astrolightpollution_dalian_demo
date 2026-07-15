import { fromUrl } from 'geotiff'
import { GLOBAL_LIGHT_TILE_INFO, RASTER_INFO } from './constants'

let rasterPromise

export const lightStops = [
  { min: 0.001, value: 0.03, range: '0.001 - 0.03', color: '#343434', label: '深空背景' },
  { min: 0.031, value: 0.08, range: '0.031 - 0.08', color: '#004da8', label: '低光害' },
  { min: 0.081, value: 0.18, range: '0.081 - 0.18', color: '#00a9e6', label: '郊野暗夜' },
  { min: 0.181, value: 0.38, range: '0.181 - 0.38', color: '#4ce600', label: '近郊过渡' },
  { min: 0.381, value: 0.8, range: '0.381 - 0.8', color: '#ffff00', label: '城镇光晕' },
  { min: 0.801, value: 1.6, range: '0.801 - 1.6', color: '#ffaa00', label: '城区边缘' },
  { min: 1.601, value: 3.2, range: '1.601 - 3.2', color: '#e60000', label: '明亮城区' },
  { min: 3.201, value: 8, range: '3.201 - 8', color: '#ffffff', label: '强光污染' },
]

const globalTileCanvas = document.createElement('canvas')
globalTileCanvas.width = 256
globalTileCanvas.height = 256
const globalTileContext = globalTileCanvas.getContext('2d', { willReadFrequently: true })
const globalTileCache = new Map()

const bortleRules = [
  { max: 0.035, bortle: 2, sqm: 21.7, grade: '优良暗夜', advice: '银河结构清晰，适合深空天体观测。' },
  { max: 0.08, bortle: 3, sqm: 21.3, grade: '较好暗夜', advice: '适合肉眼和双筒观测，摄影条件较好。' },
  { max: 0.18, bortle: 4, sqm: 20.8, grade: '郊区天空', advice: '可观测亮星云、星团和较亮星系。' },
  { max: 0.38, bortle: 5, sqm: 20.1, grade: '近郊天空', advice: '适合月面、行星和明亮深空目标。' },
  { max: 0.8, bortle: 6, sqm: 19.3, grade: '明亮近郊', advice: '深空观测受限，建议选择更暗地点。' },
  { max: 1.6, bortle: 7, sqm: 18.6, grade: '城区天空', advice: '适合行星、月亮和亮星观测。' },
  { max: 3.2, bortle: 8, sqm: 18.0, grade: '强光污染', advice: '夜空背景明亮，建议前往郊外观测。' },
  { max: Infinity, bortle: 9, sqm: 17.3, grade: '极强光污染', advice: '只适合月亮、行星等高亮目标。' },
]

export function loadLightRaster() {
  if (!rasterPromise) {
    rasterPromise = fromUrl(RASTER_INFO.url).then(async tiff => {
      const image = await tiff.getImage()
      return {
        image,
        rasters: await image.readRasters({ interleave: true }),
      }
    })
  }

  return rasterPromise
}

export function colorExpression() {
  const expression = ['case']
  lightStops.forEach(stop => {
    expression.push(['<=', ['band', 1], stop.value], stop.color)
  })
  expression.push('#ffffff')
  return expression
}

export function classifyLightValue(value, invalidOverrides = {}) {
  if (!Number.isFinite(value) || value <= 0 || isNoData(value)) {
    return {
      valid: false,
      value: null,
      label: '无有效光污染值',
      grade: '无数据',
      bortle: '-',
      sqm: '-',
      advice: '该位置位于栅格无数据区域或数据覆盖范围外。',
      color: '#9ca3af',
      ...invalidOverrides,
    }
  }

  const rule = bortleRules.find(item => value <= item.max)
  const stop = lightStops.find(item => value <= item.value) || lightStops[lightStops.length - 1]
  return {
    valid: true,
    value,
    label: stop.label,
    color: stop.color,
    bortle: rule.bortle,
    sqm: estimateSqm(value, rule.sqm),
    grade: rule.grade,
    advice: rule.advice,
  }
}

export async function sampleLightAtLonLat(lonLat) {
  const [lon, lat] = lonLat
  if (!isInsideRegionalRaster(lonLat)) {
    return sampleEstimatedGlobalLightAtLonLat(lonLat)
  }

  const { rasters } = await loadLightRaster()
  const col = Math.floor((lon - RASTER_INFO.origin[0]) / RASTER_INFO.resolution[0])
  const row = Math.floor((lat - RASTER_INFO.origin[1]) / RASTER_INFO.resolution[1])
  const inside = col >= 0 && col < RASTER_INFO.width && row >= 0 && row < RASTER_INFO.height
  if (!inside) {
    return classifyLightValue(NaN)
  }

  const value = rasters[row * RASTER_INFO.width + col]
  return classifyLightValue(value)
}

async function sampleEstimatedGlobalLightAtLonLat(lonLat) {
  const [lon, lat] = lonLat
  const [minX, minY, maxX, maxY] = GLOBAL_LIGHT_TILE_INFO.bbox
  if (lon < minX || lon > maxX || lat < minY || lat > maxY) {
    return classifyLightValue(NaN, {
      label: '全球范围外',
      grade: '无全球瓦片',
      advice: '该位置超出 World Atlas 2015 全球切片覆盖范围。',
    })
  }

  const tileSample = await sampleGlobalTileColor(lonLat)
  if (!tileSample) {
    return classifyLightValue(NaN, {
      label: '无全球瓦片',
      grade: '无数据',
      advice: '该位置没有可用的全球光污染瓦片。',
    })
  }

  const stop = nearestLightStop(tileSample.color)
  const value = estimatedValueForStop(stop, lonLat)
  const result = classifyLightValue(value)
  return {
    ...result,
    estimated: true,
    label: `${result.label}（全球估算）`,
    grade: result.grade,
    advice: `全球瓦片估算值，非原始栅格查询；${result.advice}`,
  }
}

async function sampleGlobalTileColor(lonLat) {
  const z = GLOBAL_LIGHT_TILE_INFO.maxZoom
  const tile = lonLatToTilePixel(lonLat, z)
  if (!tile) return null

  const url = GLOBAL_LIGHT_TILE_INFO.url
    .replace('{z}', String(z))
    .replace('{x}', String(tile.x))
    .replace('{y}', String(tile.y))

  const image = await loadTileImage(url)
  if (!image) return null

  globalTileContext.clearRect(0, 0, 256, 256)
  globalTileContext.drawImage(image, 0, 0)
  const [r, g, b, a] = globalTileContext.getImageData(tile.pixelX, tile.pixelY, 1, 1).data
  if (a < 32) return null

  return { color: [r, g, b], tile }
}

function loadTileImage(url) {
  if (globalTileCache.has(url)) {
    return globalTileCache.get(url)
  }

  const promise = new Promise(resolve => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })

  globalTileCache.set(url, promise)
  return promise
}

function lonLatToTilePixel(lonLat, z) {
  const [lon, rawLat] = lonLat
  const maxLat = 85.05112878
  const lat = Math.max(-maxLat, Math.min(maxLat, rawLat))
  const n = 2 ** z
  const xFloat = ((lon + 180) / 360) * n
  const latRad = lat * Math.PI / 180
  const yFloat = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n
  const x = Math.min(n - 1, Math.max(0, Math.floor(xFloat)))
  const y = Math.min(n - 1, Math.max(0, Math.floor(yFloat)))

  return {
    x,
    y,
    pixelX: Math.min(255, Math.max(0, Math.floor((xFloat - x) * 256))),
    pixelY: Math.min(255, Math.max(0, Math.floor((yFloat - y) * 256))),
  }
}

function nearestLightStop(color) {
  return lightStops.reduce((best, stop) => {
    const distance = colorDistance(color, hexToRgb(stop.color))
    return distance < best.distance ? { stop, distance } : best
  }, { stop: lightStops[0], distance: Infinity }).stop
}

function colorDistance(left, right) {
  return left.reduce((sum, value, index) => sum + (value - right[index]) ** 2, 0)
}

function hexToRgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16)
  return [
    (value >> 16) & 255,
    (value >> 8) & 255,
    value & 255,
  ]
}

function estimatedValueForStop(stop, lonLat) {
  const ratio = stableRandom(lonLat)
  return stop.min + (stop.value - stop.min) * ratio
}

function stableRandom([lon, lat]) {
  const key = `${lon.toFixed(4)},${lat.toFixed(4)}`
  let hash = 2166136261
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }

  return ((hash >>> 0) % 10000) / 10000
}

export function isInsideRegionalRaster(lonLat) {
  const [lon, lat] = lonLat
  const [minX, minY, maxX, maxY] = RASTER_INFO.bbox
  return lon >= minX && lon <= maxX && lat >= minY && lat <= maxY
}

function estimateSqm(value, baseSqm) {
  const correction = Math.min(0.45, Math.max(-0.35, Math.log10(Math.max(value, 0.001)) * -0.08))
  return (baseSqm + correction).toFixed(2)
}

function isNoData(value) {
  return Math.abs(value - RASTER_INFO.noData) < 1e30 || value < -1e20
}
