import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Copy, FlaskConical, Plus, QrCode, Search, UserRound } from 'lucide-react'
import { CourtScene } from '@/components/Court3DLazy'
import { GamesBoard } from './GamesBoard'
import { useMember } from '@/lib/member'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/session'
import { Button, Field, Input, Logo, Sheet } from '@/components/ui'
import { InstallHelp } from '@/components/Install'
import { useToast } from '@/components/Toast'

export function WelcomePage() {
  const { signIn } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<'code' | 'demo' | null>(null)
  const [setup, setSetup] = useState(false)
  const { member } = useMember()

  const go = async (e?: React.FormEvent) => {
    e?.preventDefault(); setErr(null); setBusy('code')
    try { await signIn('cloud', code); nav('/play') } catch (x) { setErr(x instanceof Error ? x.message : 'Could not sign in.') } finally { setBusy(null) }
  }
  const demo = async () => {
    setBusy('demo')
    try {
      const { startDemo } = await import('@/demo/backend')
      await signIn('demo', await startDemo()); nav('/play')
    } catch (x) { toast.show(x instanceof Error ? x.message : 'The demo could not start on this device.', 'error') } finally { setBusy(null) }
  }

  return (
    <div className="relative min-h-dvh overflow-hidden">
      <CourtScene className="absolute inset-x-0 top-0 h-[46dvh] w-full lg:left-auto lg:right-0 lg:h-full lg:w-[62%]" imgClass="object-[70%_center]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[46dvh] bg-gradient-to-b from-bg/20 via-bg/30 to-bg lg:h-full lg:bg-gradient-to-r lg:from-bg lg:via-bg/80 lg:to-bg/0" />
      <header className="safe-t fixed inset-x-0 top-0 z-40 border-b border-line/70 bg-bg/75 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2.5 px-5 lg:px-[8vw]">
          <Link to="/" className="flex items-center gap-2.5" aria-label="PickleHub home"><Logo size={34} /><span className="display text-[1.375rem]">PickleHub</span></Link>
          <span className="flex-1" />
          <Link to="/find" className="flex min-h-11 items-center gap-1.5 rounded-[var(--radius-btn)] px-2 text-sm text-sub hover:text-ink" aria-label="Find clubs"><Search size={17} aria-hidden /><span className="hidden sm:inline">Find clubs</span></Link>
          <Link to="/me" className="flex min-h-11 items-center gap-1.5 rounded-[var(--radius-btn)] px-2 text-sm text-sub hover:text-ink" aria-label={member ? 'My profile' : 'Player sign in'}><UserRound size={17} aria-hidden /><span className="hidden sm:inline">{member ? 'Me' : 'Sign in'}</span></Link>
        </div>
      </header>
      <main className="safe-t relative mx-auto flex min-h-dvh max-w-md flex-col px-5 pb-8 lg:ml-[8vw] lg:max-w-[440px] lg:justify-center">
        <div className="h-16" aria-hidden />
        <div className="rise-in mt-[18dvh] lg:mt-10">
          <div className="flex items-center gap-2"><span className="live-dot size-1.5 rounded-full bg-lime" /><span className="eyebrow">Ranked arena · Live</span></div>
          <h1 className="display mt-2 text-[4rem] lg:text-[5.25rem]">Game on.</h1>
          <p className="mt-1 text-[1.0625rem] text-sub">Every point counts. Fair queues, live scores and rankings for your club.</p>
        </div>

        <div className="rise-in-2 mt-7 grid grid-cols-2 gap-2">
          <Link to="/find"><Button size="lg" className="w-full"><Search size={18} />Find a club</Button></Link>
          <Link to="/me"><Button size="lg" variant="secondary" className="w-full"><UserRound size={18} />{member ? 'My profile' : 'Player sign in'}</Button></Link>
        </div>
        <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-xs text-mute"><QrCode size={13} aria-hidden />At the courts? Scan the club's check-in QR code with your camera.</p>

        <div className="rise-in-3 mt-6"><GamesBoard /></div>

        <form onSubmit={go} className="card mt-6 space-y-3 p-4">
          <Field label="Club access code" error={err ?? undefined}>
            <Input value={code} onChange={e => { setCode(e.target.value.toUpperCase()); setErr(null) }} placeholder="PH-XXXX-XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="tnum tracking-wider" />
          </Field>
          <Button type="submit" size="lg" className="w-full" busy={busy === 'code'} disabled={code.replace(/[^A-Z0-9]/gi, '').length < 12}>Enter club<ArrowRight size={18} /></Button>
        </form>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="secondary" busy={busy === 'demo'} onClick={demo}><FlaskConical size={17} />Try the demo</Button>
          <Button variant="secondary" onClick={() => setSetup(true)}><Plus size={17} />New club</Button>
        </div>
        <p className="mt-2 text-center text-xs text-mute">The demo runs only on this device with sample players.</p>
        <div className="mt-8"><InstallHelp /></div>
      </main>
      <SetupSheet open={setup} onClose={() => setSetup(false)} onSignedIn={() => nav('/play')} />
    </div>
  )
}

function SetupSheet({ open, onClose, onSignedIn }: { open: boolean; onClose: () => void; onSignedIn: () => void }) {
  const { signIn } = useAuth()
  const toast = useToast()
  const [website, setWebsite] = useState('')
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [owner, setOwner] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  const slugOf = (v: string) => v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)

  const create = async () => {
    setBusy(true); setErr(null)
    try {
      const r = await api<{ owner_code: string }>('cloud', 'POST', '/api/setup', { website, name: name.trim(), slug, owner_label: owner.trim() || 'Owner', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      setMade(r.owner_code)
    } catch (x) { setErr(x instanceof Error ? x.message : 'Could not create the club.') } finally { setBusy(false) }
  }
  if (made) return (
    <Sheet open={open} onClose={onClose} title="Your owner code" footer={<Button className="flex-1" busy={busy} onClick={async () => { setBusy(true); try { await signIn('cloud', made); onSignedIn() } finally { setBusy(false) } }}>I saved it. Enter club</Button>}>
      <p className="text-sm text-sub">This code controls the whole club. It is shown only once. Keep it somewhere safe, like a password manager.</p>
      <div className="mt-4 flex items-center gap-2 rounded-[var(--radius-btn)] border border-lime/50 bg-bg p-3 shadow-[var(--shadow-glow)]">
        <code className="tnum flex-1 break-all text-lg font-semibold tracking-wider text-lime">{made}</code>
        <Button size="sm" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(made); toast.show('Code copied.') }}><Copy size={15} />Copy</Button>
      </div>
    </Sheet>
  )
  return (
    <Sheet open={open} onClose={onClose} title="New club" footer={<Button className="flex-1" busy={busy} disabled={name.trim().length < 2 || slug.length < 3} onClick={create}>Create club</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-sub">Anyone can start a club. You get an owner code to sign in, then you make codes for your admins, scorers and players.</p>
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label>Leave this empty<input tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} /></label>
        </div>
        <Field label="Club name"><Input value={name} onChange={e => { setName(e.target.value); setSlug(slugOf(e.target.value)) }} maxLength={80} placeholder="Sunset Smash Club" /></Field>
        <Field label="Club link" hint={`Club page: ${location.host}/c/${slug || 'your-club'}`}><Input value={slug} onChange={e => setSlug(slugOf(e.target.value))} maxLength={48} /></Field>
        <Field label="Your name" hint="Shown in the club log."><Input value={owner} onChange={e => setOwner(e.target.value)} maxLength={60} /></Field>
        {err && <p className="text-sm text-err" role="alert">{err}</p>}
      </div>
    </Sheet>
  )
}
