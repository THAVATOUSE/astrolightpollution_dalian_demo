const DEG = Math.PI / 180
const RAD = 180 / Math.PI

export function getAstronomyTimes(dateInput, latitude, longitude) {
  const date = new Date(`${dateInput}T12:00:00`)
  const day = Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000 + 2440587.5 - 2451545,
  )

  const lw = -longitude * DEG
  const phi = latitude * DEG
  const n = Math.round(day - 0.0009 - lw / (2 * Math.PI))
  const ds = 0.0009 + (lw / (2 * Math.PI)) + n
  const m = solarMeanAnomaly(ds)
  const l = eclipticLongitude(m)
  const dec = declination(l)
  const jNoon = 2451545 + ds + 0.0053 * Math.sin(m) - 0.0069 * Math.sin(2 * l)

  return {
    astronomicalDawn: formatSolarTime(julianToDate(jNoon - hourAngle(-18 * DEG, phi, dec) / (2 * Math.PI))),
    sunrise: formatSolarTime(julianToDate(jNoon - hourAngle(-0.833 * DEG, phi, dec) / (2 * Math.PI))),
    sunset: formatSolarTime(julianToDate(jNoon + hourAngle(-0.833 * DEG, phi, dec) / (2 * Math.PI))),
    astronomicalDusk: formatSolarTime(julianToDate(jNoon + hourAngle(-18 * DEG, phi, dec) / (2 * Math.PI))),
    solarNoon: formatSolarTime(julianToDate(jNoon)),
  }
}

function solarMeanAnomaly(day) {
  return DEG * (357.5291 + 0.98560028 * day)
}

function eclipticLongitude(meanAnomaly) {
  const c = DEG * (1.9148 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly) + 0.0003 * Math.sin(3 * meanAnomaly))
  const p = DEG * 102.9372
  return meanAnomaly + c + p + Math.PI
}

function declination(lon) {
  return Math.asin(Math.sin(lon) * Math.sin(DEG * 23.4397))
}

function hourAngle(height, phi, dec) {
  const value = (Math.sin(height) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec))
  if (value <= -1) return Math.PI
  if (value >= 1) return 0
  return Math.acos(value)
}

function julianToDate(julian) {
  return new Date((julian + 0.5 - 2440588) * 86400000)
}

function formatSolarTime(date) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function daylightLength(times) {
  const start = parseTime(times.sunrise)
  const end = parseTime(times.sunset)
  const minutes = Math.max(0, end - start)
  return formatDuration(minutes)
}

export function nightLength(times, nextTimes = times) {
  const start = parseTime(times.astronomicalDusk)
  const end = parseTime(nextTimes.astronomicalDawn) + 24 * 60
  const minutes = Math.max(0, end - start)
  return formatDuration(minutes)
}

function formatDuration(minutes) {
  return `${Math.floor(minutes / 60)}小时${minutes % 60}分`
}

function parseTime(text) {
  const [h, m] = text.split(':').map(Number)
  return h * 60 + m
}
