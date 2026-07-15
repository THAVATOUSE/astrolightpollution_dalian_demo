<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import Map from 'ol/Map'
import View from 'ol/View'
import { defaults as defaultControls, OverviewMap, ScaleLine } from 'ol/control'
import VectorLayer from 'ol/layer/Vector'
import VectorSource from 'ol/source/Vector'
import Feature from 'ol/Feature'
import Point from 'ol/geom/Point'
import LineString from 'ol/geom/LineString'
import { Circle, Fill, Stroke, Style } from 'ol/style'
import { fromLonLat, toLonLat } from 'ol/proj'
import {
  createBaseMapLayer,
  createGlobalLightLayer,
  createImageryLayer,
  createRegionalLightLayer,
  createRoadLayers,
} from './utils/mapLayers'
import { DALIAN_CENTER, GLOBAL_LIGHT_TILE_INFO, OBSERVING_SITES, RASTER_INFO } from './utils/constants'
import { daylightLength, getAstronomyTimes, nightLength } from './utils/astronomy'
import { classifyLightValue, lightStops, loadLightRaster, sampleLightAtLonLat } from './utils/lightPollution'
import { formatDistance, formatDuration, getDrivingRoute } from './services/tiandituRoute'

const mapTarget = ref(null)
const overviewTarget = ref(null)
const activeMode = ref('light')
const selectedDate = ref(new Date().toISOString().slice(0, 10))
const rasterReady = ref(false)
const rasterError = ref('')
const lightOpacity = ref(82)
const lightLayerMode = ref('global')
const sidePanelOpen = ref(true)
const calendarOpen = ref(false)
const calendarCursor = ref(getMonthKey(selectedDate.value))
const calendarWeekdays = ['一', '二', '三', '四', '五', '六', '日']
const trafficOriginArmed = ref(true)
const observingSites = ref(OBSERVING_SITES.map(site => ({ ...site })))
const siteDialogOpen = ref(false)
const siteFormError = ref('')
const siteDraft = reactive({
  name: '',
  longitude: Number(DALIAN_CENTER[0].toFixed(6)),
  latitude: Number(DALIAN_CENTER[1].toFixed(6)),
  description: '',
})

const mapState = reactive({
  coordinate: DALIAN_CENTER,
  light: classifyLightValue(0.18),
  route: null,
  routePoints: [],
  nearestSite: null,
  loadingRoute: false,
})

const layers = reactive({
  imagery: { label: '卫星图层', visible: false },
})

let map
let overviewMap
let olLayers
let markerLayer
let routeLayer
let routeRequestId = 0

const astronomyTimes = computed(() => {
  const [, lat] = mapState.coordinate
  const [lon] = mapState.coordinate
  return getAstronomyTimes(selectedDate.value, lat, lon)
})

const nextAstronomyTimes = computed(() => {
  const [, lat] = mapState.coordinate
  const [lon] = mapState.coordinate
  const date = new Date(`${selectedDate.value}T12:00:00`)
  date.setDate(date.getDate() + 1)
  return getAstronomyTimes(formatDate(date), lat, lon)
})

const lightPercent = computed(() => {
  const value = mapState.light.value || 0
  return Math.min(100, Math.max(0, (value / RASTER_INFO.max) * 100))
})

mapState.nearestSite = nearestSiteFromList(DALIAN_CENTER)

const coverageText = computed(() => {
  return `全球显示：${formatExtent(GLOBAL_LIGHT_TILE_INFO.bbox)}`
})

const queryCoverageText = computed(() => {
  return `辽宁范围读取原始 GeoTIFF：${formatExtent(RASTER_INFO.bbox)}`
})

const rasterStatusText = computed(() => {
  return rasterReady.value ? '辽宁查询栅格已加载' : '查询栅格加载中'
})

const calendarTitle = computed(() => {
  const { year, month } = parseMonthKey(calendarCursor.value)
  return `${year}年${month}月`
})

