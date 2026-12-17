import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { MessageCircle, SendHorizontal, Trash2 } from 'lucide-react'
import { can, useAuth, useClub } from '@/lib/session'
import { markChatSeen, useChat, useChatLive, type ChatList, type ChatMessage } from '@/lib/chat'
import { dayKey, dayLabel } from '@/lib/format'
import { Avatar, Button, Empty, Sheet, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'

const ROLE: Record<string, string> = { owner: 'Admin', admin: 'Admin', scorer: 'Scorer' }

export function ChatPage() {
  const { auth, call } = useAuth()
  const s = useClub().data
  const on = !!s && s.settings.chat_on !== 0
  const chat = useChat(on)
  useChatLive(on)
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState('')
  const queue = useRef<Promise<void>>(Promise.resolve())
  const [remove, setRemove] = useState<ChatMessage | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const key = ['chat', auth?.club.id]
  const msgs = chat.data?.messages ?? []
  const last = msgs[msgs.length - 1]?.id

  // keep the newest message in view, and count the chat as read while it is open
  useLayoutEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [last])
  useEffect(() => { if (auth && chat.data) markChatSeen(auth.club.id, msgs[msgs.length - 1]?.created_at ?? 0) }, [auth, chat.data, msgs])
  useEffect(() => {
    const t = box.current
    if (t) { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 140)}px` }
  }, [text])

  if (!s) return <Spinner />
  if (!on) {
    return <Empty title="Chat is off" body="This club turned its chat off.">
      {can(auth?.role, 'admin') && <Link to="/settings"><Button variant="secondary">Turn it on in Settings</Button></Link>}
    </Empty>
  }

  // Your message shows at once, marked Sending. The sends go out one after another, in order.
  const send = () => {
    const body = text.trim()
    if (!body || !auth) return
    const tmp: ChatMessage = { id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`, player_id: null, author: auth.label ?? 'You', role: auth.role, body, created_at: Date.now(), mine: true, pending: true }
    qc.setQueryData<ChatList>(key, c => (c ? { ...c, messages: [...c.messages, tmp] } : c))
    setText('')
    navigator.vibrate?.(6)
    box.current?.focus()
    queue.current = queue.current.then(async () => {
      try {
        const m = await call<ChatMessage>('POST', '/api/chat', { body })
        qc.setQueryData<ChatList>(key, c => (c ? { ...c, messages: c.messages.some(x => x.id === m.id) ? c.messages.filter(x => x.id !== tmp.id) : c.messages.map(x => (x.id === tmp.id ? m : x)) } : c))
      } catch (e) {
        qc.setQueryData<ChatList>(key, c => (c ? { ...c, messages: c.messages.filter(x => x.id !== tmp.id) } : c))
        toast.show(e instanceof Error ? e.message : 'Could not send. Try again.', 'error')
        setText(t => t || body)
      }
    })
  }
  const drop = async (m: ChatMessage) => {
    try {
      await call('POST', '/api/chat/delete', { id: m.id })
      qc.setQueryData<ChatList>(key, c => (c ? { ...c, messages: c.messages.filter(x => x.id !== m.id) } : c))
      toast.show('Message removed.')
    } catch (e) { toast.show(e instanceof Error ? e.message : 'Could not remove it.', 'error') }
    setRemove(null)
  }

  const tz = s.club.timezone
  const photo = new Map(s.players.map(p => [p.id, p.photo_key]))
  const time = (ms: number) => new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(ms)

  return (
    <div className="chat-page -mb-9 flex h-[calc(100dvh-136px-env(safe-area-inset-bottom)-env(safe-area-inset-top))] min-h-[340px] flex-col lg:mb-0 lg:h-[calc(100dvh-84px)]">
      <header className="flex items-center gap-3 pb-3">
        <span className="flex size-11 items-center justify-center rounded-full bg-lime/12 text-lime"><MessageCircle size={22} /></span>
        <div className="min-w-0"><div className="eyebrow">{s.club.name}</div><h1 className="display text-[1.5rem] leading-tight">Club chat</h1></div>
      </header>

      <div className="card min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4" role="log" aria-live="polite" aria-label="Messages">
        {chat.isLoading ? <Spinner /> : !msgs.length ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sub">
            <MessageCircle size={34} className="text-lime/70" /><p className="text-[0.9375rem] font-medium text-ink">Say hi to the club</p>
            <p className="max-w-xs text-sm">Ask who is playing, share the time, or cheer someone on.</p>
          </div>
        ) : msgs.map((m, i) => {
          const prev = msgs[i - 1]
          const newDay = !prev || dayKey(prev.created_at, tz) !== dayKey(m.created_at, tz)
          const grouped = !newDay && prev && prev.author === m.author && prev.mine === m.mine && m.created_at - prev.created_at < 5 * 60_000
          const canDrop = !m.pending && (m.mine || !!chat.data?.can_moderate)
          return (
            <div key={m.id}>
              {newDay && <div className="my-3 flex items-center gap-3 text-[0.6875rem] font-semibold uppercase tracking-wider text-mute"><span className="h-px flex-1 bg-line" />{dayLabel(m.created_at, tz)}<span className="h-px flex-1 bg-line" /></div>}
              <div className={`chat-in group flex items-end gap-2 ${m.mine ? 'flex-row-reverse' : ''} ${grouped ? 'mt-0.5' : 'mt-3'}`}>
                {!m.mine && <div className="w-8 shrink-0">{!grouped && <Avatar name={m.author} photo={m.photo_key ?? (m.player_id ? photo.get(m.player_id) : null)} size={32} />}</div>}
                <div className={`flex max-w-[78%] flex-col ${m.mine ? 'items-end' : 'items-start'}`}>
                  {!grouped && !m.mine && <div className="mb-0.5 flex items-center gap-1.5 px-1 text-[0.75rem] font-semibold text-sub">{m.author}
                    {ROLE[m.role] && <span className="rounded-full bg-lime/12 px-1.5 text-[0.625rem] font-bold uppercase tracking-wider text-lime">{ROLE[m.role]}</span>}</div>}
                  <div className={`whitespace-pre-wrap break-words px-3 py-2 text-[0.9375rem] leading-snug transition-opacity ${m.pending ? 'opacity-60' : ''} ${m.mine ? 'rounded-[16px_16px_4px_16px] bg-lime text-on-lime' : 'rounded-[16px_16px_16px_4px] bg-elev text-ink'}`}>{m.body}</div>
                  <div className="mt-0.5 flex items-center gap-1 px-1 text-[0.6875rem] text-mute">{m.pending ? 'Sending' : time(m.created_at)}
                    {canDrop && <button type="button" aria-label="Remove message" onClick={() => setRemove(m)} className="ml-1 flex size-7 items-center justify-center rounded-full text-mute opacity-60 hover:bg-ink/5 hover:text-err group-hover:opacity-100"><Trash2 size={13} /></button>}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
        <div ref={end} />
      </div>

      <form className="mt-2 flex items-end gap-2 pb-2" onSubmit={e => { e.preventDefault(); void send() }}>
        <textarea ref={box} value={text} rows={1} maxLength={500} aria-label="Message" placeholder="Write a message"
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); void send() } }}
          className="min-h-12 flex-1 resize-none rounded-[22px] border border-line bg-surf px-4 py-3 text-[1rem] leading-snug text-ink placeholder:text-mute focus:border-lime/60 focus:outline-none" />
        <button type="submit" aria-label="Send" disabled={!text.trim()}
          className="tap-press flex size-12 shrink-0 items-center justify-center rounded-full bg-lime text-on-lime shadow-[var(--shadow-glow)] transition disabled:opacity-40"><SendHorizontal size={21} /></button>
      </form>

      <Sheet open={!!remove} onClose={() => setRemove(null)} title="Remove this message?"
        footer={<><Button variant="ghost" className="flex-1" onClick={() => setRemove(null)}>Keep it</Button><Button variant="danger" className="flex-1" onClick={() => remove && drop(remove)}>Remove</Button></>}>
        <p className="whitespace-pre-wrap rounded-[var(--radius-btn)] bg-elev px-3 py-2 text-sm">{remove?.body}</p>
        {remove && !remove.mine && <p className="mt-2 text-xs text-mute">It is removed for everyone, and the club log notes that an admin removed it.</p>}
      </Sheet>
    </div>
  )
}
