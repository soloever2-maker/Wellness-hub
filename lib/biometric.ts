// Align with Enjy — Biometric Login (hybrid)
//
// Two implementations behind ONE public API:
//   • Native shell (iOS/Android via Capacitor) → @capgo/capacitor-native-biometric
//       Real device biometrics + secure Keychain (iOS) / Keystore (Android).
//       The fingerprint / Face ID gates the saved login in the secure store.
//   • Browser / PWA → passkeys (WebAuthn) verified by the server
//       (/api/passkey/*). No password is ever stored in the browser; the
//       server checks the passkey signature and opens a normal session.
//       See lib/passkey.ts for sign-in.
//
// The
// sync ones (isBiometricSupported/isBiometricEnabled/getSavedEmail) stay sync
// by reading a tiny localStorage flag (no secrets); the actual biometric prompt happens in
// the async enable/get functions.

import { supabase } from './supabase'
import { startRegistration } from '@simplewebauthn/browser'

const BIOMETRIC_KEY = 'align_bio'          // OLD web blob (held the password) — wiped on sight
const LEGACY_KEY = 'align_bio_legacy'      // web: { email } of a user who had the old web biometric
const PASSKEY_KEY = 'align_passkey'        // web: { email, credential_id } — no secret
const ROLE_KEY = 'saved_role'
const NATIVE_FLAG_KEY = 'align_bio_native' // native: stores { email } once enabled
const NATIVE_SERVER = 'alignwithenjy.app'  // keychain/keystore namespace

type StoredPasskey = {
  email: string
  credential_id: string
}

// ── Remove the old web blob that held the password ──────────────
// Keeps only the email so the login page can tell the member to turn
// biometric login on again. Runs before any read of web state.
function migrateLegacyWebBlob(): void {
  if (typeof window === 'undefined') return
  try {
    const raw = localStorage.getItem(BIOMETRIC_KEY)
    if (!raw) return
    let email = ''
    try { email = JSON.parse(raw)?.email || '' } catch { /* ignore */ }
    localStorage.removeItem(BIOMETRIC_KEY)
    if (!localStorage.getItem(PASSKEY_KEY)) {
      localStorage.setItem(LEGACY_KEY, JSON.stringify({ email }))
    }
  } catch { /* ignore */ }
}

// Wipe old password blobs as soon as this code loads on a device
migrateLegacyWebBlob()

function readPasskey(): StoredPasskey | null {
  if (typeof window === 'undefined') return null
  migrateLegacyWebBlob()
  try {
    const raw = localStorage.getItem(PASSKEY_KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    return p?.credential_id ? (p as StoredPasskey) : null
  } catch {
    return null
  }
}

export function getSavedPasskeyId(): string {
  return readPasskey()?.credential_id || ''
}

export function forgetWebPasskey(): void {
  if (typeof window === 'undefined') return
  localStorage.removeItem(PASSKEY_KEY)
}

// ── Native plugin access ────────────────────────────────────────
function getNativeBiometric(): any | null {
  if (typeof window === 'undefined') return null
  const cap = (window as any).Capacitor
  if (!cap?.isNativePlatform?.()) return null
  return cap?.Plugins?.NativeBiometric || null
}

// Browser / PWA (or an old app build without the native plugin):
// biometric login runs on server-verified passkeys.
export function isWebPasskeyMode(): boolean {
  return getNativeBiometric() === null
}

function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false
  const cap = (window as any).Capacitor
  return !!cap?.isNativePlatform?.()
}

// ── Feature detection ───────────────────────────────────────────
export function isBiometricSupported(): boolean {
  if (typeof window === 'undefined') return false
  if (isNativeShell()) return true // native plugin handles the real check
  return (
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator.credentials !== 'undefined'
  )
}

export async function isPlatformAuthenticatorAvailable(): Promise<boolean> {
  const native = getNativeBiometric()
  if (native) {
    try {
      const r = await native.isAvailable()
      return !!r?.isAvailable
    } catch {
      return false
    }
  }
  if (!isBiometricSupported()) return false
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch {
    return false
  }
}

