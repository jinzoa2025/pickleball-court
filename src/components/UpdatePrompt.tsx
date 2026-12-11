import { useRegisterSW } from 'virtual:pwa-register/react'
import { RefreshCw } from 'lucide-react'
import { Button } from './ui'

/** Shows a small bar when a new version of the app is ready, so a game in progress is never reloaded by surprise. */
export function UpdatePrompt() {
  const { needRefresh: [need, setNeed], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, r) { if (r) setInterval(() => void r.update(), 30 * 60_000) },
  })
  if (!need) return null
  return (
    <div className="fixed inset-x-3 bottom-[calc(72px+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center gap-3 rounded-[8px] border border-lime/40 bg-elev px-4 py-3 shadow-lg lg:bottom-5">
      <RefreshCw size={18} className="text-lime" aria-hidden />
      <span className="flex-1 text-sm">A new version of PickleHub is ready.</span>
      <Button size="sm" variant="ghost" onClick={() => setNeed(false)}>Later</Button>
      <Button size="sm" onClick={() => void updateServiceWorker(true)}>Update</Button>
    </div>
  )
}
