import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useAuth } from './session'

export interface ChatMessage { id: string; player_id: string | null; author: string; role: string; body: string; created_at: number; mine: boolean; photo_key?: string | null; pending?: boolean }
export interface ChatList { messages: ChatMessage[]; can_moderate: boolean; mark?: number }

/**
 * Adds messages from the fast poll. Skips ones already shown, and swaps my own sent message in
 * for its "Sending" copy, so nothing shows twice. New messages go before any still sending.
 */
export function mergeChat(cur: ChatList, incoming: ChatMessage[]): ChatList {
  let msgs = cur.messages
  for (const m of incoming) {
    if (msgs.some(x => x.id === m.id)) continue
    const p = m.mine ? msgs.findIndex(x => x.pending && x.body === m.body) : -1
    if (p >= 0) { msgs = msgs.map((x, i) => (i === p ? m : x)); continue }
    const at = msgs.findIndex(x => x.pending)
    msgs = at < 0 ? [...msgs, m] : [...msgs.slice(0, at), m, ...msgs.slice(at)]
  }
  return msgs === cur.messages ? cur : { ...cur, messages: msgs }
}
const newest = (c: ChatList) => c.messages.reduce((n, m) => (m.pending ? n : Math.max(n, m.created_at)), 0)

const seenKey = (club: string) => `ph-chat-seen-${club}`
/** The chat marker from the last sync poll, shared so the menu can show a dot for new messages. */
let mark = 0
const listeners = new Set<() => void>()
export function setChatMark(n: number) { if (n === mark) return false; mark = n; listeners.forEach(f => f()); return true }
export function markChatSeen(club: string, at = Date.now()) {
  try { localStorage.setItem(seenKey(club), String(Math.max(at, mark))) } catch { /* private mode */ }
  listeners.forEach(f => f())
}
/** True when someone wrote in the club chat since this device last opened it. */
export function useChatUnread() {
  const { auth } = useAuth()
  const [, bump] = useState(0)
  useEffect(() => { const f = () => bump(x => x + 1); listeners.add(f); return () => { listeners.delete(f) } }, [])
  if (!auth || !mark) return false
  let seen = 0
  try { seen = Number(localStorage.getItem(seenKey(auth.club.id)) ?? 0) } catch { /* private mode */ }
  return mark > seen
}

export function useChat(enabled: boolean) {
  const { auth, call } = useAuth()
  return useQuery({
    queryKey: ['chat', auth?.club.id], enabled: !!auth && enabled,
    queryFn: () => call<ChatList>('GET', '/api/chat'),
    // the sync poll refreshes it when something new is written; this is only a fallback
    refetchInterval: 20_000, staleTime: 1_000,
  })
}

/**
 * While the chat page is open, ask for new messages every second, so a message shows on the
 * other phones almost at once. After 30 quiet seconds it slows to every 3 seconds, and it stops
 * while the page is hidden. Each ask returns only the new messages, so it stays light.
 */
export function useChatLive(enabled: boolean) {
  const { auth, call } = useAuth()
  const qc = useQueryClient()
  useEffect(() => {
    if (!auth || !enabled) return
    const key = ['chat', auth.club.id]
    let stop = false, timer = 0, busy = false, lastMark: number | undefined, count = -1, quiet = Date.now()
    const next = () => { if (!stop) timer = window.setTimeout(tick, Date.now() - quiet < 30_000 ? 1_000 : 3_000) }
    const wake = () => { if (document.hidden || stop) return; quiet = Date.now(); window.clearTimeout(timer); void tick() }
    async function tick() {
      const cur = qc.getQueryData<ChatList>(key)
      if (stop || busy || document.hidden || !navigator.onLine || !cur) return next()
      busy = true
      try {
        if (lastMark == null) lastMark = cur.mark
        const after = newest(cur)
        const r = await call<ChatList>('GET', `/api/chat${after ? `?after=${after}` : ''}`)
        if (stop) return
        const merged = mergeChat(qc.getQueryData<ChatList>(key) ?? cur, r.messages)
        if (merged !== cur) qc.setQueryData(key, merged)
        if (merged.messages.length !== count) { if (count >= 0) quiet = Date.now(); count = merged.messages.length }
        // the marker moved past the newest message, so someone removed one: reload the list once
        if (r.mark != null && r.mark !== lastMark && r.mark > newest(merged)) void qc.invalidateQueries({ queryKey: key })
        lastMark = r.mark ?? lastMark
      } catch { /* the offline banner says so */ } finally { busy = false }
      next()
    }
    next()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    return () => { stop = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', wake); window.removeEventListener('focus', wake) }
  }, [auth, enabled, call, qc])
}
