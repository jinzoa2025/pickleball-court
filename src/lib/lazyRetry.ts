import { lazy, type ComponentType } from 'react'

/**
 * Load a screen's code. Right after an update the old copy of the app can ask for a file that is gone.
 * Then reload once to get the new copy. If it still fails, the crash screen offers a fresh copy.
 */
export function lazyRetry<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const m = await load()
      sessionStorage.removeItem('ph-chunk-retry')
      return m
    } catch (e) {
      const last = Number(sessionStorage.getItem('ph-chunk-retry') ?? 0)
      if (Date.now() - last > 30_000) {
        sessionStorage.setItem('ph-chunk-retry', String(Date.now()))
        location.reload()
        return new Promise<{ default: T }>(() => {})
      }
      throw e
    }
  })
}
