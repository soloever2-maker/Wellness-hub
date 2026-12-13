import { NextResponse } from 'next/server'
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server'
import { isoBase64URL } from '@simplewebauthn/server/helpers'
import { adminClient, clearExpiredChallenges, relyingParty } from '@/lib/passkey-server'

// Sign in with a passkey (fingerprint / Face).
//   { step: 'options', credentialId }            → WebAuthn request options
//   { step: 'verify', challengeId, response }    → one-time token to open a session
// No password is stored or sent anywhere in this flow.
export async function POST(request: Request) {
  try {
    const rp = relyingParty(request)
    if (!rp) return NextResponse.json({ error: 'Invalid origin' }, { status: 400 })

    const admin = adminClient()
    const body = await request.json().catch(() => ({}))

    if (body.step === 'options') {
      await clearExpiredChallenges(admin)

      const credentialId = typeof body.credentialId === 'string' ? body.credentialId : ''
      const allow: { id: string; transports?: any }[] = []
      if (credentialId) {
        const { data: cred } = await admin
          .from('passkey_credentials')
          .select('id, transports')
          .eq('id', credentialId)
          .eq('rp_id', rp.rpID)
          .maybeSingle()
        if (cred) allow.push({ id: cred.id as string, transports: cred.transports || [] })
      }

      const options = await generateAuthenticationOptions({
        rpID: rp.rpID,
        allowCredentials: allow,
        userVerification: 'required',
      })

      const { data: row, error } = await admin
        .from('passkey_challenges')
        .insert({ kind: 'login', challenge: options.challenge, rp_id: rp.rpID })
        .select('id')
        .single()
      if (error || !row) return NextResponse.json({ error: 'Could not start sign in' }, { status: 500 })

      return NextResponse.json({ challengeId: row.id, options })
    }

    if (body.step === 'verify') {
      const { challengeId, response } = body
      if (!challengeId || !response?.id) {
        return NextResponse.json({ error: 'Missing data' }, { status: 400 })
      }

      // Single use: read and delete the challenge
      const { data: challenge } = await admin
        .from('passkey_challenges')
        .delete()
        .eq('id', challengeId)
        .eq('kind', 'login')
        .select('challenge, rp_id, expires_at')
        .maybeSingle()
      if (!challenge || challenge.rp_id !== rp.rpID || new Date(challenge.expires_at) < new Date()) {
        return NextResponse.json({ error: 'Sign in expired. Please try again.' }, { status: 400 })
      }

      const { data: cred } = await admin
        .from('passkey_credentials')
        .select('id, auth_user_id, public_key, counter, transports, rp_id')
        .eq('id', response.id)
        .maybeSingle()
      if (!cred || cred.rp_id !== rp.rpID) {
        return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 })
      }

      const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        credential: {
          id: cred.id,
          publicKey: isoBase64URL.toBuffer(cred.public_key),
          counter: Number(cred.counter) || 0,
          transports: cred.transports || [],
        },
        requireUserVerification: true,
      })
      if (!verification.verified) {
        return NextResponse.json({ error: 'Biometric verification failed' }, { status: 401 })
      }

      await admin
        .from('passkey_credentials')
        .update({
          counter: verification.authenticationInfo.newCounter,
          last_used_at: new Date().toISOString(),
        })
        .eq('id', cred.id)

      // Same account checks as password login
      const { data: profile } = await admin
        .from('users')
        .select('status')
        .eq('auth_id', cred.auth_user_id)
        .maybeSingle()
      if (!profile) return NextResponse.json({ error: 'User profile not found' }, { status: 404 })
      if (profile.status === 'pending') return NextResponse.json({ error: 'PENDING' }, { status: 403 })
      if (profile.status === 'rejected') return NextResponse.json({ error: 'REJECTED' }, { status: 403 })

      // Mint a one-time sign-in token (no email is sent). The browser
      // exchanges it for a normal Supabase session with verifyOtp().
      const { data: authUser } = await admin.auth.admin.getUserById(cred.auth_user_id)
      const email = authUser?.user?.email
      if (!email) return NextResponse.json({ error: 'User not found' }, { status: 404 })

      const { data: link, error: linkError } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email,
      })
      const tokenHash = link?.properties?.hashed_token
      if (linkError || !tokenHash) {
        return NextResponse.json({ error: 'Could not sign in' }, { status: 500 })
      }

      return NextResponse.json({ ok: true, tokenHash })
    }

    return NextResponse.json({ error: 'Unknown step' }, { status: 400 })
  } catch (err) {
    console.error('passkey login error:', err)
    return NextResponse.json({ error: 'Biometric sign in failed' }, { status: 500 })
  }
}
