import { OBSERVING_SITES } from '@/utils/constants'

const TIANDITU_ROUTE_ENDPOINT = 'https://api.tianditu.gov.cn/drive'
const PATH_KEY_PATTERN = /(path|polyline|points|latlon|lonlat|geometry|geom|routelatlon|streetlatlon|coordinates)/i
const DISTANCE_KEY_PATTERN = /(distance|dist|dis|length|meter|metre|mileage|totaldistance|totaldist|route_length|roadlength|len)/i
const DURATION_KEY_PATTERN = /(duration|time|costtime|travel_time|traveltime|elapsed|耗时|用时|时间)/i
const ESTIMATED_DRIVING_SPEED_KMH = 48

export async function getDrivingRoute(origin, destination) {
  const token = import.meta.env.VITE_TIANDITU_TK?.trim()
  if (!token) {
    return emptyRoute('未配置 VITE_TIANDITU_TK，无法调用天地图路线服务。')
  }

  const params = new URLSearchParams({
    postStr: JSON.stringify({
      orig: formatCoordinate(origin),
      dest: formatCoordinate(destination),
      style: '0',
    }),
    type: 'search',
    output: 'json',
    tk: token,
  })

  try {
    const response = await fetch(`${TIANDITU_ROUTE_ENDPOINT}?${params.toString()}`)
    if (!response.ok) {
      return emptyRoute(`天地图路线接口请求失败：HTTP ${response.status}`)
    }

    const data = await readRouteResponse(response)
    const route = pickRoute(data)
    if (!route) {
      return emptyRoute(`天地图路线接口未返回有效路线：${readRouteMessage(data)}`)
    }

    const path = extractPrimaryPath(route)
    if (path.length < 2) {
      return emptyRoute(`天地图路线接口未返回可绘制轨迹：${readRouteMessage(data)}`)
    }

    const distance = readDistance(route, data) ?? estimatePathDistance(path)
    const duration = readDuration(route, data) ?? estimateDrivingDuration(distance)

    return {
      provider: '天地图驾车路线',
      status: 'ok',
      message: '已使用天地图驾车路线规划。',
      distance,
      duration,
      summary: summarizeRoute(route, data),
      path,
    }
  } catch (error) {
    return emptyRoute(`天地图路线请求失败：${error.message}`)
  }
}

export function nearestObservingSite(point) {
  return OBSERVING_SITES.map(site => ({
    ...site,
    distance: haversine(point, site.coordinate),
  })).sort((a, b) => a.distance - b.distance)[0]
}

function formatCoordinate([lon, lat]) {
  return `${lon},${lat}`
}

async function readRouteResponse(response) {
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return {
      result: {
        rawText: text,
      },
      rawText: text,
      nonJsonMessage: summarizeNonJsonResponse(text),
    }
  }
}

function summarizeNonJsonResponse(text) {
  const normalized = String(text)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return normalized.slice(0, 120) || '空响应'
}

function pickRoute(data) {
  const candidates = [
    data?.result?.routes?.[0],
    data?.result?.route?.[0],
    data?.result?.route,
    data?.result?.[0],
    data?.routes?.[0],
    data?.route?.[0],
    data?.route,
    data?.rawText ? data : null,
    data?.result,
  ]

  return candidates.find(candidate => candidate && typeof candidate === 'object') || null
}

function readRouteMessage(data) {
  return data?.nonJsonMessage || data?.msg || data?.message || data?.status || 'unknown'
}

function emptyRoute(message) {
  return {
    provider: '天地图驾车路线',
    status: 'error',
    message,
    distance: null,
    duration: null,
    summary: '未生成可绘制路线。',
    path: [],
  }
}

function extractPrimaryPath(route) {
  if (route?.rawText) {
    const rawPath = parseTaggedPath(route.rawText)
    if (rawPath.length > 1) return rawPath
  }

  const stepPath = extractStepPath(route)
  if (stepPath.length > 1) return stepPath

  const candidates = []
  collectPathCandidates(route, candidates)
  candidates.sort((a, b) => b.length - a.length)
  return candidates[0] || []
}

function extractStepPath(route) {
  const steps = route?.steps || route?.segments || route?.items || route?.simple?.items
  if (!Array.isArray(steps)) return []

  const path = []
  steps.forEach(step => {
    const candidates = []
    collectPathCandidates(step, candidates)
    candidates.sort((a, b) => b.length - a.length)
    if (candidates[0]?.length) {
      path.push(...dedupeJoiningPoint(path, candidates[0]))
    }
  })

  return path
}

