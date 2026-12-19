'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { canGoBackInApp } from './back-handler'
import type { ReactNode } from 'react'

export function BackLink({ fallback = '/', className, children }: { fallback?: string; className?: string; children: ReactNode }) {
  const router = useRouter()
  return <Link href={fallback} className={className} aria-label="Go back" onClick={event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (canGoBackInApp()) { event.preventDefault(); router.back() }
  }}>{children}</Link>
}
