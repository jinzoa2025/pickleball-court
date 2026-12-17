import { useEffect, useState } from 'react'
import { Download, EllipsisVertical, Share, SquarePlus, Smartphone } from 'lucide-react'
import { Button, Sheet } from './ui'

interface BIP extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: BIP | null = null
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as BIP; dispatchEvent(new Event('ph-installable')) })
addEventListener('appinstalled', () => { deferred = null })

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
const ua = () => navigator.userAgent
const isIOS = () => /iphone|ipad|ipod/i.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isAndroid = () => /android/i.test(ua())
/** Apps like Messenger, Facebook and Instagram open links in their own small browser, which cannot install apps. */
const inAppBrowser = () => /FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|MicroMessenger|TikTok|Twitter/i.test(ua())
const iosSafari = () => isIOS() && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua()) && !inAppBrowser()

/** Whether this device can still install PickleHub, and the browser's own Install prompt when it offers one. */
export function useInstall() {
  const [can, setCan] = useState(!!deferred)
  const [done, setDone] = useState(isStandalone())
  useEffect(() => {
    const on = () => setCan(true), inst = () => { setDone(true); setCan(false) }
    addEventListener('ph-installable', on); addEventListener('appinstalled', inst)
    return () => { removeEventListener('ph-installable', on); removeEventListener('appinstalled', inst) }
  }, [])
  const prompt = async () => {
    if (!deferred) return
    await deferred.prompt()
    const r = await deferred.userChoice
    if (r.outcome === 'accepted') setDone(true)
    deferred = null; setCan(false)
  }
  return { done, can, prompt }
}

const Step = ({ n, children }: { n: number; children: React.ReactNode }) => (
  <li className="flex items-start gap-2.5"><span className="tnum flex size-6 shrink-0 items-center justify-center rounded-full bg-lime/12 text-xs font-bold text-lime">{n}</span><span className="pt-0.5">{children}</span></li>
)
const icon = (I: typeof Share, label?: string) => <I size={16} className="mx-0.5 inline align-[-3px] text-ink" aria-label={label} aria-hidden={!label} />

/** Install button where the browser offers one, and plain steps for each phone otherwise. */
export function InstallHelp() {
  const { done, can, prompt } = useInstall()
  if (done) return <p className="text-sm text-sub">PickleHub is installed on this device.</p>
  if (can) return <Button onClick={() => void prompt()}><Download size={18} aria-hidden />Install PickleHub</Button>
  if (inAppBrowser()) return (
    <ol className="space-y-2.5 text-sm text-sub">
      <Step n={1}>This page is open inside another app, like Messenger. That app cannot install PickleHub.</Step>
      <Step n={2}>Tap the menu {icon(EllipsisVertical)} at the top, then choose <b className="text-ink">Open in browser</b> {isIOS() ? <>or <b className="text-ink">Open in Safari</b></> : <>or <b className="text-ink">Open in Chrome</b></>}.</Step>
      <Step n={3}>Then open this same help again to install it.</Step>
    </ol>
  )
  if (isIOS()) return (<>
    {!iosSafari() && <p className="mb-2.5 text-sm text-sub">For the best result, open this page in <b className="text-ink">Safari</b>.</p>}
    <ol className="space-y-2.5 text-sm text-sub">
      <Step n={1}>Tap the Share button {icon(Share, 'Share')} at the bottom of Safari{!iosSafari() && ' (in Chrome it is at the top)'}.</Step>
      <Step n={2}>Scroll down and tap {icon(SquarePlus)}<b className="text-ink">Add to Home Screen</b>.</Step>
      <Step n={3}>Tap <b className="text-ink">Add</b>. PickleHub now opens from your home screen like an app.</Step>
    </ol>
  </>)
  if (isAndroid()) return (
    <ol className="space-y-2.5 text-sm text-sub">
      <Step n={1}>Open this page in <b className="text-ink">Chrome</b>.</Step>
      <Step n={2}>Tap the menu {icon(EllipsisVertical)} at the top right.</Step>
      <Step n={3}>Tap <b className="text-ink">Add to Home screen</b> or <b className="text-ink">Install app</b>, then tap <b className="text-ink">Install</b>.</Step>
    </ol>
  )
  return <p className="text-sm text-sub">In Chrome or Edge, click the install icon {icon(Download)} at the right end of the address bar, or open the browser menu and choose <b className="text-ink">Install PickleHub</b>.</p>
}

/** A small "Install app" button that opens the steps. It hides once PickleHub is installed. */
export function InstallEntry({ variant }: { variant: 'icon' | 'nav' | 'card' }) {
  const { done, can, prompt } = useInstall()
  const [open, setOpen] = useState(false)
  if (done) return null
  const go = () => (can ? void prompt() : setOpen(true))
  const sheet = <Sheet open={open} onClose={() => setOpen(false)} title="Install the app"><p className="mb-3 text-sm text-sub">Put PickleHub on your home screen. It opens full screen, like any other app.</p><InstallHelp /></Sheet>
  if (variant === 'icon') return <><button type="button" onClick={go} aria-label="Install the app" className="flex size-11 items-center justify-center rounded-full text-sub hover:text-ink"><Download size={20} /></button>{sheet}</>
  if (variant === 'nav') return <><button type="button" onClick={go} className="flex min-h-11 items-center gap-3 rounded-[var(--radius-btn)] px-3 text-left text-[0.9375rem] font-medium text-sub hover:bg-ink/5 hover:text-ink"><Download size={19} aria-hidden />Install app</button>{sheet}</>
  return <><button type="button" onClick={go} className="card flex w-full items-center gap-3 p-4 text-left transition hover:border-lime/50">
    <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-lime/12 text-lime"><Smartphone size={21} /></span>
    <span className="min-w-0 flex-1"><span className="block font-semibold">Install the app</span><span className="block text-sm text-sub">Open PickleHub from your home screen</span></span>
    <Download size={18} className="text-lime" aria-hidden /></button>{sheet}</>
}
