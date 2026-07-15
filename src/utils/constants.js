export const DALIAN_CENTER = [121.614682, 38.914003]

export const DALIAN_EXTENT = [
  118.83321380000004,
  38.72085206450009,
  125.78321102000004,
  43.48751682450009,
]

export const WORLD_ATLAS_EXTENT = [
  -180.00000000000003,
  -59.995775115499924,
  179.99985600000005,
  85.0541668645001,
]

export const GLOBAL_LIGHT_TILE_INFO = {
  url: '/tiles/world_atlas/{z}/{x}/{y}.png',
  minZoom: 0,
  maxZoom: 9,
  bbox: WORLD_ATLAS_EXTENT,
}

export const RASTER_INFO = {
  url: '/data/World_Atlas_2015_dalian.tif',
  width: 834,
  height: 572,
  bbox: DALIAN_EXTENT,
  origin: [118.83321380000004, 43.48751682450009],
  resolution: [0.00833333, -0.00833333],
  noData: -3.4028234663852886e38,
  min: 0.00064418331021443,
  max: 7.9568719863892,
  mean: 0.14660982760878,
}

export const OBSERVING_SITES = [
  {
    name: '大黑山观景点',
    coordinate: [121.785, 39.055],
    description: '城市东北侧山地，适合演示近郊观测路线。',
  },
  {
    name: '旅顺太阳沟',
    coordinate: [121.261, 38.812],
    description: '旅顺城区西侧，适合对比主城区与半岛光害差异。',
  },
  {
    name: '金石滩海岸',
    coordinate: [122.028, 39.092],
    description: '东部海岸，交通便利且便于课堂演示。',
  },
  {
    name: '长兴岛郊外',
    coordinate: [121.365, 39.58],
    description: '主城区外的低光害候选地。',
  },
]
