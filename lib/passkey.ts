import { startAuthentication } from '@simplewebauthn/browser'
import { supabase } from './supabase'
import { finishLogin } from './auth'
import { forgetWebPasskey, getSavedPasskeyId } from './biometric'

// ── Browser sign-in with a passkey (fingerprint / Face) ──────
// 1. Server sends a one-time challenge for this device's passkey.
// 2. The device asks for the fingerprint / Face and signs the challenge.
// 3. Server checks the signature and returns a one-time token.
// 4. The token opens a normal Supabase session, then the usual login checks run.
export async function signInWithPasskey(): Promise<
  | { ok: true; user: any }
  | { ok: false; error: string }
> {
  try {
    const optRes = await fetch('/api/passkey/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step: 'options', credentialId: getSavedPasskeyId() }),
    })
    const opt = await optRes.json().catch(() => ({}))
    if (!optRes.ok || !opt?.options) return { ok: false, error: opt?.error || 'Biometric sign in failed' }

    const assertion = await startAuthentication({ optionsJSON: opt.options })

    const verRes = await fetch('/api/passkey/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step: 'verify', challengeId: opt.challengeId, response: assertion }),
    })
    const ver = await verRes.json().catch(() => ({}))

    if (!verRes.ok || !ver?.tokenHash) {
      if (ver?.error === 'NOT_FOUND') {
        forgetWebPasskey()
        return {
          ok: false,
          error: 'Biometric login is no longer set up on this device. Sign in with your password, then turn it on again from your Profile.',
        }
      }
      if (ver?.error === 'PENDING' || ver?.error === 'REJECTED') throw new Error(ver.error)
      return { ok: false, error: ver?.error || 'Biometric sign in failed' }
    }

    const { data, error } = await supabase.auth.verifyOtp({ token_hash: ver.tokenHash, type: 'magiclink' })
    if (error || !data.user) return { ok: false, error: 'Biometric sign in failed. Please sign in with your password.' }

    const { user } = await finishLogin(data.user.id, data.session)
    return { ok: true, user }
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string }
    if (e?.message === 'PENDING' || e?.message === 'REJECTED') throw err
    if (e?.name === 'NotAllowedError') return { ok: false, error: 'Biometric cancelled' }
    return { ok: false, error: e?.message ?? 'Biometric verification failed' }
  }
}
