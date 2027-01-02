// Where the sun is, from NOAA's solar equations. Good to a minute or so, which is finer than any garden horizon.

export const PLACE = { name: 'Wavre', lat: 50.717, lon: 4.601, zone: 'Europe/Brussels' } as const

const RAD = Math.PI / 180
const DAY = 86_400_000
/** At sunrise the top edge of the sun shows, and the air bends it up a little more. */
export const HORIZON = -0.833

export interface SunSpot { /** Degrees above the horizon. */ altitude: number; /** Degrees clockwise from north. */ azimuth: number }

/** The sun's declination in degrees and the equation of time in minutes. */
function orbit(at: number) {
  const t = (at / DAY + 2440587.5 - 2451545) / 36525
  const mean = 280.46646 + t * (36000.76983 + t * 0.0003032)
  const anomaly = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * RAD
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
  const centre = Math.sin(anomaly) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * anomaly) * (0.019993 - 0.000101 * t) + Math.sin(3 * anomaly) * 0.000289
  const node = (125.04 - 1934.136 * t) * RAD
  const long = (mean + centre - 0.00569 - 0.00478 * Math.sin(node)) * RAD
  const tilt = (23.439291 - 0.0130042 * t + 0.00256 * Math.cos(node)) * RAD
  const y = Math.tan(tilt / 2) ** 2
  const l = mean * RAD
  const time = 4 / RAD * (y * Math.sin(2 * l) - 2 * e * Math.sin(anomaly) + 4 * e * y * Math.sin(anomaly) * Math.cos(2 * l)
    - 0.5 * y * y * Math.sin(4 * l) - 1.25 * e * e * Math.sin(2 * anomaly))
  return { declination: Math.asin(Math.sin(tilt) * Math.sin(long)) / RAD, time }
}

export function sunAt(at: number): SunSpot {
  const { declination, time } = orbit(at)
  const utc = (at / 60_000) % 1440
  const hour = ((((utc + time + 4 * PLACE.lon) / 4 - 180 + 540) % 360) - 180) * RAD
  const lat = PLACE.lat * RAD
  const dec = declination * RAD
  const altitude = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hour))
  const azimuth = Math.atan2(Math.sin(hour), Math.cos(hour) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) / RAD + 180
  return { altitude: altitude / RAD, azimuth: (azimuth + 360) % 360 }
}

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: PLACE.zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })

/** Minutes the clock in the garden is ahead of UTC on this day, summer time included. */
function ahead(year: number, day: number) {
  const [h, m] = clock.format(Date.UTC(year, 0, day, 12)).split(':').map(Number) as [number, number]
  return h * 60 + m - 720
}

/** The moment the garden's clock shows this many minutes after midnight, on this day of the year (1 is 1 January). */
export const moment = (year: number, day: number, minutes: number) => Date.UTC(year, 0, day) + (minutes - ahead(year, day)) * 60_000

export const daysIn = (year: number) => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY

/** Sunrise and sunset in minutes after midnight on the garden's clock. */
export function daylight(year: number, day: number): { rise: number; set: number; length: number } {
  const lat = PLACE.lat * RAD
  const find = (side: -1 | 1) => {
    let minutes = 720
    // The sun moves a little during the day, so look again at the time just found.
    for (let i = 0; i < 4; i++) {
      const { declination, time } = orbit(moment(year, day, minutes))
      const dec = declination * RAD
      const half = Math.acos((Math.sin(HORIZON * RAD) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec))) / RAD
      minutes = 720 - 4 * PLACE.lon - time + side * 4 * half + ahead(year, day)
    }
    return minutes
  }
  const rise = find(-1)
  const set = find(1)
  return { rise, set, length: set - rise }
}

/** Direction towards the sun on the plan: x right, y down the page, z up. North is given in degrees clockwise from the top of the plan. */
export function sunDirection({ altitude, azimuth }: SunSpot, north: number) {
  const a = (azimuth + north) * RAD
  const flat = Math.cos(altitude * RAD)
  return { x: Math.sin(a) * flat, y: -Math.cos(a) * flat, z: Math.sin(altitude * RAD) }
}

const WINDS = ['North', 'North-east', 'East', 'South-east', 'South', 'South-west', 'West', 'North-west'] as const
export const wind = (azimuth: number) => WINDS[Math.round((((azimuth % 360) + 360) % 360) / 45) % 8]!
