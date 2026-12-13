import { supabase } from './supabase'

// JSON headers plus the signed-in user's access token, for calls to
// API routes that check who is calling.
export async function authJsonHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`
  } catch { /* no session — the route will answer 401 */ }
  return headers
}
