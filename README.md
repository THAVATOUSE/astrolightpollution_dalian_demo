# 大连天文光污染 WebGIS

基于 Vue 3 + Vite + OpenLayers 的第一阶段 MVP。项目默认展示大连地区，初始基础地图优先使用天地图矢量底图并叠加大连展示边界；未配置天地图 token 时会自动降级为 ArcGIS Topographic 底图，避免页面只显示空背景。光污染数据作为可选专题图层，后续可接入处理后的 World Atlas 数据。

## 运行

在 VSCode 中打开本项目文件夹，使用顶部菜单“终端 > 新建终端”。确认终端当前路径是：

```bash
E:\aaaaaweb\class\openlayers
```

首次运行或依赖缺失时执行：

```bash
npm install --cache ./.npm-cache
```

之后每次启动网页直接在 VSCode 终端执行：

```bash
npm run start
```

启动成功后打开 `http://localhost:5200/`。不需要再双击 `start-dev.bat`。

如果 5200 端口被占用，可临时换端口：

```bash
npm run dev -- --port 5201 --strictPort
```

## 天地图服务

复制 `.env.example` 为 `.env.local`，填入天地图开发者 token：

```bash
VITE_TIANDITU_TK=你的天地图开发者token
```

没有 token 时，基础底图会降级为 ArcGIS Topographic，交通模式会自动使用本地估算路线，仍可完成课堂演示。

## 已实现

- 基础地图图层：默认使用天地图矢量底图 + 中文注记；未配置 token 时使用 ArcGIS Topographic 降级底图，避免 OpenStreetMap 瓦片在本地网络下超时拖慢启动。
- 可见光遥感图层、光污染 GeoTIFF 专题图层。
- 光污染模式：点击地图后显示经纬度、栅格值、Bortle、SQM、暗夜等级和观测建议。
- 日期控件：根据点击位置计算天文晨光始、日出、太阳中天、日落、天文昏影终和日照时长。
- 交通模式：默认从大连市中心出发，点击地图规划驾车路线；天地图 API 不可用时自动降级为本地估算。

## 手动验收

1. 打开页面后确认大连地区基础底图、大连展示边界和右侧面板出现。
2. 在大连市中心、金石滩、长兴岛附近点击，确认栅格值和 Bortle/SQM 等级变化。
3. 切换“基础地图”“可见光遥感”“光污染图层”，确认图层显隐正常。
4. 修改日期，确认天文晨昏影时间刷新。
5. 切换到交通模式并点击地图，确认路线距离和耗时出现；未配置天地图 token 时应显示本地估算提示。

## 数据说明

- 当前行政边界为展示范围轮廓；如果后续有大连边界 GeoJSON，可替换为真实边界。
- 光污染等级映射为教学演示估算，后续可按正式数据说明或论文阈值校准。

## World Atlas 数据处理建议

原始数据来自 GFZ 下载目录中的 `World_Atlas_2015.zip`。这个数据是全球尺度栅格，不能直接作为前端 WebGIS 图层使用，建议按以下流程处理：

1. 解压 `World_Atlas_2015.zip`，确认内部 GeoTIFF 的坐标系、NoData 和数值范围。
2. 准备大连范围边界，优先使用真实 `大连市.geojson` 或 `大连市.shp`；没有边界时先用大连 bbox：`120.73,38.56,122.55,39.75`。
3. 用 GDAL 裁剪大连范围：

```bash
gdalwarp -t_srs EPSG:4326 -te 120.73 38.56 122.55 39.75 -dstnodata -9999 -co COMPRESS=DEFLATE -co TILED=YES World_Atlas_2015.tif World_Atlas_2015_dalian.tif
```

如果使用真实边界裁剪：

```bash
gdalwarp -cutline dalian.geojson -crop_to_cutline -t_srs EPSG:4326 -dstnodata -9999 -co COMPRESS=DEFLATE -co TILED=YES World_Atlas_2015.tif World_Atlas_2015_dalian.tif
```

4. 检查结果：

```bash
gdalinfo -stats World_Atlas_2015_dalian.tif
```

确认范围只覆盖大连附近，NoData 不是极端浮点值，统计值正常。

5. 为了浏览器稳定显示，推荐再生成 Web 友好的可视化成果：

```bash
gdaldem color-relief World_Atlas_2015_dalian.tif light-color.txt World_Atlas_2015_dalian_color.tif -alpha
gdal_translate -of PNG World_Atlas_2015_dalian_color.tif public/data/light-pollution-dalian.png
```

同时保留一个小体量 GeoTIFF 或 JSON 网格用于点击查询。这样“显示图层”和“查询数值”分离，前端会比直接渲染 GeoTIFF 稳定很多。
