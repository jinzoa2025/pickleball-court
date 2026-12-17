import { useState } from 'react'
import { ArrowRight, Eye, EyeOff, KeyRound } from 'lucide-react'
import { useMember } from '@/lib/member'
import { Button, Field, Input, Segmented } from '@/components/ui'

/** A username made from a name: "Maria Dela Cruz" becomes "maria.delacruz". */
export function usernameFrom(name: string) {
  const parts = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return ''
  let u = parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : parts[0]
  u = u.slice(0, 24)
  return u.length >= 3 ? u : `${u}${'123'.slice(0, 3 - u.length)}`
}

/** Sign in, or make a player account, in one small form. New players type their name first and get a username made for them. */
export function AccountForm({ intro, onDone, start = 'new' }: { intro?: string; onDone?: () => void; start?: 'new' | 'in' }) {
  const { signIn, signUp } = useMember()
  const [mode, setMode] = useState<'new' | 'in'>(start)
  const [username, setUsername] = useState('')
  const [ownUsername, setOwnUsername] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [forgot, setForgot] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true)
    try {
      if (mode === 'new') await signUp({ username: username.trim(), password, display_name: name.trim() || username.trim(), website })
      else await signIn(username.trim(), password)
      onDone?.()
    } catch (x) { setErr(x instanceof Error ? x.message : 'Could not sign in.') } finally { setBusy(false) }
  }
  const typeName = (v: string) => { setName(v); if (!ownUsername) setUsername(usernameFrom(v)) }
  return (
    <form onSubmit={submit} className="card space-y-5 p-4">
      {intro && <p className="text-base text-sub">{intro}</p>}
      <Segmented label="Account" value={mode} onChange={v => { setMode(v); setErr(null) }} options={[{ value: 'new', label: 'I am new' }, { value: 'in', label: 'I have an account' }]} />
      {mode === 'new' && (
        <Field label="Your name" hint="Your first and last name. Other players see this.">
          <Input value={name} onChange={e => typeName(e.target.value)} autoComplete="name" maxLength={40} placeholder="Maria Dela Cruz" required />
        </Field>
      )}
      <Field label="Username" hint={mode === 'new' ? 'We made this from your name. You can change it. You use it to sign in.' : undefined}>
        <Input value={username} onChange={e => { setOwnUsername(true); setUsername(e.target.value.toLowerCase().replace(/\s/g, '')) }} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={24} required />
      </Field>
      <Field label="Password" hint={mode === 'new' ? 'At least 8 letters or numbers. Write it down so you remember it.' : undefined}>
        <div className="relative">
          <Input type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete={mode === 'new' ? 'new-password' : 'current-password'} minLength={8} maxLength={128} required className="pr-24" />
          <button type="button" onClick={() => setShow(!show)} className="absolute inset-y-0 right-0 flex min-w-20 items-center justify-center gap-1.5 px-3 text-sm font-semibold text-lime" aria-pressed={show}>
            {show ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}{show ? 'Hide' : 'Show'}
          </button>
        </div>
      </Field>
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>Leave this empty<input tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} /></label>
      </div>
      {mode === 'in' && (
        <div>
          <button type="button" onClick={() => setForgot(!forgot)} aria-expanded={forgot} className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-lime">
            <KeyRound size={16} aria-hidden />Forgot your password?
          </button>
          {forgot && (
            <div className="mt-1 space-y-2 rounded-[var(--radius-btn)] bg-elev p-3 text-base text-sub">
              <p>Tell your club admin. They will ask the PickleHub owner to set a new password for you.</p>
              <p>Sign in with the new password, then change it in My profile under <b className="text-ink">Change password</b>.</p>
            </div>
          )}
        </div>
      )}
      {err && <p className="rounded-[var(--radius-btn)] bg-err-bg p-3 text-base text-err" role="alert">{err}</p>}
      <Button type="submit" size="lg" className="w-full text-lg" busy={busy} disabled={username.length < 3 || password.length < 8 || (mode === 'new' && !name.trim())}>
        {mode === 'new' ? 'Make my account' : 'Sign in'}<ArrowRight size={20} />
      </Button>
    </form>
  )
}
