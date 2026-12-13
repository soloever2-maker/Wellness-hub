import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getCaller, isAdmin } from '@/lib/server-auth'
import webPush from 'web-push'
import { sendToToken } from '@/lib/apns'
import { sendToToken as sendFcm } from '@/lib/fcm'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

webPush.setVapidDetails(
  'mailto:alignwithenjy@gmail.com',
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
  process.env.VAPID_PRIVATE_KEY!
)

export async function POST(request: Request) {
  try {
    const caller = await getCaller(request, supabase)
    if (!caller) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

    const { client_id, title, body, type = 'alert', url } = await request.json()

    // Members may only notify themselves; admins may notify anyone.
    if (!isAdmin(caller) && String(caller.id) !== String(client_id)) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }

    // ── 1. Web Push (browser / Android / PWA) — unchanged ──────
    const { data: subs } = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('client_id', client_id)

    let sent = false
    for (const sub of subs || []) {
      try {
        await webPush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ title, body, icon: '/icon-192x192.png', badge: '/icon-96x96.png', tag: `${type}_${Date.now()}`, data: { type, url: url || '/notifications' } })
        )
        sent = true
      } catch (err: any) {
        if (err.statusCode === 410) {
          await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
        }
      }
    }

    // ── 2. Native tokens (iOS → APNs, Android → FCM) ───────────
    const { data: tokens } = await supabase
      .from('device_tokens')
      .select('token, platform')
      .eq('client_id', client_id)

    const apnsResults: { token_start: string; platform: string; status: number; reason?: string }[] = []
    for (const row of tokens || []) {
      const isAndroid = row.platform === 'android'
      const result = isAndroid
        ? await sendFcm(row.token, { title, body, data: { type, url: url || '/notifications' } })
        : await sendToToken(row.token, { title, body, data: { type, url: url || '/notifications' } })

      apnsResults.push({ token_start: row.token.slice(0, 10), platform: row.platform || 'ios', status: result.status, reason: result.reason })
      if (result.ok) sent = true
      else if (
        result.status === 410 ||
        result.status === 404 ||
        result.reason === 'BadDeviceToken' ||
        result.reason === 'Unregistered' ||
        result.reason === 'DeviceTokenNotForTopic' ||
        result.reason === 'UNREGISTERED' ||
        result.reason === 'NOT_FOUND' ||
        result.reason === 'INVALID_ARGUMENT'
      ) {
        await supabase.from('device_tokens').delete().eq('token', row.token)
      }
    }

    // Log notification
    await supabase.from('notification_log').insert({
      client_id, type, channel: 'push', message: body,
      status: sent ? 'sent' : 'pending', sent_at: new Date().toISOString(),
    })

    return NextResponse.json({ ok: true, sent, apns: apnsResults })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
