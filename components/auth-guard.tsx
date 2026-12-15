'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import Image from 'next/image'
import { useRouter, usePathname } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'

const PUBLIC_ROUTES = ['/login']
const OPEN_ROUTES = ['/privacy']   // viewable with or without a session
const ADMIN_ONLY_ROUTES = ['/admin', '/select-role']

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [allowedPath, setAllowedPath] = useState<string | null>(null)
  const [retry, setRetry] = useState(false)
  const generation = useRef(0)

  // Session-scoped approval cache: the DB is asked ONCE per session,
  // not on every navigation. This keeps the strict approval gate
  // without the per-page network round-trip that made the app sluggish.
  const approvalCache = useRef<{ authId: string; role: string } | null>(null)

  const checkSession = useCallback(async () => {
    const attempt = ++generation.current
    setRetry(false)
    const unavailable = () => {
      if (attempt !== generation.current) return
      approvalCache.current = null
      setAllowedPath(null)
      setRetry(true)
    }
    // Open routes (e.g. privacy policy) render for everyone
    if (OPEN_ROUTES.includes(pathname)) {
      setAllowedPath(pathname)
      return
    }

    const result = await supabase.auth.getSession().catch(() => null)
    if (attempt !== generation.current) return
    if (!result || result.error) return unavailable()
    const { session } = result.data

    if (!session) {
      approvalCache.current = null
      if (!PUBLIC_ROUTES.includes(pathname)) {
        setAllowedPath(null)
        // Remember where they were going (e.g. a class opened from the
        // website) so login can bring them back there.
        const target = pathname + (typeof window !== 'undefined' ? window.location.search : '')
        router.replace(target && target !== '/' ? `/login?next=${encodeURIComponent(target)}` : '/login')
      } else {
        setAllowedPath(pathname)
      }
      return
    }

    // ⛔ APPROVAL GATE: a session alone is NOT enough — but we only
    // ask the database ONCE per session, then trust the cache.
    let cached = approvalCache.current
    if (!cached || cached.authId !== session.user.id) {
      // Only now do we block the UI while verifying
      setAllowedPath(null)
      const user = await getCurrentUser().catch(() => null)
      if (attempt !== generation.current) return
      // A missing profile can mean a temporary read failure. Never revoke
      // a session or grant access based on an inconclusive result.
      if (!user || user.auth_id !== session.user.id) return unavailable()
      if (user.status !== 'approved') {
        if (user.status !== 'pending' && user.status !== 'rejected') return unavailable()
        approvalCache.current = null
        const logout = await supabase.auth.signOut({ scope: 'local' }).catch(() => null)
        if (attempt !== generation.current) return
        if (!logout || logout.error) return unavailable()
        if (!PUBLIC_ROUTES.includes(pathname)) {
          router.replace('/login?pending=1')
        } else {
          setAllowedPath(pathname)
        }
        return
      }
      cached = { authId: session.user.id, role: user.role }
      approvalCache.current = cached
    }

    // Approved + on login page → admins pick a view, clients go home
    if (PUBLIC_ROUTES.includes(pathname)) {
      router.replace(cached.role === 'admin' ? '/select-role' : '/')
      return
    }

    // Admin-only routes → verify role (from cache — instant, no flash)
    if (ADMIN_ONLY_ROUTES.some(r => pathname.startsWith(r))) {
      if (cached.role !== 'admin') {
        router.replace('/')
        return
      }
    }

    setAllowedPath(pathname)
  }, [pathname, router])

  useEffect(() => {
    // 1. Initial check
    checkSession()

    // 2. Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'SIGNED_OUT') {
          generation.current++
          setRetry(false)
          approvalCache.current = null
          if (OPEN_ROUTES.includes(pathname)) return
          if (PUBLIC_ROUTES.includes(pathname)) {
            // Stay on login page and keep it visible
            setAllowedPath(pathname)
          } else {
            setAllowedPath(null)
            router.replace('/login')
          }
        } else if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session) {
          // On the login page, the page itself handles the redirect
          // (splash screen → select-role for admins). Don't race it.
          if (PUBLIC_ROUTES.includes(pathname)) return
          // Elsewhere: full check (profile + approval) — never blind-authorize
          if (approvalCache.current?.authId !== session.user.id) {
            approvalCache.current = null
            setAllowedPath(null)
          }
          const ticket = ++generation.current
          setTimeout(() => {
            if (ticket === generation.current) void checkSession()
          }, 0)
        }
      }
    )

    // 3. Handle page restored from bfcache (back button on mobile)
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) { checkSession() }
    }

    // 4. Handle visibility change (tab switch / app resume)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') { checkSession() }
    }

    // NOTE: popstate is handled by BackHandler — no listener here
    // to avoid race-condition (setAllowedPath(null) flash + double nav)
    window.addEventListener('pageshow', handlePageShow)
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      generation.current++
      subscription.unsubscribe()
      window.removeEventListener('pageshow', handlePageShow)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [pathname, router, checkSession])

  // NEVER show children until authorized — same look as app/loading.tsx
  if (retry && !OPEN_ROUTES.includes(pathname)) {
    return (
      <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-5 bg-[#F5F1E6] px-6 text-center text-[#13484d]">
        <p role="alert" className="max-w-sm text-xl">We couldn’t check your account. Check your connection and try again.</p>
        <button type="button" className="min-h-14 rounded-full bg-[#006D77] px-8 text-lg font-semibold text-white"
          onClick={() => void checkSession()}>Try again</button>
      </div>
    )
  }
  if (allowedPath !== pathname) {
    return (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center"
        style={{ background: 'linear-gradient(160deg, #F5F1E6 0%, #E0EEF0 50%, #EDD7C9 100%)' }}
      >
        <div className="flex flex-col items-center gap-5">
          <div className="animate-pulse" style={{ mixBlendMode: 'multiply', animationDuration: '2s' }}>
            <Image src="/icon-loader.png" alt="" width={100} height={100} className="object-contain" priority />
          </div>
          <div className="w-32 h-1 bg-[#006D77]/10 rounded-full overflow-hidden">
            <div className="h-full bg-gradient-to-r from-[#006D77] to-[#B8612A] rounded-full animate-loading-bar" />
          </div>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
