import { useEffect, useState } from 'react'
import { Download, Share, SquarePlus } from 'lucide-react'
import { Button } from './ui'

interface BIP extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: BIP | null = null
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as BIP; dispatchEvent(new Event('ph-installable')) })

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** Install button where the browser supports it, and the Share → Add to Home Screen steps on iPhone and iPad. */
export function InstallHelp() {
  const [can, setCan] = useState(!!deferred)
  const [done, setDone] = useState(isStandalone())
  useEffect(() => {
    const on = () => setCan(true), inst = () => setDone(true)
    addEventListener('ph-installable', on); addEventListener('appinstalled', inst)
    return () => { removeEventListener('ph-installable', on); removeEventListener('appinstalled', inst) }
  }, [])
  if (done) return <p className="text-sm text-sub">PickleHub is installed on this device.</p>
  if (can) return (
    <Button onClick={async () => { await deferred?.prompt(); const r = await deferred?.userChoice; if (r?.outcome === 'accepted') setDone(true); deferred = null; setCan(false) }}>
      <Download size={18} aria-hidden />Install PickleHub
    </Button>
  )
  if (isIOS()) return (
    <ol className="space-y-2 text-sm text-sub">
      <li className="flex items-center gap-2"><span className="tnum text-lime">1.</span>Open this page in Safari and tap <Share size={16} className="text-ink" aria-label="Share" /></li>
      <li className="flex items-center gap-2"><span className="tnum text-lime">2.</span>Choose <SquarePlus size={16} className="text-ink" aria-hidden /> <b className="text-ink">Add to Home Screen</b></li>
      <li className="flex items-center gap-2"><span className="tnum text-lime">3.</span>Tap <b className="text-ink">Add</b>. PickleHub opens full screen like an app.</li>
    </ol>
  )
  return <p className="text-sm text-sub">Open the browser menu and choose <b className="text-ink">Install app</b> or <b className="text-ink">Add to Home screen</b>.</p>
}
