import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { updateStoredBiometricPassword } from './biometric'

// ── Phone → fake email (internal only) ───────────────────────
function phoneToEmail(phone: string): string {
  // Strip everything except digits
  const digits = phone.replace(/\D/g, '')
  // Normalize: remove country code prefix, keep 10 digits (1XXXXXXXXX)
  let local = digits
  if (local.startsWith('20') && local.length >= 12) local = local.slice(2)  // +201... → 1...
  if (local.startsWith('0') && local.length === 11) local = local.slice(1)  // 01...  → 1...
  return `${local}@alignwithenjy.app`
}

function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.startsWith('20') && digits.length >= 12) return `+${digits}`
  if (digits.startsWith('0') && digits.length === 11) return `+20${digits.slice(1)}`
  if (digits.length === 10) return `+20${digits}`
  return `+20${digits}`
}

// ── REGISTER ─────────────────────────────────────────────────
export async function registerUser(
  fullName: string,
  phone: string,
  password: string,
  dateOfBirth?: string          // ISO date string "YYYY-MM-DD"
) {
  // Validate full name — must have at least first + last name
  const nameParts = fullName.trim().split(/\s+/)
  if (nameParts.length < 2 || nameParts.some(p => p.length === 0)) {
    throw new Error('Please enter your first and last name.')
  }

  const normalizedPhone = normalizePhone(phone)
  const fakeEmail = phoneToEmail(phone)

  const metadata: Record<string, unknown> = {
    full_name: fullName,
    phone: normalizedPhone,
  }
  if (dateOfBirth) metadata.date_of_birth = dateOfBirth

  const { data: authData, error: authError } = await supabase.auth.signUp({
    email: fakeEmail,
    password,
    options: { data: metadata },
  })

  if (authError) {
    if (authError.message.includes('already registered')) {
      throw new Error('Phone number already registered. Try signing in.')
    }
    throw new Error(authError.message)
  }
  if (!authData.user) throw new Error('Registration failed')

  // ── Link auth user → existing users row ────────────────────
  // If admin pre-created the user in `users` table (auth_id = NULL),
  // stamp auth_id now so getCurrentUser() can find their profile.
  const updatePayload: Record<string, unknown> = { auth_id: authData.user.id }
  if (dateOfBirth) updatePayload.date_of_birth = dateOfBirth

  const { error: linkError } = await supabase
    .from('users')
    .update(updatePayload)
    .eq('phone', normalizedPhone)
    .is('auth_id', null)   // only update rows that aren't linked yet

  // linkError is non-fatal (e.g. no pre-existing row) — user stays pending
  if (linkError) console.warn('auth_id link skipped:', linkError.message)

  // Normal signup path: the DB trigger creates the users row with
  // auth_id ALREADY set, so the pre-created-row update above skips it —
  // and the trigger doesn't copy date_of_birth from the metadata.
  // Write it explicitly (must run BEFORE signOut, while a session exists)
  // so new members are never asked for their birth date a second time.
  if (dateOfBirth) {
    const { error: dobError } = await supabase
      .from('users')
      .update({ date_of_birth: dateOfBirth })
      .eq('auth_id', authData.user.id)
      .is('date_of_birth', null)
    if (dobError) console.warn('dob write skipped:', dobError.message)
  }

  // Notify Enjy about the new access request (best-effort)
  try {
    const token = authData.session?.access_token
    if (token) {
      await fetch('/api/push/notify-admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ kind: 'signup' }),
      })
    }
  } catch { /* never block registration on this */ }

  // ⛔ CRITICAL: supabase.auth.signUp() auto-creates a session, which
  // would let the user straight into the app before Enjy approves.
  // Kill the session — the account stays locked until approval.
  await supabase.auth.signOut()

  return { success: true }
}

// ── LOGIN ─────────────────────────────────────────────────────
export async function loginUser(phoneOrEmail: string, password: string) {
  let email = phoneOrEmail.trim()

  // If not an email → treat as phone → convert to fake email
  if (!email.includes('@')) {
    email = phoneToEmail(email)
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    if (error.message.includes('Invalid login')) {
      throw new Error('Wrong phone number or password.')
    }
    throw new Error(error.message)
  }
  if (!data.user) throw new Error('Login failed')

  return finishLogin(data.user.id, data.session)
}