// Enabled = we have a stored gate (native flag OR web passkey).
export function isBiometricEnabled(): boolean {
  if (typeof window === 'undefined') return false
  return !!localStorage.getItem(NATIVE_FLAG_KEY) || !!readPasskey()
}

// Is biometric actually usable on THIS platform right now?
// In the native shell, only the native flag counts — an old web (WebAuthn)
// blob left over from before the upgrade doesn't work here, so we don't show
// the biometric button for it (the user signs in with a password and re-enables).
// In the browser, a registered passkey is what counts.
export function isBiometricReady(): boolean {
  if (typeof window === 'undefined') return false
  if (isNativeShell()) return !!localStorage.getItem(NATIVE_FLAG_KEY)
  return !!readPasskey()
}

// Browser member who used the OLD web biometric (password-based) and
// hasn't turned on the new one yet. The login page keeps the button
// for them and explains how to turn it on again.
export function hasLegacyWebBiometric(): boolean {
  if (typeof window === 'undefined') return false
  if (isNativeShell()) return false
  if (readPasskey()) return false
  return !!localStorage.getItem(LEGACY_KEY)
}

export const LEGACY_WEB_BIOMETRIC_MESSAGE =
  "We've upgraded biometric login. Please sign in with your password once, then turn it on again from your Profile."


export function hasBiometricSession(): boolean {
  return isBiometricEnabled()
}

export function getSavedEmail(): string {
  try {
    const nativeRaw = localStorage.getItem(NATIVE_FLAG_KEY)
    if (nativeRaw) {
      const n = JSON.parse(nativeRaw)
      if (n?.email) return n.email
    }
    const passkey = readPasskey()
    if (passkey?.email) return passkey.email
    const legacyRaw = localStorage.getItem(LEGACY_KEY)
    if (legacyRaw) return JSON.parse(legacyRaw)?.email || ''
    return ''
  } catch {
    return ''
  }
}

export function getSavedRole(): string {
  return localStorage.getItem(ROLE_KEY) || 'client'
}

export function saveRole(role: string) {
  if (typeof window !== 'undefined') {
    localStorage.setItem(ROLE_KEY, role)
  }
}

export function saveEmail(_email: string) {
  // No-op — email is stored inside the biometric blob / native flag
}

// ── ENABLE ──────────────────────────────────────────────────────
// Native: store the login behind the device biometric gate.
// Web: register a passkey with the server (the password is not used).
export async function enableBiometricLogin(
  email: string,
  password: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const native = getNativeBiometric()

  if (native) {
    try {
      const avail = await native.isAvailable()
      if (!avail?.isAvailable) {
        return { ok: false, error: 'Biometric authentication is not set up on this device.' }
      }
      await native.verifyIdentity({
        reason: 'Enable biometric login',
        title: 'Align with Enjy',
        subtitle: 'Confirm your identity',
        description: 'Verify to enable fingerprint / Face login',
      })
      await native.setCredentials({ username: email, password, server: NATIVE_SERVER })
      localStorage.setItem(NATIVE_FLAG_KEY, JSON.stringify({ email }))
      return { ok: true }
    } catch (err: any) {
      const msg = err?.message || 'Biometric setup was cancelled'
      return { ok: false, error: msg }
    }
  }

  try {
    if (!isBiometricSupported()) {
      return { ok: false, error: 'Biometric not supported on this device' }
    }

    const { data: { session } } = await supabase.auth.getSession()
    const token = session?.access_token
    if (!token) return { ok: false, error: 'Session expired. Please log out and log in again.' }

    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }

    const optRes = await fetch('/api/passkey/register', {
      method: 'POST',
      headers,
      body: JSON.stringify({ step: 'options' }),
    })
    const opt = await optRes.json().catch(() => ({}))
    if (!optRes.ok || !opt?.options) return { ok: false, error: opt?.error || 'Setup failed' }

    const attestation = await startRegistration({ optionsJSON: opt.options })

    const verRes = await fetch('/api/passkey/register', {
      method: 'POST',
      headers,
      body: JSON.stringify({ step: 'verify', challengeId: opt.challengeId, response: attestation }),
    })
    const ver = await verRes.json().catch(() => ({}))
    if (!verRes.ok || !ver?.credentialId) return { ok: false, error: ver?.error || 'Setup failed' }

    const stored: StoredPasskey = { email, credential_id: ver.credentialId }
    localStorage.setItem(PASSKEY_KEY, JSON.stringify(stored))
    localStorage.removeItem(LEGACY_KEY)
    return { ok: true }
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string }
    if (e?.name === 'NotAllowedError') return { ok: false, error: 'Biometric setup was cancelled' }
    if (e?.name === 'InvalidStateError') return { ok: false, error: 'Biometric already registered on this device' }
    return { ok: false, error: e?.message ?? 'Setup failed' }
  }
}

