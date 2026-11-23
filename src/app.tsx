import { lazy, Suspense } from 'preact/compat'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { Ctx, type App as AppCtx } from './ctx'
import { ITEMS } from './data/load'
import { matchVisited } from './lib/geo'
import { ASK_EVENT } from './lib/askbus'
import { groupCustom, useCustom } from './lib/custom'
import { useBases } from './lib/base'
import { ownerName, setLens, tripOf, useLens } from './lib/lens'
import { groupOverrides, lensOverrides, useOverrides } from './lib/overrides'
import { useAccess } from './lib/sync'
import { planFor } from './lib/together'
import { currentDay } from './lib/time'
import { cachedForecast, useWeather } from './lib/weather'
import { useNow, useRoute, useSetPref, useWide, WIDE } from './store'
import { ItemSheet } from './components/ItemSheet'
import { TabBar } from './components/TabBar'
import { Toasts } from './components/Toast'
import { DayView } from './views/DayView'
import { DaysView } from './views/DaysView'
import { ExploreView } from './views/ExploreView'
import { NearbyView } from './views/NearbyView'
import { PreTrip } from './views/PreTrip'
import { ChatView } from './views/ChatView'
import { KitView } from './views/KitView'
import { UpdateBanner } from './components/UpdateBanner'
import { DAYS, TRIP } from './data/trip'

// MapLibre is the heaviest dependency, so the map loads only when you open it; the assistant and
// the 2022 history are also only fetched when used.
const MapView = lazy(() => import('./views/MapView'))
const AskView = lazy(() => import('./views/AskView'))
const BeenView = lazy(() => import('./views/BeenView').then((m) => ({ default: m.BeenView })))

const DOCK = 'ask-dock'
const readDock = () => { try { return localStorage.getItem(DOCK) === '1' } catch { return false } }

export function App() {
  const route = useRoute()
  const { user, canEdit } = useAccess()
  // Whose plan is on screen (lib/lens.ts); it has already pointed DAYS and FLIGHTS at their trip.
  const lens = useLens()
  const now = useNow()
  const wide = useWide()
  const [starred, toggleStar] = useSetPref('starred')
  const [done, toggleDone] = useSetPref('done')
  const [sheet, setSheet] = useState<string | null>(null)
  // "Been 2022" badges fill in once the history chunk arrives (a few ms, cached offline).
  const [visitedOn, setVisitedOn] = useState<Map<string, string[]>>(() => new Map())
  const custom = useCustom()
  const items = useMemo(() => (custom.length ? [...ITEMS, ...custom] : ITEMS), [custom])
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  useEffect(() => { import('./data/history').then((h) => setVisitedOn(matchVisited(ITEMS, h.POINTS))) }, [])

  // Laptops can keep the assistant open beside any view.
  const [dockOpen, setDockOpen] = useState(readDock)
  const setDock = (open: boolean) => { try { localStorage.setItem(DOCK, open ? '1' : '0') } catch { /* private mode */ } setDockOpen(open) }
  const docked = dockOpen && wide && route.view !== 'ask'
  useEffect(() => {
    const onAsk = () => (matchMedia(WIDE).matches && location.hash !== '#/ask' ? setDock(true) : (location.hash = '#/ask'))
    addEventListener(ASK_EVENT, onAsk)
    return () => removeEventListener(ASK_EVENT, onAsk)
  }, [])

  const trip = TRIP
  const weather = useWeather(now, trip.days)
  const overrides = useOverrides() // changes with every edit to the group's layer or the lens's own
  const [bases] = useBases()
  // A friend's plan is the group's on the days they share with it (lib/together.ts), so the group
  // plan is planned too, on its own trip and ideas.
  const plans = useMemo(() => {
    const g = tripOf(ownerName())
    const group = { trip: g, ov: groupOverrides(), items: lens.group ? items : [...ITEMS, ...groupCustom()], weather: g === trip ? weather : cachedForecast(g.days) }
    return planFor({ starred, done }, bases, group, lens.group ? undefined : { trip, items, weather, mine: lensOverrides() })
  }, [items, starred, done, weather, overrides, bases, trip, lens])

  // The sheet is a history entry so the iPhone back swipe / Android back closes it.
  useEffect(() => {
    const onPop = () => setSheet(null)
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])
  const openItem = (id: string) => { history.pushState({ sheet: id }, ''); setSheet(id) }
  const closeSheet = () => (history.state?.sheet ? history.back() : setSheet(null))
  // Already on the map: just fly there. Elsewhere: step out of the sheet's history entry first,
  // then navigate, so Back doesn't land on a dead entry.
  const showOnMap = (id: string) => {
    if (route.view === 'map') { dispatchEvent(new CustomEvent('trip:focus', { detail: id })); closeSheet(); return }
    const go = () => { location.hash = `#/map?focus=${encodeURIComponent(id)}` }
    if (history.state?.sheet) { addEventListener('popstate', go, { once: true }); history.back() } else { setSheet(null); go() }
  }

  useEffect(() => {
    if (route.view !== 'item' || !route.arg) return
    history.replaceState(null, '', '#/')
    dispatchEvent(new HashChangeEvent('hashchange'))
    if (byId.has(route.arg)) openItem(route.arg)
  }, [route.view, route.arg])

  const ctx: AppCtx = { items, byId, plans, weather, visitedOn, starred, done, toggleStar, toggleDone, openItem, now, user, canEdit,
    wide, docked, setDock, lens, setLens, planEditable: lens.mine }
  const today = currentDay(now)

  let view
  switch (route.view) {
    case 'day': view = <DayView key={route.arg} date={route.arg ?? DAYS[0].date} />; break
    case 'days': view = <DaysView />; break
    case 'explore': view = <ExploreView params={route.params} />; break
    case 'been': view = <Suspense fallback={<div class="loading">Loading…</div>}><BeenView params={route.params} /></Suspense>; break
    case 'nearby': view = <NearbyView />; break
    case 'kit': view = <KitView />; break
    case 'chat': view = <ChatView />; break
    case 'ask': view = <Suspense fallback={<div class="loading">Loading…</div>}><AskView /></Suspense>; break
    case 'map': view = <Suspense fallback={<div class="loading">Loading map…</div>}><MapView key={route.params.toString()} params={route.params} /></Suspense>; break
    default: view = today ? <DayView key={'live' + today.day.date} date={today.day.date} live /> : <PreTrip />
  }

  return (
    <Ctx.Provider value={ctx}>
      <div class={docked ? 'shell docked' : 'shell'}>
        <main class={route.view === 'map' ? 'main main-map' : 'main'}>{view}</main>
        <TabBar route={route} />
        {docked && <aside class="dock" aria-label="Assistant"><Suspense fallback={<div class="loading">Loading…</div>}><AskView docked /></Suspense></aside>}
      </div>
      {sheet && byId.has(sheet) && <ItemSheet item={byId.get(sheet)!} onClose={closeSheet} onShowOnMap={showOnMap} />}
      <Toasts />
      <UpdateBanner />
    </Ctx.Provider>
  )
}
