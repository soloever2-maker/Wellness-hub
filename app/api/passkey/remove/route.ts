import { NextResponse } from 'next/server'
import { adminClient, authUserFromRequest } from '@/lib/passkey-server'

// Remove a passkey of the signed-in member (when biometric login is turned off).
export async function POST(request: Request) {
  try {
    const admin = adminClient()
    const user = await authUserFromRequest(request, admin)
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

    const body = await request.json().catch(() => ({}))
    const credentialId = typeof body.credentialId === 'string' ? body.credentialId : ''
    if (!credentialId) return NextResponse.json({ error: 'Missing credentialId' }, { status: 400 })

    await admin
      .from('passkey_credentials')
      .delete()
      .eq('id', credentialId)
      .eq('auth_user_id', user.id)

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('passkey remove error:', err)
    return NextResponse.json({ error: 'Could not remove' }, { status: 500 })
  }
}
