import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// ── Server helpers for passkey (WebAuthn) routes ─────────────

export function adminClient(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  )
}

export const RP_NAME = 'Align with Enjy'

// The passkey belongs to the domain that serves the request
// (production, preview or localhost). The browser's Origin header
// must match it, so a request from another site is refused.
export function relyingParty(request: Request): { rpID: string; origin: string } | null {
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .trim()
  if (!host) return null
  const hostname = host.split(':')[0]
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1'
  const origin = `${isLocal ? 'http' : 'https'}://${host}`

  const sentOrigin = request.headers.get('origin')
  if (sentOrigin && sentOrigin !== origin) return null

  return { rpID: hostname, origin }
}

// Signed-in Supabase auth user from the Authorization header.
export async function authUserFromRequest(request: Request, admin: SupabaseClient) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim()
  if (!token) return null
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) return null
  return data.user
}

export async function clearExpiredChallenges(admin: SupabaseClient) {
  await admin.from('passkey_challenges').delete().lt('expires_at', new Date().toISOString())
}