export async function registerBiometric(email: string, password: string): Promise<boolean> {
  const result = await enableBiometricLogin(email, password)
  return result.ok
}

// ── AUTHENTICATE (native) — verify biometric then return the saved login ──
// In the browser use signInWithPasskey() from lib/passkey.ts instead.
export async function getCredentialsViaBiometric(): Promise<
  | { ok: true; email: string; password: string }
  | { ok: false; error: string }
> {
  const native = getNativeBiometric()

  if (native) {
    try {
      if (!localStorage.getItem(NATIVE_FLAG_KEY)) {
        return {
          ok: false,
          error: "We've upgraded biometric login. Please sign in with your email and password once, then re-enable it from your Profile.",
        }
      }
      const avail = await native.isAvailable()
      if (!avail?.isAvailable) {
        return { ok: false, error: 'Biometric authentication is not available right now.' }
      }
      await native.verifyIdentity({
        reason: 'Log in to Align with Enjy',
        title: 'Align with Enjy',
        subtitle: 'Biometric login',
        description: 'Verify to sign in',
      })
      const creds = await native.getCredentials({ server: NATIVE_SERVER })
      if (!creds?.username || !creds?.password) {
        return { ok: false, error: 'Saved login not found. Please sign in again.' }
      }
      return { ok: true, email: creds.username, password: creds.password }
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Biometric verification cancelled' }
    }
  }

  return { ok: false, error: LEGACY_WEB_BIOMETRIC_MESSAGE }
}

export async function authenticateWithBiometric(): Promise<boolean> {
  const result = await getCredentialsViaBiometric()
  return result.ok
}

// ── SYNC PASSWORD — called after a password change ──────────────
export async function updateStoredBiometricPassword(
  authenticatedEmail: string | undefined,
  newPassword: string,
): Promise<boolean> {
  if (typeof window === 'undefined' || !authenticatedEmail?.trim() || !newPassword) return false
  try {
    const native = getNativeBiometric()
    if (!native) {
      migrateLegacyWebBlob()
      return false
    }
    // The profile contact address and web passkey may belong to another user.
    // Only sync the account already enrolled in this device's native store.
    const raw = localStorage.getItem(NATIVE_FLAG_KEY)
    if (!raw) return false
    const email = JSON.parse(raw)?.email
    if (typeof email !== 'string' || email.trim().toLowerCase() !== authenticatedEmail.trim().toLowerCase()) return false
    await native.setCredentials({ username: email, password: newPassword, server: NATIVE_SERVER })
    return true
  } catch {
    // Local storage failures must not turn a valid login into an auth failure.
    return false
  }
}

// ── DISABLE ─────────────────────────────────────────────────────
export function disableBiometric(): void {
  if (typeof window === 'undefined') return

  const native = getNativeBiometric()
  if (native) {
    try {
      native.deleteCredentials({ server: NATIVE_SERVER }).catch(() => {})
    } catch { /* ignore */ }
  }
  // Web: remove this device's passkey from the server (best effort)
  const passkey = readPasskey()
  if (passkey) {
    supabase.auth.getSession()
      .then(({ data: { session } }) => {
        const token = session?.access_token
        if (!token) return
        return fetch('/api/passkey/remove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ credentialId: passkey.credential_id }),
        })
      })
      .catch(() => {})
  }

  localStorage.removeItem(NATIVE_FLAG_KEY)
  localStorage.removeItem(BIOMETRIC_KEY)
  localStorage.removeItem(PASSKEY_KEY)
  localStorage.removeItem(LEGACY_KEY)
}
