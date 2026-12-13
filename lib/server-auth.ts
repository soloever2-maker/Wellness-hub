import type { SupabaseClient } from '@supabase/supabase-js'

// ── Server-side caller check for API routes ──────────────────
// Reads the Supabase access token from the Authorization header,
// verifies it, and returns the caller's approved profile.
// Returns null when the token is missing, invalid or expired,
// or when the account is not approved.

export interface Caller {
  id: string
  role: 'client' | 'admin'
  status: string
}

export async function getCaller(request: Request, admin: SupabaseClient): Promise<Caller | null> {
  const authHeader = request.headers.get('authorization') || ''
  const token = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!token) return null

  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) return null

  const { data: profile } = await admin
    .from('users')
    .select('id, role, status')
    .eq('auth_id', data.user.id)
    .maybeSingle()

  if (!profile || profile.status !== 'approved') return null
  return profile as Caller
}

export function isAdmin(caller: Caller | null): boolean {
  return !!caller && caller.role === 'admin'
}
