'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

// Mark entries created during this app session, without trapping browser Back.
export function BackHandler() {
  const pathname = usePathname()
  const search = useSearchParams()
  const lastUrl = useRef('')
  const index = useRef(0)
  const popped = useRef(false)
  const url = pathname + (search.toString() ? `?${search.toString()}` : '')

  useEffect(() => {
    const onPop = () => { popped.current = true }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    if (lastUrl.current === url) return
    try {
    const existing = window.history.state?.__alignHistory
    const session = sessionStorage.getItem('align_history_session') || crypto.randomUUID()
    sessionStorage.setItem('align_history_session', session)
    if (existing?.session === session && (popped.current || !lastUrl.current)) {
      index.current = existing.index
    } else if (lastUrl.current && !popped.current) {
      index.current += 1
    }
    window.history.replaceState({ ...window.history.state, __alignHistory: { session, index: index.current } }, '', window.location.href)
    lastUrl.current = url
    popped.current = false
    } catch {
      // Restricted storage should never block the rest of the app.
    }
  }, [url])
  return null
}

export function canGoBackInApp() {
  try {
    const marker = window.history.state?.__alignHistory
    return marker?.session === sessionStorage.getItem('align_history_session') && marker.index > 0
  } catch { return false }
}

export function goBackInApp(router: { back: () => void; push: (url: string) => void }, fallback: string) {
  if (canGoBackInApp()) router.back()
  else router.push(fallback)
}
