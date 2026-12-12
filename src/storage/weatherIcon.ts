import type { WeatherSnapshot } from './weather'

type IconName =
  | 'clear-day' | 'clear-night' | 'cloudy' | 'overcast' | 'overcast-night'
  | 'partly-cloudy-day' | 'partly-cloudy-night'
  | 'partly-cloudy-day-rain' | 'partly-cloudy-night-rain' | 'rain' | 'overcast-rain'
  | 'drizzle' | 'fog' | 'haze' | 'dust' | 'snow' | 'sleet'
  | 'thunderstorms-rain' | 'thunderstorms-hail' | 'not-available'
  | 'thermometer-warmer' | 'thermometer-colder'

const wmoIcons: Readonly<Partial<Record<number, IconName>>> = {
  3: 'overcast',
  45: 'fog', 48: 'fog',
  51: 'drizzle', 53: 'drizzle', 55: 'drizzle', 56: 'sleet', 57: 'sleet',
  61: 'rain', 63: 'rain', 65: 'overcast-rain', 66: 'sleet', 67: 'sleet',
  71: 'snow', 73: 'snow', 75: 'snow', 77: 'snow', 85: 'snow', 86: 'snow',
  82: 'overcast-rain',
  95: 'thunderstorms-rain', 96: 'thunderstorms-hail', 97: 'thunderstorms-rain', 99: 'thunderstorms-hail',
}

const qweatherIcons: Readonly<Partial<Record<number, IconName>>> = {
  100: 'clear-day', 101: 'cloudy', 102: 'partly-cloudy-day', 103: 'partly-cloudy-day',
  104: 'overcast', 150: 'clear-night', 151: 'overcast-night', 152: 'partly-cloudy-night', 153: 'partly-cloudy-night',
  300: 'partly-cloudy-day-rain', 301: 'overcast-rain',
  302: 'thunderstorms-rain', 303: 'thunderstorms-rain', 304: 'thunderstorms-hail',
  307: 'overcast-rain', 308: 'overcast-rain', 309: 'drizzle',
  310: 'overcast-rain', 311: 'overcast-rain', 312: 'overcast-rain', 313: 'sleet',
  315: 'overcast-rain', 316: 'overcast-rain', 317: 'overcast-rain', 318: 'overcast-rain',
  350: 'partly-cloudy-night-rain', 351: 'overcast-rain',
  404: 'sleet', 405: 'sleet', 406: 'sleet', 456: 'sleet',
  500: 'fog', 501: 'fog', 502: 'haze', 503: 'dust', 504: 'dust',
  507: 'dust', 508: 'dust', 509: 'fog', 510: 'fog', 511: 'haze', 512: 'haze',
  513: 'haze', 514: 'fog', 515: 'fog', 900: 'thermometer-warmer', 901: 'thermometer-colder',
}

const legacyIcons: ReadonlyArray<readonly [RegExp, IconName]> = [
  [/冰雹/, 'thunderstorms-hail'],
  [/雷/, 'thunderstorms-rain'],
  [/雨夹雪|雨雪|冻雨/, 'sleet'],
  [/雪/, 'snow'],
  [/毛毛雨/, 'drizzle'],
  [/大雨|暴雨|大阵雨/, 'overcast-rain'],
  [/阵雨/, 'partly-cloudy-day-rain'],
  [/雨/, 'rain'],
  [/雾/, 'fog'],
  [/霾/, 'haze'],
  [/沙|浮尘/, 'dust'],
  [/阴/, 'overcast'],
  [/晴间多云|少云/, 'partly-cloudy-day'],
  [/多云/, 'cloudy'],
  [/晴/, 'clear-day'],
]

export function getWeatherIcon(snapshot: Pick<WeatherSnapshot, 'weatherCode' | 'isDay' | 'source' | 'condition'> | null): IconName {
  if (!snapshot) return 'not-available'
  const { weatherCode: code, isDay, source, condition } = snapshot
  if (typeof code === 'number') {
    if (source === 'qweather') {
      const icon = qweatherIcons[code]
      if (icon) return icon
      if (code >= 300 && code <= 399) return 'rain'
      if (code >= 400 && code <= 499) return 'snow'
    }
    if (source === 'open-meteo') {
      const night = isDay === false
      if (code === 0) return night ? 'clear-night' : 'clear-day'
      if (code === 1 || code === 2) return night ? 'partly-cloudy-night' : 'partly-cloudy-day'
      if (code === 80 || code === 81) return night ? 'partly-cloudy-night-rain' : 'partly-cloudy-day-rain'
      return wmoIcons[code] ?? 'not-available'
    }
  }

  // Cached snapshots from older versions only had a localized label.
  return legacyIcons.find(([pattern]) => pattern.test(condition))?.[1] ?? 'not-available'
}
