import { useQuery } from '@tanstack/react-query'
import type { TData, TFormat } from '@/domain/tournament'
import { useAuth } from './session'

export interface TSummary { id: string; name: string; format: TFormat; phase: 'groups' | 'groups_done' | 'bracket' | 'done'; teams: number; champion: string | null; live: number; created_at: number; updated_at: number }
export interface TFull { id: string; name: string; share_key: string; data: TData; created_at: number; updated_at: number }

/** The club's tournaments. Refreshed whenever the club changes (useClub watches for that). */
export function useTournaments() {
  const { auth, call } = useAuth()
  return useQuery({ queryKey: ['tournaments', auth?.club.id], queryFn: () => call<TSummary[]>('GET', '/api/tournaments'), enabled: !!auth, staleTime: 5_000 })
}
export function useTournament(id: string | undefined) {
  const { auth, call } = useAuth()
  return useQuery({ queryKey: ['tournaments', auth?.club.id, id], queryFn: () => call<TFull>('GET', `/api/tournaments/${id}`), enabled: !!auth && !!id, staleTime: 2_000 })
}

export const liveLink = (key: string) => `${location.origin}/t/${key}`
