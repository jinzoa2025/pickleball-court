import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useAuth } from './session'

export interface ChatMessage { id: string; player_id: string | null; author: string; role: string; body: string; created_at: number; mine: boolean; photo_key?: string | null }
export interface ChatList { messages: ChatMessage[]; can_moderate: boolean }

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