function collectPathCandidates(value, result, key = '') {
  if (!value) return

  const arrayPath = parseCoordinateArray(value)
  if (arrayPath.length > 1) {
    result.push(arrayPath)
    return
  }

  if (typeof value === 'string') {
    if (PATH_KEY_PATTERN.test(key)) {
      const path = parseCoordinateText(value)
      if (path.length > 1) result.push(path)
    }
    return
  }

  if (Array.isArray(value)) {
    value.forEach(item => collectPathCandidates(item, result, key))
    return
  }

  if (typeof value === 'object') {
    Object.entries(value).forEach(([childKey, childValue]) => {
      collectPathCandidates(childValue, result, childKey)
    })
  }
}

function parseCoordinateArray(value) {
  if (!Array.isArray(value)) return []

  if (value.every(item => Array.isArray(item) && item.length >= 2)) {
    return value
      .map(item => [Number(item[0]), Number(item[1])])
      .filter(isValidLonLat)
  }

  if (value.every(item => Number.isFinite(Number(item))) && value.length >= 4 && value.length % 2 === 0) {
    const path = []
    for (let index = 0; index < value.length; index += 2) {
      const coordinate = [Number(value[index]), Number(value[index + 1])]
      if (isValidLonLat(coordinate)) path.push(coordinate)
    }
    return path
  }

  return []
}

function parseCoordinateText(text) {
  const pairs = []
  const matches = String(text).matchAll(/(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/g)
  for (const match of matches) {
    const coordinate = [Number(match[1]), Number(match[2])]
    if (isValidLonLat(coordinate)) {
      const previous = pairs[pairs.length - 1]
      if (!previous || previous[0] !== coordinate[0] || previous[1] !== coordinate[1]) {
        pairs.push(coordinate)
      }
    }
  }
  return pairs
}

function parseTaggedPath(text) {
  const source = String(text)
  const tagPatterns = [
    /<(?:routelatlon|routeLatLon|streetLatLon|streetlatlon|coordinates|points|path|polyline)[^>]*>([\s\S]*?)<\/(?:routelatlon|routeLatLon|streetLatLon|streetlatlon|coordinates|points|path|polyline)>/gi,
    /"(?:routelatlon|routeLatLon|streetLatLon|streetlatlon|coordinates|points|path|polyline)"\s*:\s*"([^"]+)"/gi,
  ]

  const candidates = []
  tagPatterns.forEach(pattern => {
    for (const match of source.matchAll(pattern)) {
      const path = parseCoordinateText(decodeEntities(match[1]))
      if (path.length > 1) candidates.push(path)
    }
  })

  candidates.sort((a, b) => b.length - a.length)
  return candidates[0] || []
}

