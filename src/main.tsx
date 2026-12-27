import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PHError } from '@/domain/types'
import { ToastProvider } from '@/components/Toast'
import { AuthProvider } from '@/lib/session'
import { MemberProvider } from '@/lib/member'
import { App } from './App'
import { Crash } from '@/components/Crash'
import { applyDisplay } from '@/lib/display'
import './index.css'

const qc = new QueryClient({
  defaultOptions: {
    queries: { retry: (n, e) => !(e instanceof PHError && ['PH_AUTH', 'PH_FORBIDDEN', 'PH_NOT_FOUND'].includes(e.code)) && n < 2, gcTime: 24 * 3600_000 },
    mutations: { retry: false },
  },
})

// The preview build lives inside another page, so it keeps its place in memory instead of the address bar.
const Router = import.meta.env.VITE_PREVIEW === '1' ? MemoryRouter : BrowserRouter

// light or dark, and the text size, go on before the first paint
applyDisplay()

// The app works like a phone app, so pages do not zoom. Safari on iPhone ignores the viewport setting for pinch zoom, so stop it here.
for (const ev of ['gesturestart', 'gesturechange'] as const) document.addEventListener(ev, e => e.preventDefault(), { passive: false })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Crash>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <Router>
          <AuthProvider><MemberProvider><App /></MemberProvider></AuthProvider>
        </Router>
      </ToastProvider>
    </QueryClientProvider>
    </Crash>
  </StrictMode>,
)
