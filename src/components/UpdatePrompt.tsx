import { useCallback, useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { RefreshCw } from 'lucide-react'
import { Button } from './ui'

/** Shows a small bar when a new version of the app is ready, so a game in progress is never reloaded by surprise. It also updates by itself the next time the app goes to the background. */
export function UpdatePrompt() {
  const { needRefresh: [need, setNeed], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, r) { if (r) setInterval(() => void r.update(), 30 * 60_000) },
  })
  const [busy, setBusy] = useState(false)
  // Ask the waiting version to take over, then reload. If the browser never says it took over, reload anyway, so a tap on Update always works.
  const update = useCallback(async () => {
    setBusy(true)
    let gone = false
    const reload = () => { if (!gone) { gone = true; location.reload() } }
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null
    sw?.addEventListener('controllerchange', reload, { once: true })
    try {
      const reg = await sw?.getRegistration()
      if (reg?.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' })
      else void updateServiceWorker(true)
    } catch { /* fall through to the reload below */ }
    setTimeout(reload, 2500)
  }, [updateServiceWorker])
  // when the app is in the background, update quietly so nobody stays on an old version; a game on screen is never reloaded
  useEffect(() => {
    if (!need) return
    const go = () => { if (document.hidden) void update() }
    go()
    document.addEventListener('visibilitychange', go)
    return () => document.removeEventListener('visibilitychange', go)
  }, [need, update])
  if (!need) return null
  return (
    <div className="fixed inset-x-3 bottom-[calc(72px+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center gap-3 rounded-[var(--radius-card)] border border-lime/40 bg-elev px-4 py-3 shadow-lg lg:bottom-5">
      <RefreshCw size={18} className="text-lime" aria-hidden />
      <span className="flex-1 text-sm">A new version of PickleHub is ready.</span>
      <Button size="sm" variant="ghost" onClick={() => setNeed(false)}>Later</Button>
      <Button size="sm" busy={busy} onClick={() => void update()}>Update</Button>
    </div>
  )
}