const calendarDays = computed(() => {
  const { year, month } = parseMonthKey(calendarCursor.value)
  const firstDay = new Date(year, month - 1, 1)
  const startOffset = (firstDay.getDay() + 6) % 7
  const daysInMonth = new Date(year, month, 0).getDate()
  const previousMonthDays = new Date(year, month - 1, 0).getDate()
  const today = formatDate(new Date())

  return Array.from({ length: 42 }, (_, index) => {
    const dayNumber = index - startOffset + 1
    let date
    let inMonth = true

    if (dayNumber < 1) {
      date = new Date(year, month - 2, previousMonthDays + dayNumber)
      inMonth = false
    } else if (dayNumber > daysInMonth) {
      date = new Date(year, month, dayNumber - daysInMonth)
      inMonth = false
    } else {
      date = new Date(year, month - 1, dayNumber)
    }

    const iso = formatDate(date)
    return {
      iso,
      day: date.getDate(),
      inMonth,
      isSelected: iso === selectedDate.value,
      isToday: iso === today,
    }
  })
})

onMounted(async () => {
  await nextTick()
  initMap()
  updateMarker([DALIAN_CENTER])
  loadRasterState().then(() => handleMapClick(DALIAN_CENTER))
})

watch(lightOpacity, value => {
  olLayers?.globalLight?.setOpacity(value / 100)
  olLayers?.regionalLight?.setOpacity(value / 100)
})

watch(lightLayerMode, syncLightLayers)

watch(sidePanelOpen, () => {
  window.setTimeout(() => {
    map?.updateSize()
    updateOverviewMap()
  }, 320)
})

watch(selectedDate, value => {
  if (!calendarOpen.value) {
    calendarCursor.value = getMonthKey(value)
  }
})

function parseMonthKey(value) {
  const [year, month] = String(value).split('-').map(Number)
  return {
    year: year || new Date().getFullYear(),
    month: month || new Date().getMonth() + 1,
  }
}

