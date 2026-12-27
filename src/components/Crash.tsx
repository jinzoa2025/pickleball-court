import { Component, type ReactNode } from 'react'

declare global { interface Window { __phRescue?: () => void; __phErrors?: string[] } }

/** If a screen breaks, show what happened and a way back instead of a blank page. */
export class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) { window.__phErrors?.push(String(error?.stack ?? error).slice(0, 300)) }
  render() {
    const e = this.state.error
    if (!e) return this.props.children
    return (
      <div className="mx-auto max-w-md px-6 pt-[15vh] text-center">
        <div className="display text-[1.5rem]">Something went wrong</div>
        <p className="mt-2 text-sm text-sub">This screen could not open. Tap below to load a fresh copy of PickleHub. Your club data is safe on the server.</p>
        <button type="button" onClick={() => (window.__phRescue ? window.__phRescue() : location.reload())}
          className="mt-4 min-h-12 rounded-[var(--radius-btn)] bg-lime px-6 font-semibold text-on-lime">Load a fresh copy</button>
        <pre className="mt-5 whitespace-pre-wrap text-left text-[0.6875rem] text-mute">{String(e.message || e).slice(0, 400)}</pre>
      </div>
    )
  }
}