function decodeEntities(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function isValidLonLat([lon, lat]) {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90
}

function dedupeJoiningPoint(existingPath, nextPath) {
  if (!existingPath.length || !nextPath.length) return nextPath
  const last = existingPath[existingPath.length - 1]
  const first = nextPath[0]
  return last[0] === first[0] && last[1] === first[1] ? nextPath.slice(1) : nextPath
}

function readDistance(route, data) {
  const taggedValue = readTaggedValue(
    [route?.rawText, data?.result?.rawText, data?.rawText],
    ['distance', 'streetDistance'],
  )
  if (taggedValue) {
    return normalizeDistance(taggedValue.value, {
      defaultUnit: taggedValue.tag.toLowerCase() === 'distance' ? 'km' : 'm',
    })
  }

  const value = readFirstValue(
    [route, data?.result, data],
    ['distance', 'dist', 'dis', 'length', 'totalDistance', 'totaldistance', 'totalDist', 'totaldist', 'mileage'],
    DISTANCE_KEY_PATTERN,
  )
  return normalizeDistance(value)
}

function readDuration(route, data) {
  const taggedValue = readTaggedValue(
    [route?.rawText, data?.result?.rawText, data?.rawText],
    ['duration', 'costTime', 'totalTime', 'travelTime'],
  )
  if (taggedValue) return normalizeDuration(taggedValue.value)

  const value = readFirstValue(
    [route, data?.result, data],
    ['duration', 'time', 'costTime', 'costtime', 'totalTime', 'totaltime', 'travelTime', 'traveltime'],
    DURATION_KEY_PATTERN,
  )
  return normalizeDuration(value)
}

function readFirstValue(objects, keys, keyPattern) {
  for (const object of objects) {
    if (!object || typeof object !== 'object') continue
    if (!Array.isArray(object)) {
      for (const key of keys) {
        if (object[key] != null) return object[key]
      }
    }
    const nested = findFirstMatchingValue(object, keyPattern)
    if (nested != null) return nested
  }
  return null
}

function findFirstMatchingValue(value, keyPattern, seen = new Set(), key = '') {
  if (!value || typeof value !== 'object') return null
  if (seen.has(value)) return null
  seen.add(value)

  if (Array.isArray(value)) {
    for (const item of value) {
      const result = findFirstMatchingValue(item, keyPattern, seen, key)
      if (result != null) return result
    }
    return null
  }

  for (const [childKey, childValue] of Object.entries(value)) {
    if (keyPattern.test(childKey) && isScalarValue(childValue)) {
      return childValue
    }
  }

  for (const [childKey, childValue] of Object.entries(value)) {
    if (PATH_KEY_PATTERN.test(childKey)) continue
    const result = findFirstMatchingValue(childValue, keyPattern, seen, childKey)
    if (result != null) return result
  }

  return null
}

function isScalarValue(value) {
  return ['string', 'number', 'boolean'].includes(typeof value)
}

function readTaggedValue(rawTexts, tags) {
  for (const rawText of rawTexts) {
    if (!rawText) continue
    for (const tag of tags) {
      const pattern = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
      const match = String(rawText).match(pattern)
      if (match?.[1]) {
        return { tag, value: decodeEntities(match[1]).trim() }
      }
    }
  }
  return null
}

function normalizeDistance(value, options = {}) {
  if (value == null) return null
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : null

  const text = String(value).trim()
  const parsed = Number.parseFloat(text.replace(/,/g, '').replace(/[^\d.-]/g, ''))
  if (!Number.isFinite(parsed)) return null

  if (/km|公里|千米/i.test(text)) return Math.round(parsed * 1000)
  if (/米|m/i.test(text)) return Math.round(parsed)
  if (options.defaultUnit === 'km') return Math.round(parsed * 1000)

  return Math.round(parsed)
}

function normalizeDuration(value) {
  if (value == null) return null
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : null

  const text = String(value).trim()
  if (/小时|分钟|分|秒/.test(text)) return parseChineseDuration(text)
  if (/\d{1,2}:\d{1,2}(?::\d{1,2})?/.test(text)) return parseColonDuration(text)

  const parsed = Number.parseFloat(text.replace(/,/g, '').replace(/[^\d.-]/g, ''))
  if (!Number.isFinite(parsed)) return null
  if (/hour|hr|小时/i.test(text)) return Math.round(parsed * 3600)
  if (/min|分钟|分/i.test(text)) return Math.round(parsed * 60)

  return Math.round(parsed)
}

function parseChineseDuration(text) {
  const hours = Number.parseFloat(text.match(/(\d+(?:\.\d+)?)\s*小时/)?.[1] || '0')
  const minutes = Number.parseFloat(text.match(/(\d+(?:\.\d+)?)\s*(分钟|分)/)?.[1] || '0')
  const secondsOnly = Number.parseFloat(text.match(/(\d+(?:\.\d+)?)\s*秒/)?.[1] || '0')
  const seconds = Math.round((hours * 60 + minutes) * 60 + secondsOnly)
  return seconds > 0 ? seconds : null
}

function parseColonDuration(text) {
  const parts = text.match(/\d{1,2}:\d{1,2}(?::\d{1,2})?/)?.[0].split(':').map(Number) || []
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return null
}

function summarizeRoute(route, data) {
  const steps = route?.steps || route?.segments || data?.result?.simple?.items || data?.result?.items || []
  const names = Array.isArray(steps)
    ? steps
      .map(step => step.roadName || step.road_name || step.name || step.strguide || step.instructions)
      .filter(Boolean)
      .slice(0, 4)
    : []
  return names.length ? names.join(' - ') : '天地图路线规划已完成。'
}

function haversine(a, b) {
  const lat1 = a[1] * Math.PI / 180
  const lat2 = b[1] * Math.PI / 180
  const dLat = lat2 - lat1
  const dLon = (b[0] - a[0]) * Math.PI / 180
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * 6371000 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
}

function estimatePathDistance(path) {
  if (!Array.isArray(path) || path.length < 2) return null
  const distance = path.slice(1).reduce((total, point, index) => total + haversine(path[index], point), 0)
  return Number.isFinite(distance) ? Math.round(distance) : null
}

function estimateDrivingDuration(distance) {
  if (!Number.isFinite(distance) || distance <= 0) return null
  return Math.round(distance / 1000 / ESTIMATED_DRIVING_SPEED_KMH * 3600)
}

export function formatDistance(meters) {
  if (!Number.isFinite(meters)) return '-'
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return '-'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟`
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}