function formatDate(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function formatExtent(bbox) {
  const [minLon, minLat, maxLon, maxLat] = bbox
  return `${formatLon(minLon)}-${formatLon(maxLon)} / ${formatLat(minLat)}-${formatLat(maxLat)}`
}

function formatLon(value) {
  return `${Math.abs(value).toFixed(2)}${value < 0 ? 'W' : 'E'}`
}

function formatLat(value) {
  return `${Math.abs(value).toFixed(2)}${value < 0 ? 'S' : 'N'}`
}

function getMonthKey(value) {
  const date = value ? new Date(`${value}T00:00:00`) : new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

function toggleCalendar() {
  calendarCursor.value = getMonthKey(selectedDate.value)
  calendarOpen.value = !calendarOpen.value
}

function shiftCalendarMonth(offset) {
  const { year, month } = parseMonthKey(calendarCursor.value)
  const next = new Date(year, month - 1 + offset, 1)
  calendarCursor.value = getMonthKey(formatDate(next))
}

function selectCalendarDate(value) {
  selectedDate.value = value
  calendarCursor.value = getMonthKey(value)
  calendarOpen.value = false
}

function initMap() {
  if (!mapTarget.value) {
    console.error('OpenLayers map target is not available.')
    return
  }

  mapTarget.value.dataset.mapReady = 'initializing'

  try {
    markerLayer = createMarkerLayer()
    routeLayer = createRouteLayer()
    olLayers = { base: null, imagery: null, globalLight: null, regionalLight: null }

    map = new Map({
      target: mapTarget.value,
      controls: defaultControls({ attribution: false }).extend(createMapControls()),
      view: new View({
        center: fromLonLat(DALIAN_CENTER),
        zoom: 9.4,
        minZoom: 2,
        maxZoom: 15,
      }),
      layers: [],
    })

    mapTarget.value.dataset.mapReady = 'true'

    const base = createBaseMapLayer()
    olLayers.base = base
    map.addLayer(base)
    addInitialLayer('imagery', createImageryLayer)
    addInitialLayer('globalLight', createGlobalLightLayer)
    addInitialLayer('regionalLight', createRegionalLightLayer)
    syncLightLayers()
    map.addLayer(routeLayer)
    map.addLayer(markerLayer)
    initOverviewMap()

    requestAnimationFrame(() => {
      map.updateSize()
      updateOverviewMap()
    })
    window.setTimeout(updateOverviewMap, 500)

    map.on('singleclick', evt => {
      const lonLat = toLonLat(evt.coordinate)
      handleMapClick(lonLat)
    })
    mapTarget.value.addEventListener('click', handleSiteDialogMapClick)
  } catch (error) {
    mapTarget.value.dataset.mapReady = 'false'
    mapTarget.value.dataset.mapError = error.message
    console.error('Failed to initialize OpenLayers map:', error)
  }
}

function handleSiteDialogMapClick(event) {
  if (!siteDialogOpen.value || !map || event.target.closest?.('.ol-control')) return
  const coordinate = map.getEventCoordinate(event)
  setSiteDraftCoordinate(normalizeLonLat(toLonLat(coordinate)))
}

function createMapControls() {
  return [
    new ScaleLine({
      className: 'map-scale-line',
      bar: true,
      steps: 4,
      text: true,
      minWidth: 120,
    }),
  ]
}

function initOverviewMap() {
  if (!overviewTarget.value || overviewMap) return

  overviewMap = new OverviewMap({
    target: overviewTarget.value,
    className: 'map-overview-control',
    collapsed: false,
    collapsible: false,
    layers: createRoadLayers(),
    tipLabel: '鹰眼控件',
  })

  map.addControl(overviewMap)
  window.setTimeout(updateOverviewMap, 200)
}

function updateOverviewMap() {
  overviewMap?.getOverviewMap().updateSize()
}

function addInitialLayer(key, factory) {
  try {
    const layer = factory()
    if (layers[key]) {
      layer.setVisible(layers[key].visible)
    }
    olLayers[key] = layer
    map.addLayer(layer)
  } catch (error) {
    if (layers[key]) {
      layers[key].visible = false
    }
    if (key === 'regionalLight') {
      rasterReady.value = false
      rasterError.value = `辽宁查询图层初始化失败：${error.message}`
    }
    console.error(`Failed to initialize "${key}" layer:`, error)
  }
}

async function loadRasterState() {
  try {
    await loadLightRaster()
    rasterReady.value = true
  } catch (error) {
    rasterReady.value = false
    rasterError.value = error.message
  }
}

async function handleMapClick(lonLat) {
  const fixed = normalizeLonLat(lonLat)

  if (siteDialogOpen.value) {
    setSiteDraftCoordinate(fixed)
    return
  }

  mapState.coordinate = fixed

  if (activeMode.value === 'light') {
    updateMarker([fixed])
    try {
      mapState.light = await sampleLightAtLonLat(fixed)
    } catch (error) {
      rasterReady.value = false
      rasterError.value = error.message
      mapState.light = classifyLightValue(NaN)
    }
    mapState.nearestSite = nearestSiteFromList(fixed)
    return
  }

  await handleTrafficPoint(fixed)
}

async function handleTrafficPoint(point) {
  mapState.coordinate = point
  mapState.nearestSite = nearestSiteFromList(point)
  clearRouteState()

  if (trafficOriginArmed.value || !mapState.routePoints[0]) {
    trafficOriginArmed.value = false
    mapState.routePoints = [point]
    updateMarker(mapState.routePoints, { firstIsOrigin: true })
    return
  }

  mapState.routePoints = [mapState.routePoints[0], point]
  updateMarker(mapState.routePoints, { firstIsOrigin: true })

  const [origin, destination] = mapState.routePoints
  await buildRoute(origin, destination)
}

async function buildRoute(origin, destination) {
  const requestId = ++routeRequestId
  mapState.loadingRoute = true
  try {
    const route = await getDrivingRoute(origin, destination)
    if (requestId !== routeRequestId) return
    mapState.route = route
    drawRoute(route.path)
  } finally {
    if (requestId === routeRequestId) {
      mapState.loadingRoute = false
    }
  }
}

function setMode(mode) {
  activeMode.value = mode
  if (mode === 'traffic') {
    prepareTrafficOrigin()
  } else {
    clearRouteState()
    mapState.routePoints = []
    trafficOriginArmed.value = true
    sampleLightAtLonLat(mapState.coordinate).then(result => {
      mapState.light = result
    })
  }
}

function clearRouteState() {
  routeRequestId += 1
  routeLayer.getSource().clear()
  mapState.route = null
  mapState.loadingRoute = false
}

function prepareTrafficOrigin() {
  trafficOriginArmed.value = true
  clearRouteState()
  mapState.routePoints = []
  markerLayer.getSource().clear()
}

function openSiteDialog() {
  const [lon, lat] = mapState.coordinate || DALIAN_CENTER
  siteDraft.name = ''
  siteDraft.longitude = Number(lon.toFixed(6))
  siteDraft.latitude = Number(lat.toFixed(6))
  siteDraft.description = ''
  siteFormError.value = ''
  siteDialogOpen.value = true
}

function closeSiteDialog() {
  siteDialogOpen.value = false
  siteFormError.value = ''
}

function setSiteDraftCoordinate(coordinate) {
  siteDraft.longitude = coordinate[0]
  siteDraft.latitude = coordinate[1]
  siteFormError.value = ''
}

function createObservingSite() {
  const name = siteDraft.name.trim()
  const description = siteDraft.description.trim()
  const lon = siteDraft.longitude
  const lat = siteDraft.latitude
  const coordinate = [Number(lon), Number(lat)]

  if (!name) {
    siteFormError.value = '请输入观测点名称'
    return
  }
  if (lon === '' || lat === '' || !isValidLonLat(coordinate)) {
    siteFormError.value = '请输入有效经纬度'
    return
  }
  if (!description) {
    siteFormError.value = '请输入观测点介绍'
    return
  }
  if ([...description].length > 20) {
    siteFormError.value = '观测点介绍不超过20字'
    return
  }

  observingSites.value = [
    ...observingSites.value,
    {
      id: `custom-${Date.now()}`,
      name,
      coordinate: normalizeLonLat(coordinate),
      description,
    },
  ]
  closeSiteDialog()
}

function normalizeLonLat(lonLat) {
  return [Number(lonLat[0].toFixed(6)), Number(lonLat[1].toFixed(6))]
}

function isValidLonLat([lon, lat]) {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90
}

function toggleSidePanel() {
  sidePanelOpen.value = !sidePanelOpen.value
}

function toggleLayer(key) {
  const layer = olLayers[key]
  if (!layer) {
    layers[key].visible = false
    console.warn(`Layer "${key}" is not available.`)
    return
  }

  layers[key].visible = !layers[key].visible
  layer.setVisible(layers[key].visible)
}

function syncLightLayers() {
  olLayers?.globalLight?.setVisible(lightLayerMode.value === 'global')
  olLayers?.regionalLight?.setVisible(lightLayerMode.value === 'regional')
}

function nearestSiteFromList(point) {
  return observingSites.value
    .map(site => ({
      ...site,
      distance: haversineDistance(point, site.coordinate),
    }))
    .sort((a, b) => a.distance - b.distance)[0]
}

function haversineDistance(a, b) {
  const lat1 = a[1] * Math.PI / 180
  const lat2 = b[1] * Math.PI / 180
  const dLat = lat2 - lat1
  const dLon = (b[0] - a[0]) * Math.PI / 180
  const value = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * 6371000 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value))
}

