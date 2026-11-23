import { useMemo, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { DAYS } from '../data/trip'
import { briefFor, toF, wxLabel } from '../lib/weather'
import { Icon } from './Icon'
import '../styles/wx.css'

/** Icon name for an Open-Meteo weather code (same buckets as wxLabel). */
export function wxIcon(code: number): string {
  if (code === 0) return 'sun'
  if (code <= 2) return 'cloudsun'
  if (code === 45 || code === 48) return 'fog'
  if (code >= 95) return 'storm'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  if (code >= 51) return 'rain'
  return 'cloud'
}

const STALE_MS = 7 * 3600 * 1000 // the forecast is refreshed every 6 hours, so this is a refresh missed

/** "Forecast 9 h old" once the saved forecast is over 7 hours old (offline for a while), else null. */
export function forecastAge(savedAt: number | undefined, nowMs: number): string | null {
  if (!savedAt || nowMs - savedAt < STALE_MS) return null
  const h = Math.floor((nowMs - savedAt) / 3600000)
  return h < 48 ? `Forecast ${h} h old` : `Forecast ${Math.floor(h / 24)} days old`
}

// lib/weather.ts keeps each city's forecast in localStorage with the time it was fetched.
const savedAt = (date: string): number | undefined => {
  const city = DAYS.find((d) => d.date === date)?.city
  try { return JSON.parse(localStorage.getItem('wx:' + city) ?? 'null')?.at } catch { return undefined }
}

/** The server's few sentences about the days ahead: two lines until tapped. */
function WxBrief({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <button type="button" class={open ? 'wx-brief open' : 'wx-brief'} aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="sparkle" size={14} /><span>{text}</span>
    </button>
  )
}

/** Forecast for a trip day; renders nothing until the date is within forecast range. `long` adds the brief. */
export function WxChip({ date, long = false }: { date: string; long?: boolean }) {
  const { weather, now } = useApp()
  const w = weather.get(date)
  // Real clock on purpose: the cache time is real even when ?now= simulates a trip day. The hour from `now`
  // re-checks it while offline, when `w` never changes.
  const age = useMemo(() => (long ? forecastAge(savedAt(date), Date.now()) : null), [w, long, Math.floor(now.getTime() / 3600000)])
  const brief = useMemo(() => (long ? briefFor(date) : null), [w, long, date])
  if (!w) return null
  return (
    <>
      <span class={w.pop >= 60 ? 'wx wet' : 'wx'} title={`${wxLabel(w.code)}, ${toF(w.tmax)}°F / ${toF(w.tmin)}°F, ${w.pop}% chance of rain`}>
        <Icon name={wxIcon(w.code)} size={long ? 16 : 14} />
        {long && <>{wxLabel(w.code)} · </>}
        <span class="num">{toF(w.tmax)}°/{toF(w.tmin)}°F</span>
        <span>· {w.pop}%{long && ' rain'}</span>
        {age && <span class="wx-age">· {age}</span>}
      </span>
      {brief && <WxBrief text={brief} />}
    </>
  )
}
