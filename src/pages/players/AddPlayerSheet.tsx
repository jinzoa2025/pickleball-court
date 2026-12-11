import { useState } from 'react'
import { PHError } from '@/domain/types'
import { can, useAuth, useOp } from '@/lib/session'
import { Button, Field, Input, Segmented, Sheet } from '@/components/ui'

type Level = 'beginner' | 'intermediate' | 'advanced'
type G = 'male' | 'female' | 'unspecified'

export function AddPlayerSheet({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded?: (id: string) => void }) {
  const { auth } = useAuth()
  const { run } = useOp()
  const [name, setName] = useState('')
  const [gender, setGender] = useState<G>('unspecified')
  const [level, setLevel] = useState<Level>('intermediate')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [dup, setDup] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const admin = can(auth?.role, 'admin')
  const reset = () => { setName(''); setGender('unspecified'); setLevel('intermediate'); setEmail(''); setPhone(''); setDup(null) }

  const save = async (confirm = false) => {
    setBusy(true)
    try {
      const r = await run<{ id: string }>('registerPlayer', { display_name: name.trim(), gender, level, email: admin && email ? email : undefined, phone: admin && phone ? phone : undefined, confirm_duplicate: confirm || undefined }, { raw: true, success: `${name.trim()} added.` })
      reset(); if (r) onAdded ? onAdded(r.id) : onClose()
    } catch (e) {
      if (e instanceof PHError && e.code === 'PH_DUPLICATE_NAME') setDup(e.message)
      else setDup(null)
    } finally { setBusy(false) }
  }

  return (
    <Sheet open={open} onClose={() => { reset(); onClose() }} title="New player"
      footer={dup ? <><Button variant="ghost" className="flex-1" onClick={() => setDup(null)}>Change name</Button><Button className="flex-1" busy={busy} onClick={() => save(true)}>Add anyway</Button></>
        : <Button className="flex-1" busy={busy} disabled={!name.trim()} onClick={() => save()}>Add player</Button>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (name.trim()) void save() }}>
        <Field label="Name" error={dup ?? undefined}><Input value={name} onChange={e => { setName(e.target.value); setDup(null) }} maxLength={40} autoComplete="off" placeholder="First and last name" /></Field>
        <Field label="Gender" hint="Used only for mixed and same-gender formats.">
          <Segmented label="Gender" value={gender} onChange={setGender} options={[{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }, { value: 'unspecified', label: 'Not set' }]} />
        </Field>
        <Field label="Starting level" hint="Sets the first rating. It moves with every ranked game.">
          <Segmented label="Starting level" value={level} onChange={setLevel} options={[{ value: 'beginner', label: 'Beginner' }, { value: 'intermediate', label: 'Intermediate' }, { value: 'advanced', label: 'Advanced' }]} />
        </Field>
        {admin && <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email (optional)" hint="Only admins can see this."><Input type="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={120} /></Field>
          <Field label="Phone (optional)"><Input type="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={40} /></Field>
        </div>}
        <button type="submit" hidden />
      </form>
    </Sheet>
  )
}
