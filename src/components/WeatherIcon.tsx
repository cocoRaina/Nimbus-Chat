import { getWeatherIcon } from '../storage/weatherIcon'
import type { WeatherSnapshot } from '../storage/weather'

const animatedIcons = import.meta.glob<string>('../assets/weather/animated/*.svg', {
  eager: true, query: '?url&no-inline', import: 'default',
})
const staticIcons = import.meta.glob<string>('../assets/weather/static/*.svg', {
  eager: true, query: '?url&no-inline', import: 'default',
})

export default function WeatherIcon({ weather }: { weather: WeatherSnapshot | null }) {
  const icon = getWeatherIcon(weather)
  const still = staticIcons[`../assets/weather/static/${icon}.svg`]
  const animated = animatedIcons[`../assets/weather/animated/${icon}.svg`]
  const noFx = document.documentElement.classList.contains('no-fx')

  return (
    <picture className="home-weather-icon" aria-hidden="true">
      <source media="(prefers-reduced-motion: reduce)" srcSet={still} />
      <img src={noFx ? still : animated} alt="" width={48} height={48} />
    </picture>
  )
}
