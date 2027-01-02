import { expect, test } from 'vitest'
import { daylight, daysIn, moment, sunAt, sunDirection, wind } from '../src/sun.ts'

const dayOf = (month: number, day: number) => Math.round((Date.UTC(2027, month - 1, day) - Date.UTC(2027, 0, 1)) / 86_400_000) + 1

// From the Astral library for Wavre, 2027: sunrise, sunset, then [minutes, altitude, azimuth]. Includes both clock changes.
const REFERENCE: [number, number, number, number, [number, number, number][]][] = [
  [1, 2, 523.7, 1007.5, [[540, 1.24, 129.92], [720, 15.69, 169.12], [960, 4.85, 223.91]]],
  [2, 28, 448.8, 1100.3, [[540, 12.67, 120.02], [720, 30.16, 164.45], [960, 19.0, 229.42]]],
  [3, 20, 405.4, 1133.8, [[540, 19.84, 116.56], [720, 38.07, 164.33], [960, 25.13, 234.82]]],
  [3, 28, 447.6, 1206.8, [[540, 13.78, 102.52], [720, 37.24, 145.72], [960, 34.7, 221.87]]],
  [6, 21, 328.8, 1317.9, [[540, 29.91, 88.77], [720, 56.17, 134.09], [960, 52.05, 236.89]]],
  [8, 15, 389.1, 1262.1, [[540, 22.51, 95.18], [720, 47.51, 140.08], [960, 44.41, 228.5]]],
  [9, 23, 449.1, 1178.0, [[540, 13.38, 106.94], [720, 35.43, 150.67], [960, 30.48, 223.63]]],
  [10, 31, 451.0, 1038.6, [[540, 11.3, 129.47], [720, 24.94, 173.27], [960, 10.02, 232.53]]],
  [12, 21, 521.1, 998.0, [[540, 1.52, 131.36], [720, 15.33, 170.6], [960, 3.72, 224.86]]],
]

test.each(REFERENCE)('sun on %i/%i matches an independent source', (month, day, rise, set, spots) => {
  const light = daylight(2027, dayOf(month, day))
  expect(Math.abs(light.rise - rise)).toBeLessThan(1.5)
  expect(Math.abs(light.set - set)).toBeLessThan(1.5)
  expect(light.length).toBeCloseTo(light.set - light.rise)
  for (const [minutes, altitude, azimuth] of spots) {
    const sun = sunAt(moment(2027, dayOf(month, day), minutes))
    expect(Math.abs(sun.altitude - altitude)).toBeLessThan(0.1)
    expect(Math.abs(sun.azimuth - azimuth)).toBeLessThan(0.1)
  }
})

test('every day of a normal and a leap year has a sunrise before its sunset', () => {
  for (const year of [2027, 2028]) for (let day = 1; day <= daysIn(year); day++) {
    const { rise, set } = daylight(year, day)
    expect(rise).toBeGreaterThan(300)
    expect(set).toBeLessThan(1335)
    expect(sunAt(moment(year, day, rise)).altitude).toBeCloseTo(-0.833, 1)
  }
  expect([daysIn(2027), daysIn(2028)]).toEqual([365, 366])
})

test('the sun stands on the right side of the plan', () => {
  const south = { altitude: 0, azimuth: 180 }
  // North at the top: the southern sun is at the bottom. North on the right: it is on the left.
  expect(sunDirection(south, 0).y).toBeCloseTo(1)
  expect(sunDirection(south, 90).x).toBeCloseTo(-1)
  expect(sunDirection({ altitude: 90, azimuth: 0 }, 0).z).toBeCloseTo(1)
  expect([wind(0), wind(359), wind(134), wind(237)]).toEqual(['North', 'North', 'South-east', 'South-west'])
})