function flyToDalian() {
  map.getView().animate({
    center: fromLonLat(DALIAN_CENTER),
    zoom: 9.4,
    duration: 450,
  })
}

function goToSite(site) {
  const coordinate = fromLonLat(site.coordinate)
  map.getView().animate({ center: coordinate, zoom: 11, duration: 500 })
  if (activeMode.value === 'traffic') {
    handleTrafficPoint(site.coordinate)
  } else {
    handleMapClick(site.coordinate)
  }
}

function createMarkerLayer() {
  return new VectorLayer({
    source: new VectorSource(),
    style: feature => new Style({
      image: new Circle({
        radius: feature.get('role') === 'origin' ? 4 : 5,
        fill: new Fill({ color: feature.get('role') === 'origin' ? '#C8C7C5' : '#002FA7' }),
        stroke: new Stroke({ color: '#002FA7', width: 2 }),
      }),
    }),
  })
}

function createRouteLayer() {
  return new VectorLayer({
    source: new VectorSource(),
    style: new Style({
      stroke: new Stroke({ color: '#002FA7', width: 5 }),
    }),
  })
}

function updateMarker(points, options = {}) {
  const source = markerLayer.getSource()
  source.clear()
  points.forEach((lonLat, index) => {
    const feature = new Feature(new Point(fromLonLat(lonLat)))
    const isOrigin = options.firstIsOrigin ? index === 0 : index < points.length - 1
    feature.set('role', isOrigin ? 'origin' : 'destination')
    source.addFeature(feature)
  })
}

