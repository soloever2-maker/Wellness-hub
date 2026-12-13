import { NextResponse } from 'next/server'
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from '@simplewebauthn/server'
import { isoBase64URL, isoUint8Array } from '@simplewebauthn/server/helpers'
import {
  adminClient,
  authUserFromRequest,
  clearExpiredChallenges,
  relyingParty,
  RP_NAME,
} from '@/lib/passkey-server'

// Register a passkey (fingerprint / Face) for the signed-in member.
//   { step: 'options' }                         → WebAuthn creation options
//   { step: 'verify', challengeId, response }   → saves the passkey
export async function POST(request: Request) {
  try {
    const rp = relyingParty(request)
    if (!rp) return NextResponse.json({ error: 'Invalid origin' }, { status: 400 })

    const admin = adminClient()
    const user = await authUserFromRequest(request, admin)
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

    const { data: profile } = await admin
      .from('users')
      .select('status')
      .eq('auth_id', user.id)
      .maybeSingle()
    if (!profile || profile.status !== 'approved') {
      return NextResponse.json({ error: 'Account not approved' }, { status: 403 })
    }

    const body = await request.json().catch(() => ({}))

    if (body.step === 'options') {
      await clearExpiredChallenges(admin)

      const { data: existing } = await admin
        .from('passkey_credentials')
        .select('id, transports')
        .eq('auth_user_id', user.id)
        .eq('rp_id', rp.rpID)

      const label = user.email || user.id
      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: rp.rpID,
        userID: isoUint8Array.fromUTF8String(user.id),
        userName: label,
        userDisplayName: label,
        attestationType: 'none',
        excludeCredentials: (existing || []).map((c) => ({
          id: c.id as string,
          transports: (c.transports || []) as any,
        })),
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'preferred',
          userVerification: 'required',
        },
      })

      const { data: row, error } = await admin
        .from('passkey_challenges')
        .insert({ auth_user_id: user.id, kind: 'register', challenge: options.challenge, rp_id: rp.rpID })
        .select('id')
        .single()
      if (error || !row) return NextResponse.json({ error: 'Could not start setup' }, { status: 500 })

      return NextResponse.json({ challengeId: row.id, options })
    }

    if (body.step === 'verify') {
      const { challengeId, response } = body
      if (!challengeId || !response) {
        return NextResponse.json({ error: 'Missing data' }, { status: 400 })
      }

      // Single use: read and delete the challenge
      const { data: challenge } = await admin
        .from('passkey_challenges')
        .delete()
        .eq('id', challengeId)
        .eq('auth_user_id', user.id)
        .eq('kind', 'register')
        .select('challenge, rp_id, expires_at')
        .maybeSingle()
      if (!challenge || challenge.rp_id !== rp.rpID || new Date(challenge.expires_at) < new Date()) {
        return NextResponse.json({ error: 'Setup expired. Please try again.' }, { status: 400 })
      }

      const verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
      })
      if (!verification.verified || !verification.registrationInfo) {
        return NextResponse.json({ error: 'Biometric setup failed' }, { status: 400 })
      }

      const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo
      const { error } = await admin.from('passkey_credentials').upsert({
        id: credential.id,
        auth_user_id: user.id,
        public_key: isoBase64URL.fromBuffer(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports || [],
        rp_id: rp.rpID,
        device_type: credentialDeviceType,
        backed_up: credentialBackedUp,
      })
      if (error) return NextResponse.json({ error: 'Could not save biometric login' }, { status: 500 })

      return NextResponse.json({ ok: true, credentialId: credential.id })
    }

    return NextResponse.json({ error: 'Unknown step' }, { status: 400 })
  } catch (err) {
    console.error('passkey register error:', err)
    return NextResponse.json({ error: 'Biometric setup failed' }, { status: 500 })
  }
}