// ── AFTER SIGN-IN ────────────────────────────────────────────
// Shared by password login and passkey (fingerprint / Face) login:
// loads the profile, enforces approval, and moves push to this account.
export async function finishLogin(authUserId: string, session: Session | null) {
  const data = { session }

  const { data: profile, error: profileError } = await supabase
    .from('users')
    .select('*')
    .eq('auth_id', authUserId)
    .single()

  if (profileError) throw new Error('User profile not found')

  if (profile.status === 'pending') {
    await supabase.auth.signOut()
    throw new Error('PENDING')
  }

  if (profile.status === 'rejected') {
    await supabase.auth.signOut()
    throw new Error('REJECTED')
  }

  if (typeof window !== 'undefined') {
    localStorage.setItem('saved_role', profile.role)

    // "The browser belongs to its last resident": if this browser already
    // has push notifications enabled, transfer the subscription to the
    // account that just signed in (fire-and-forget — never blocks login).
    try {
      if ('serviceWorker' in navigator && 'PushManager' in window) {
        navigator.serviceWorker.ready
          .then(reg => reg.pushManager.getSubscription())
          .then(sub => {
            if (!sub) return
            const { endpoint, keys } = sub.toJSON() as { endpoint?: string; keys?: { p256dh: string; auth: string } }
            if (!endpoint || !keys) return
            return fetch('/api/push/subscribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
              body: JSON.stringify({ endpoint, p256dh: keys.p256dh, auth: keys.auth, client_id: profile.id }),
            })
          })
          .catch(() => { /* silent */ })
      }
    } catch { /* silent */ }
  }

  return { user: profile, session: data.session }
}

// ── CHANGE PASSWORD ──────────────────────────────────────────
export async function changePassword(currentPassword: string, newPassword: string) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.user?.email) throw new Error('Not signed in. Please log in again.')

  const email = session.user.email

  // 1. Verify current password (re-authenticate)
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email,
    password: currentPassword,
  })
  if (verifyError) throw new Error('Current password is incorrect.')

  // 2. Update to the new password
  const { error: updateError } = await supabase.auth.updateUser({ password: newPassword })
  if (updateError) {
    if (updateError.message.toLowerCase().includes('different')) {
      throw new Error('New password must be different from the current one.')
    }
    if (updateError.message.toLowerCase().includes('at least')) {
      throw new Error('Password is too short.')
    }
    throw new Error(updateError.message)
  }

  // 3. Keep biometric login in sync on this device (non-fatal)
  try { updateStoredBiometricPassword(newPassword) } catch { /* ignore */ }

  return { success: true }
}

// ── LOGOUT ────────────────────────────────────────────────────
export async function logoutUser() {
  await supabase.auth.signOut()
  if (typeof window !== 'undefined') {
    window.history.replaceState(null, '', '/login')
  }
}

// ── GET CURRENT USER ─────────────────────────────────────────
// Many components on one screen ask for the signed-in profile at the same
// time (home alone asked ~7 times). Share one request and keep the result
// for a few seconds; it is dropped on any sign-in/sign-out and after the
// member edits their own profile (invalidateCurrentUser).
const PROFILE_TTL_MS = 15_000
let profileCache: { authId: string; at: number; promise: Promise<any> } | null = null

export function invalidateCurrentUser() {
  profileCache = null
}

if (typeof window !== 'undefined') {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
      invalidateCurrentUser()
    }
  })
}

export async function getCurrentUser() {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) {
    profileCache = null
    return null
  }

  const authId = session.user.id
  const now = Date.now()
  if (profileCache && profileCache.authId === authId && now - profileCache.at < PROFILE_TTL_MS) {
    return profileCache.promise
  }

  const promise = (async () => {
    const { data: profile } = await supabase
      .from('users')
      .select('*')
      .eq('auth_id', authId)
      .single()
    return profile || null
  })()

  profileCache = { authId, at: now, promise }
  // Never keep a failed or empty lookup
  promise.then(
    (profile) => { if (!profile && profileCache?.promise === promise) profileCache = null },
    () => { if (profileCache?.promise === promise) profileCache = null },
  )
  return promise
}

// ── GET SESSION ──────────────────────────────────────────────
export async function getSession() {
  const { data: { session } } = await supabase.auth.getSession()
  return session
}