function drawRoute(path = []) {
  const source = routeLayer.getSource()
  source.clear()
  if (path.length < 2) return
  source.addFeature(new Feature(new LineString(path.map(coordinate => fromLonLat(coordinate)))))
}
</script>

<template>
  <main class="app-shell" :class="{ 'sidebar-collapsed': !sidePanelOpen }">
    <section ref="mapTarget" class="map-stage" aria-label="大连天文光污染地图"></section>
    <section ref="overviewTarget" class="map-overview" aria-label="鹰眼控件">
    </section>

    <header class="topbar">
      <div>
        <p class="eyebrow">ASTRO LIGHT POLLUTION MAP</p>
        <h1>天文光污染地图</h1>
      </div>
      <div class="mode-switch" role="tablist" aria-label="地图模式">
        <button :class="{ active: activeMode === 'light' }" @click="setMode('light')">光污染</button>
        <button :class="{ active: activeMode === 'traffic' }" @click="setMode('traffic')">交通</button>
      </div>
      <div class="topbar-layer-controls" aria-label="图层控制">
        <div class="layer-controls">
          <button :class="{ active: layers.imagery.visible }" @click="toggleLayer('imagery')">
            {{ layers.imagery.label }}
          </button>
          <label class="select-row select-row-compact" :title="lightLayerMode === 'global' ? '当前：全球光污染' : '当前：辽宁光污染'">
            <span>光污染图层</span>
            <select v-model="lightLayerMode">
              <option value="global">全球</option>
              <option value="regional">辽宁</option>
            </select>
          </label>
        </div>
        <label class="range-row topbar-range">
          <span>光污染</span>
          <input v-model.number="lightOpacity" type="range" min="25" max="100" />
        </label>
      </div>
    </header>

    <button
      class="side-toggle"
      type="button"
      :aria-expanded="sidePanelOpen"
      :aria-label="sidePanelOpen ? '收回右侧栏' : '展开右侧栏'"
      @click="toggleSidePanel"
    >
      <span class="side-toggle-mark" aria-hidden="true"></span>
    </button>

    <aside class="side-panel" :aria-hidden="!sidePanelOpen">
      <section class="panel-block panel-mode-block">
        <div class="panel-title">
          <span>模式</span>
        </div>
        <div class="mode-switch" role="tablist" aria-label="地图模式">
          <button :class="{ active: activeMode === 'light' }" @click="setMode('light')">光污染</button>
          <button :class="{ active: activeMode === 'traffic' }" @click="setMode('traffic')">交通</button>
        </div>
      </section>
      <section class="panel-block panel-block-top">
        <div class="panel-title">
          <span>图层</span>
          <button class="icon-button" title="回到大连" @click="flyToDalian">⌂</button>
        </div>
        <div class="layer-controls">
          <button :class="{ active: layers.imagery.visible }" @click="toggleLayer('imagery')">
            {{ layers.imagery.label }}
          </button>
          <label class="select-row">
            <span>光污染</span>
            <select v-model="lightLayerMode">
              <option value="global">全球</option>
              <option value="regional">辽宁</option>
            </select>
          </label>
        </div>
        <label class="range-row">
          <span>光污染透明度</span>
          <input v-model.number="lightOpacity" type="range" min="25" max="100" />
        </label>
      </section>

      <section v-if="activeMode === 'light'" class="panel-block">
        <div class="panel-title">
          <span>光污染查询展示</span>
          <small>{{ rasterStatusText }}</small>
        </div>
        <p class="notice">辽宁/大连范围读取原始 GeoTIFF；其他全球区域按瓦片颜色等级生成课堂演示估算值。</p>
        <p v-if="rasterError" class="notice error">{{ rasterError }}</p>
        <div class="coordinate-card">
          <span>点击位置</span>
          <strong>{{ mapState.coordinate[0].toFixed(5) }}, {{ mapState.coordinate[1].toFixed(5) }}</strong>
        </div>
        <div class="meter">
          <div class="meter-fill" :style="{ width: `${lightPercent}%`, background: mapState.light.color }"></div>
        </div>
        <div class="stat-grid">
          <div>
            <span>栅格值</span>
            <strong>{{ mapState.light.valid ? mapState.light.value.toFixed(4) : '-' }}</strong>
          </div>
          <div>
            <span>Bortle</span>
            <strong>{{ mapState.light.bortle }}</strong>
          </div>
          <div>
            <span>SQM</span>
            <strong>{{ mapState.light.sqm }}</strong>
          </div>
          <div>
            <span>等级</span>
            <strong>{{ mapState.light.grade }}</strong>
          </div>
        </div>
        <p class="advice">{{ mapState.light.advice }}</p>
      </section>

      <section v-if="activeMode === 'light'" class="panel-block">
        <div class="panel-title">
          <span>天文晨昏影</span>
        </div>
        <div class="date-picker">
          <button class="date-input" type="button" :aria-expanded="calendarOpen" @click="toggleCalendar">
            <span>{{ selectedDate }}</span>
            <span aria-hidden="true">▾</span>
          </button>
          <div v-if="calendarOpen" class="calendar-panel">
            <div class="calendar-head">
              <button type="button" aria-label="上个月" @click="shiftCalendarMonth(-1)">‹</button>
              <strong>{{ calendarTitle }}</strong>
              <button type="button" aria-label="下个月" @click="shiftCalendarMonth(1)">›</button>
            </div>
            <div class="calendar-grid calendar-weekdays">
              <span v-for="weekday in calendarWeekdays" :key="weekday">{{ weekday }}</span>
            </div>
            <div class="calendar-grid">
              <button
                v-for="day in calendarDays"
                :key="day.iso"
                type="button"
                :class="{ muted: !day.inMonth, selected: day.isSelected, today: day.isToday }"
                @click="selectCalendarDate(day.iso)"
              >
                {{ day.day }}
              </button>
            </div>
          </div>
        </div>
        <div class="time-list">
          <div><span>天文晨光始</span><strong>{{ astronomyTimes.astronomicalDawn }}</strong></div>
          <div><span>日出</span><strong>{{ astronomyTimes.sunrise }}</strong></div>
          <div><span>太阳中天</span><strong>{{ astronomyTimes.solarNoon }}</strong></div>
          <div><span>日落</span><strong>{{ astronomyTimes.sunset }}</strong></div>
          <div><span>天文昏影终</span><strong>{{ astronomyTimes.astronomicalDusk }}</strong></div>
          <div><span>日照时长</span><strong>{{ daylightLength(astronomyTimes) }}</strong></div>
          <div><span>黑夜时长</span><strong>{{ nightLength(astronomyTimes, nextAstronomyTimes) }}</strong></div>
        </div>
      </section>

      <section v-if="activeMode === 'traffic'" class="panel-block">
        <div class="panel-title">
          <span>交通模式</span>
          <button class="text-action" type="button" @click="prepareTrafficOrigin">新建起点</button>
        </div>
        <p class="notice">点击“新建起点”后，在地图上点击设置起点；之后在交通模式下点击地图或观测候选点均设置终点，直到再次新建起点。</p>
        <div v-if="mapState.route" class="route-card">
          <div class="route-provider">{{ mapState.route.provider }}</div>
          <div v-if="mapState.route.status === 'ok'" class="route-main">
            <strong>{{ formatDistance(mapState.route.distance) }}</strong>
            <strong>{{ formatDuration(mapState.route.duration) }}</strong>
          </div>
          <p v-if="mapState.route.status === 'ok'">{{ mapState.route.summary }}</p>
          <p class="notice" :class="{ warning: mapState.route.status !== 'ok' }">
            {{ mapState.route.message }}
          </p>
        </div>
        <div v-if="mapState.routePoints[0]" class="coordinate-card">
          <span>起点</span>
          <strong>{{ mapState.routePoints[0][0].toFixed(5) }}, {{ mapState.routePoints[0][1].toFixed(5) }}</strong>
        </div>
        <div class="coordinate-card">
          <span>终点</span>
          <strong v-if="mapState.routePoints[1]">{{ mapState.routePoints[1][0].toFixed(5) }}, {{ mapState.routePoints[1][1].toFixed(5) }}</strong>
          <strong v-else>等待第二次点击</strong>
        </div>
      </section>

      <section class="panel-block">
        <div class="panel-title">
          <span>观测候选点</span>
          <button class="text-action" type="button" @click="openSiteDialog">新建观测点</button>
        </div>
        <div class="site-list">
          <button v-for="site in observingSites" :key="site.id || site.name" @click="goToSite(site)">
            <strong>{{ site.name }}</strong>
            <span>{{ site.description }}</span>
          </button>
        </div>
      </section>

    </aside>

    <section class="map-legend" aria-label="图例">
      <div class="panel-title"><span>World Atlas 2015 光污染等级</span></div>
      <div class="legend">
        <div v-for="stop in lightStops" :key="stop.value">
          <i :style="{ background: stop.color }"></i>
          <span class="legend-text">
            <span>{{ stop.range }}</span>
            <span>{{ stop.label }}</span>
          </span>
        </div>
      </div>
      <p class="notice">{{ coverageText }}</p>
      <p class="notice">{{ queryCoverageText }}</p>
      <p class="notice">全球其他区域：按瓦片颜色估算 Bortle、等级、栅格值和 SQM。</p>
    </section>

    <section v-if="siteDialogOpen" class="site-dialog" aria-label="新建观测点">
      <div class="panel-title">
        <span>新建观测点</span>
      </div>
      <label class="field-row">
        <span>名称</span>
        <input v-model.trim="siteDraft.name" type="text" />
      </label>
      <div class="coordinate-fields">
        <label class="field-row">
          <span>经度</span>
          <input v-model.number="siteDraft.longitude" type="number" step="0.000001" />
        </label>
        <label class="field-row">
          <span>纬度</span>
          <input v-model.number="siteDraft.latitude" type="number" step="0.000001" />
        </label>
      </div>
      <label class="field-row">
        <span>介绍</span>
        <textarea v-model.trim="siteDraft.description" maxlength="20" rows="3"></textarea>
      </label>
      <p class="notice">可点击地图自动读取经纬度。</p>
      <p v-if="siteFormError" class="notice error">{{ siteFormError }}</p>
      <div class="dialog-actions">
        <button class="text-action" type="button" @click="closeSiteDialog">取消</button>
        <button class="text-action" type="button" @click="createObservingSite">确定</button>
      </div>
    </section>
  </main>
</template>
