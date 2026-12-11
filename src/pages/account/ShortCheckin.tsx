import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { useMember } from '@/lib/member'
import { Spinner } from '@/components/ui'
import { AccountShell } from './Shell'

/** The short link inside the check-in QR code (/q/<key>). It finds the club and moves on to the normal check-in page. */
export function ShortCheckin() {
  const { key = '' } = useParams()
  const { call } = useMember()
  const [slug, setSlug] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let on = true
    call<{ slug: string }>('GET', `/api/checkin/${encodeURIComponent(key.toLowerCase())}`)
      .then(r => { if (on) setSlug(r.slug) })
      .catch(x => { if (on) setErr(x instanceof Error ? x.message : 'This check-in code is not working now.') })
    return () => { on = false }
  }, [call, key])
  if (slug) return <Navigate to={`/c/${slug}/checkin?k=${encodeURIComponent(key.toLowerCase())}`} replace />
  return (
    <AccountShell>
      {err ? <div className="card mt-8 p-5 text-center"><p className="display text-xl">Code not working</p><p className="mt-2 text-sm text-sub">{err}</p></div> : <Spinner />}
    </AccountShell>
  )
}
