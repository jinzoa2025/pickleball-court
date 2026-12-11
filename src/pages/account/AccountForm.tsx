import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useMember } from '@/lib/member'
import { Button, Field, Input, Segmented } from '@/components/ui'

/** Sign in, or make a player account, in one small form. */
export function AccountForm({ intro, onDone }: { intro?: string; onDone?: () => void }) {
  const { signIn, signUp } = useMember()
  const [mode, setMode] = useState<'new' | 'in'>('new')
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true)
    try {
      if (mode === 'new') await signUp({ username: username.trim(), password, display_name: name.trim() || username.trim(), website })
      else await signIn(username.trim(), password)
      onDone?.()
    } catch (x) { setErr(x instanceof Error ? x.message : 'Could not sign in.') } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="card space-y-4 p-4">
      {intro && <p className="text-sm text-sub">{intro}</p>}
      <Segmented label="Account" value={mode} onChange={v => { setMode(v); setErr(null) }} options={[{ value: 'new', label: 'New player' }, { value: 'in', label: 'I have an account' }]} />
      <Field label="Username" hint={mode === 'new' ? '3 to 24 letters, digits, dots or underscores.' : undefined}>
        <Input value={username} onChange={e => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={24} required />
      </Field>
      {mode === 'new' && <Field label="Your name" hint="What clubs and other players see."><Input value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={40} /></Field>}
      <Field label="Password" hint={mode === 'new' ? 'At least 8 characters.' : undefined}>
        <Input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={mode === 'new' ? 'new-password' : 'current-password'} minLength={8} maxLength={128} required />
      </Field>
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>Leave this empty<input tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} /></label>
      </div>
      {err && <p className="text-sm text-err" role="alert">{err}</p>}
      <Button type="submit" size="lg" className="w-full" busy={busy} disabled={username.length < 3 || password.length < 8}>
        {mode === 'new' ? 'Make my account' : 'Sign in'}<ArrowRight size={18} />
      </Button>
    </form>
  )
}
