import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from '@/lib/session'
import { Layout } from '@/components/Layout'
import { Spinner } from '@/components/ui'
import { PlayPage } from '@/pages/play/PlayPage'
import { WelcomePage } from '@/pages/WelcomePage'
import { PublicBoard } from '@/pages/PublicBoard'

const PlayersPage = lazy(() => import('@/pages/players/PlayersPage').then(m => ({ default: m.PlayersPage })))
const PlayerProfile = lazy(() => import('@/pages/players/PlayersPage').then(m => ({ default: m.PlayerProfile })))
const RankingsPage = lazy(() => import('@/pages/RankingsPage').then(m => ({ default: m.RankingsPage })))
const HistoryPage = lazy(() => import('@/pages/HistoryPage').then(m => ({ default: m.HistoryPage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then(m => ({ default: m.SettingsPage })))

export function App() {
  const { auth } = useAuth()
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/c/:slug" element={<PublicBoard />} />
        {!auth ? (
          <>
            <Route path="/" element={<WelcomePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </>
        ) : (
          <Route element={<Layout />}>
            <Route path="/play" element={<PlayPage />} />
            <Route path="/players" element={<PlayersPage />} />
            <Route path="/players/:id" element={<PlayerProfile />} />
            <Route path="/rankings" element={<RankingsPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/play" replace />} />
          </Route>
        )}
      </Routes>
    </Suspense>
  )
}
