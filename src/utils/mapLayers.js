import GeoTIFF from 'ol/source/GeoTIFF'
import XYZ from 'ol/source/XYZ'
import LayerGroup from 'ol/layer/Group'
import TileLayer from 'ol/layer/Tile'
import WebGLTileLayer from 'ol/layer/WebGLTile'
import VectorLayer from 'ol/layer/Vector'
import VectorSource from 'ol/source/Vector'
import Feature from 'ol/Feature'
import Polygon from 'ol/geom/Polygon'
import { Fill, Stroke, Style } from 'ol/style'
import { fromLonLat } from 'ol/proj'
import { colorExpression } from './lightPollution'
import { GLOBAL_LIGHT_TILE_INFO, RASTER_INFO } from './constants'

const TIANDITU_TOKEN = import.meta.env.VITE_TIANDITU_TK?.trim()
const TIANDITU_SUBDOMAINS = Array.from({ length: 8 }, (_, index) => index)

export function createBaseMapLayer() {
  return new LayerGroup({
    properties: { key: 'base', title: '基础地图' },
    layers: createRoadLayers(),
  })
}

export function createRoadLayers() {
  if (!TIANDITU_TOKEN) {
    return [createFallbackRoadLayer()]
  }

  return [
    createTiandituLayer('vec_w', '天地图矢量底图'),
    createTiandituLayer('cva_w', '天地图中文注记', false),
  ]
}

function createTiandituLayer(type, title, opaque = true) {
  const urls = TIANDITU_SUBDOMAINS.map(
    index => `https://t${index}.tianditu.gov.cn/DataServer?T=${type}&x={x}&y={y}&l={z}&tk=${encodeURIComponent(TIANDITU_TOKEN)}`,
  )

  return new TileLayer({
    properties: { key: type, title },
    opacity: opaque ? 1 : 0.9,
    source: new XYZ({
      urls,
      crossOrigin: 'anonymous',
      maxZoom: 18,
      attributions: '© 天地图',
    }),
  })
}

function createFallbackRoadLayer() {
  return new TileLayer({
    properties: { key: 'fallback-road', title: 'ArcGIS World Topographic' },
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      crossOrigin: 'anonymous',
      attributions: 'Tiles © Esri',
    }),
  })
}

export function createImageryLayer() {
  return new TileLayer({
    properties: { key: 'imagery', title: '卫星图层' },
    visible: false,
    opacity: 0.72,
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      crossOrigin: 'anonymous',
    }),
  })
}

export function createGlobalLightLayer() {
  return new TileLayer({
    properties: { key: 'globalLight', title: '全球光污染' },
    visible: true,
    opacity: 0.82,
    source: new XYZ({
      url: GLOBAL_LIGHT_TILE_INFO.url,
      minZoom: GLOBAL_LIGHT_TILE_INFO.minZoom,
      maxZoom: GLOBAL_LIGHT_TILE_INFO.maxZoom,
      tileSize: 256,
      crossOrigin: 'anonymous',
      wrapX: true,
    }),
  })
}

export function createRegionalLightLayer() {
  return new WebGLTileLayer({
    properties: { key: 'regionalLight', title: '辽宁光污染查询' },
    visible: false,
    opacity: 0.82,
    source: new GeoTIFF({
      sources: [
        {
          url: RASTER_INFO.url,
          nodata: RASTER_INFO.noData,
        },
      ],
      normalize: false,
      convertToRGB: false,
    }),
    style: {
      color: colorExpression(),
    },
  })
}

export const createLightLayer = createRegionalLightLayer

export function createBoundaryLayer() {
  const ring = [
    [120.73, 38.56],
    [122.55, 38.56],
    [122.55, 39.75],
    [120.73, 39.75],
    [120.73, 38.56],
  ].map(coordinate => fromLonLat(coordinate))

  const source = new VectorSource({
    features: [
      new Feature({
        name: '大连市展示范围',
        geometry: new Polygon([ring]),
      }),
    ],
  })

  return new VectorLayer({
    properties: { key: 'boundary', title: '大连边界' },
    source,
    style: new Style({
      stroke: new Stroke({ color: '#002FA7', width: 4 }),
      fill: new Fill({ color: '#C8C7C5' }),
    }),
  })
}
