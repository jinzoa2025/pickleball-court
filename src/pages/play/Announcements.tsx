import { useEffect, useState } from 'react'
import { CalendarCheck, Megaphone, Pin, PinOff, Plus, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { can, useAuth, useOp } from '@/lib/session'
import type { Announcement, ClubState } from '@/lib/model'
import { when } from '@/lib/format'
import { Button, Field, IconButton, Input, Sheet, Toggle } from '@/components/ui'

const seenKey = (clubId: string) => `picklehub.news-seen.${clubId}`
const OPEN_EVENT = 'ph:open-news'
const SEEN_EVENT = 'ph:news-seen'

/** How many notes came in since this person last opened the list. */
function useUnseen(s: ClubState) {
  const list = s.announcements ?? []
  const read = () => Number(localStorage.getItem(seenKey(s.club.id)) ?? 0)
  const [seen, setSeen] = useState(read)
  // Every badge on the screen follows the same "seen" mark, so opening the list clears them all.
  useEffect(() => {
    const sync = () => setSeen(read())
    addEventListener(SEEN_EVENT, sync)
    return () => removeEventListener(SEEN_EVENT, sync)
  }, [s.club.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const unseen = list.filter(a => a.at > seen).length
  const markSeen = () => {
    const top = Math.max(0, ...list.map(a => a.at))
    if (top <= read()) return
    localStorage.setItem(seenKey(s.club.id), String(top)); setSeen(top)
    dispatchEvent(new Event(SEEN_EVENT))
  }
  return { list, unseen, markSeen }
}

/** The slim club news line. Shows the top note (pinned first) with a badge for new ones. Tap to read all. */
export function NewsBar({ s, showEmpty }: { s: ClubState; showEmpty?: boolean }) {
  const { auth } = useAuth()
  const admin = can(auth?.role, 'admin')
  const { list, unseen, markSeen } = useUnseen(s)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const h = () => setOpen(true)
    addEventListener(OPEN_EVENT, h)
    return () => removeEventListener(OPEN_EVENT, h)
  }, [])
  useEffect(() => { if (open) markSeen() }, [open, list.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const top = list[0]
  // a note that is not pinned stays up for 3 days, or until it is read
  const fresh = top && (top.pinned || unseen > 0 || Date.now() - top.at < 3 * 864e5)

  return (
    <>
      {top && fresh ? (
        <button type="button" onClick={() => setOpen(true)} className="news-in card flex w-full items-center gap-2.5 p-2.5 text-left">
          <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold">
            <Megaphone size={18} aria-hidden />
            {unseen > 0 && <span className="news-dot absolute -right-0.5 -top-0.5 flex min-w-[18px] items-center justify-center rounded-full bg-err px-1 text-[0.6875rem] font-bold leading-[18px] text-bg">{unseen}</span>}
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="flex items-center gap-1.5 text-[0.9375rem] font-semibold">{top.pinned && <Pin size={13} className="shrink-0 text-gold" aria-label="Pinned" />}<span className="truncate">{top.title}</span></span>
            <span className="mt-0.5 block truncate text-xs text-sub">{top.body || when(top.at, s.club.timezone)}</span>
          </span>
          {list.length > 1 && <span className="shrink-0 text-xs font-semibold text-sub">All {list.length}</span>}
        </button>
      ) : admin && showEmpty ? (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Megaphone size={15} />Post an announcement</Button>
      ) : null}
      <NewsSheet open={open} onClose={() => setOpen(false)} s={s} list={list} admin={admin} />
    </>
  )
}

/** A small megaphone button for the phone header. It opens the news list, and shows how many are new. */
export function NewsButton({ s }: { s: ClubState }) {
  const { unseen } = useUnseen(s)
  return (
    <IconButton label={unseen ? `Announcements, ${unseen} new` : 'Announcements'} className="relative size-10 border border-line bg-surf max-[390px]:size-9" onClick={() => dispatchEvent(new Event(OPEN_EVENT))}>
      <Megaphone size={17} />
      {unseen > 0 && <span className="absolute -right-1 -top-1 flex min-w-[18px] items-center justify-center rounded-full bg-err px-1 text-[0.6875rem] font-bold leading-[18px] text-bg">{unseen}</span>}
    </IconButton>
  )
}

function NewsSheet({ open, onClose, s, list, admin }: { open: boolean; onClose: () => void; s: ClubState; list: Announcement[]; admin: boolean }) {
  const { run, pending } = useOp()
  const [writing, setWriting] = useState(false)
  const [title, setTitle] = useState(''), [body, setBody] = useState(''), [pinned, setPinned] = useState(false)
  const post = async () => {
    const r = await run('postAnnouncement', { title: title.trim(), body: body.trim() || null, pinned }, { success: 'Announcement posted.' })
    if (r) { setTitle(''); setBody(''); setPinned(false); setWriting(false) }
  }
  return (
    <Sheet open={open} onClose={() => { setWriting(false); onClose() }} title="Announcements">
      {admin && (writing ? (
        <div className="card mb-4 space-y-3 p-3">
          <Field label="Title"><Input value={title} onChange={e => setTitle(e.target.value)} maxLength={80} placeholder="No games on Sunday" autoFocus /></Field>
          <Field label="Message" hint="Optional."><textarea value={body} onChange={e => setBody(e.target.value)} maxLength={1000} rows={4}
            className="w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2.5 text-[0.9375rem] text-ink placeholder:text-mute focus:border-lime/60 focus:outline-none" /></Field>
          <Toggle checked={pinned} onChange={setPinned} label="Pin to the top" hint="A pinned note stays first until you unpin it." />
          <div className="flex gap-2">
            <Button disabled={!title.trim()} busy={pending} onClick={post}><Megaphone size={16} />Post</Button>
            <Button variant="ghost" onClick={() => setWriting(false)}>Cancel</Button>
          </div>
        </div>
      ) : <Button className="mb-4" onClick={() => setWriting(true)}><Plus size={16} />New announcement</Button>)}
      {list.length ? (
        <ul className="space-y-2.5">
          {list.map(a => (
            <li key={a.id} className={`card p-3 ${a.pinned ? 'border-gold/50' : ''}`}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-semibold">{a.pinned && <Pin size={14} className="shrink-0 text-gold" aria-label="Pinned" />}<span className="break-words">{a.title}</span></div>
                  <div className="mt-0.5 text-xs text-mute">{a.by} · {when(a.at, s.club.timezone)}</div>
                </div>
                {admin && <>
                  <IconButton label={a.pinned ? 'Unpin' : 'Pin to the top'} className="size-10" onClick={() => run('updateAnnouncement', { id: a.id, pinned: !a.pinned })}>{a.pinned ? <PinOff size={16} /> : <Pin size={16} />}</IconButton>
                  <IconButton label="Delete" className="size-10 hover:text-err" onClick={() => { if (confirm(`Delete "${a.title}"?`)) run('updateAnnouncement', { id: a.id, remove: true }, { success: 'Announcement deleted.' }) }}><Trash2 size={16} /></IconButton>
                </>}
              </div>
              {a.body && <p className="mt-2 whitespace-pre-line break-words text-[0.9375rem] leading-relaxed">{a.body}</p>}
              {a.event_key && <Link to={`/e/${a.event_key}`} onClick={onClose} className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-btn)] bg-lime px-4 text-sm font-semibold text-on-lime"><CalendarCheck size={16} />See the game and sign up</Link>}
            </li>
          ))}
        </ul>
      ) : <p className="py-6 text-center text-sm text-sub">No announcements yet.</p>}
    </Sheet>
  )
}
