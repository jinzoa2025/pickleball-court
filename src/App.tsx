import { lazy, Suspense } from 'react'
import { RolesTest } from './pages/RolesTest'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from '@/lib/session'
import { Layout } from '@/components/Layout'
import { Spinner } from '@/components/ui'
import { UpdatePrompt } from '@/components/UpdatePrompt'
import { PlayPage } from '@/pages/play/PlayPage'
import { WelcomePage } from '@/pages/WelcomePage'
import { PublicBoard } from '@/pages/PublicBoard'
import { CheckinPage } from '@/pages/account/CheckinPage'
import { ShortCheckin } from '@/pages/account/ShortCheckin'
import { ChatPage } from './pages/chat/ChatPage'
import { PublicTournament } from '@/pages/tournament/PublicTournament'

const PlayersPage = lazy(() => import('@/pages/players/PlayersPage').then(m => ({ default: m.PlayersPage })))
const PlayerProfile = lazy(() => import('@/pages/players/PlayersPage').then(m => ({ default: m.PlayerProfile })))
const RankingsPage = lazy(() => import('@/pages/RankingsPage').then(m => ({ default: m.RankingsPage })))
const HistoryPage = lazy(() => import('@/pages/HistoryPage').then(m => ({ default: m.HistoryPage })))
const MePage = lazy(() => import('@/pages/account/MePage').then(m => ({ default: m.MePage })))
const FindClubs = lazy(() => import('@/pages/account/FindClubs').then(m => ({ default: m.FindClubs })))
const ClubPage = lazy(() => import('@/pages/account/ClubPage').then(m => ({ default: m.ClubPage })))
const SitePage = lazy(() => import('@/pages/account/SitePage').then(m => ({ default: m.SitePage })))
const AdminPage = lazy(() => import('@/pages/AdminPage').then(m => ({ default: m.AdminPage })))
const TournamentsPage = lazy(() => import('@/pages/tournament/TournamentsPage').then(m => ({ default: m.TournamentsPage })))
const TournamentPage = lazy(() => import('@/pages/tournament/TournamentsPage').then(m => ({ default: m.TournamentPage })))
const KioskPage = lazy(() => import('@/pages/KioskPage').then(m => ({ default: m.KioskPage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then(m => ({ default: m.SettingsPage })))

export function App() {
  const { auth } = useAuth()
  return (<>
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/c/:slug" element={<ClubPage />} />
        <Route path="/c/:slug/board" element={<PublicBoard />} />
        <Route path="/c/:slug/checkin" element={<CheckinPage />} />
        <Route path="/q/:key" element={<ShortCheckin />} />
        <Route path="/t/:key" element={<PublicTournament />} />
        <Route path="/find" element={<FindClubs />} />
        <Route path="/me" element={<MePage />} />
        <Route path="/site" element={<SitePage />} />
        <Route path="/roles-test" element={<RolesTest />} />
        {!auth ? (
          <>
            <Route path="/" element={<WelcomePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </>
        ) : (
          <>
          <Route path="/kiosk" element={<KioskPage />} />
          <Route element={<Layout />}>
            <Route path="/play" element={<PlayPage />} />
            <Route path="/players" element={<PlayersPage />} />
            <Route path="/players/:id" element={<PlayerProfile />} />
            <Route path="/rankings" element={<RankingsPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/tournaments" element={<TournamentsPage />} />
            <Route path="/tournaments/:id" element={<TournamentPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/play" replace />} />
          </Route>
          </>
        )}
      </Routes>
    </Suspense>
    {/* registers the offline worker on every page, which phones need before they offer Install */}
    <UpdatePrompt />
  </>)
}
