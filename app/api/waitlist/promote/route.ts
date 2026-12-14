import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getCaller } from '@/lib/server-auth'
import webPush from 'web-push'
import { sendApnsToClient } from '@/lib/apns'
import { sendFcmToClient } from '@/lib/fcm'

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

    const { session_id } = await request.json()
    if (!session_id) return NextResponse.json({ error: 'Missing session_id' }, { status: 400 })

    // The class must still be upcoming, not cancelled, and have a free spot
    const { data: classSession } = await supabase
      .from('class_sessions')
      .select('start_time, max_capacity, booked_count, is_cancelled')
      .eq('id', session_id)
      .maybeSingle()
    if (
      !classSession ||
      classSession.is_cancelled ||
      new Date(classSession.start_time).getTime() <= Date.now() ||
      (classSession.booked_count ?? 0) >= (classSession.max_capacity ?? 0)
    ) {
      return NextResponse.json({ promoted: false })
    }

    // First person on the waitlist (in the order they joined) who isn't
    // already booked into this class
    const { data: queue } = await supabase
      .from('waitlist')
      .select('id, client_id')
      .eq('session_id', session_id)
      .eq('status', 'waiting')
      .order('joined_at', { ascending: true })
      .limit(20)

    let waitlisted: { id: string; client_id: string } | null = null
    let pkg: { id: string; sessions_remaining: number } | null = null
    for (const entry of queue || []) {
      const { data: existing } = await supabase
        .from('bookings')
        .select('id')
        .eq('session_id', session_id)
        .eq('client_id', entry.client_id)
        .neq('status', 'cancelled')
        .limit(1)
        .maybeSingle()
      if (existing) {
        // Already in the class (booked directly) — take them off the waitlist
        await supabase.from('waitlist').update({ status: 'booked' }).eq('id', entry.id)
        continue
      }
      // Only someone with a usable package (active, sessions left, not
      // expired) can take the spot. Anyone else stays on the waitlist and
      // the next person in line is checked.
      const { data: entryPkg } = await supabase
        .from('client_packages')
        .select('id, sessions_remaining')
        .eq('client_id', entry.client_id)
        .eq('status', 'active')
        .gt('sessions_remaining', 0)
        .gte('expiry_date', new Date().toISOString())
        .order('expiry_date')
        .limit(1)
        .maybeSingle()
      if (!entryPkg) continue

      waitlisted = entry
      pkg = entryPkg
      break
    }

    if (!waitlisted || !pkg) return NextResponse.json({ promoted: false })

    // Create confirmed booking
    const { error } = await supabase.from('bookings').insert({
      session_id,
      client_id: waitlisted.client_id,
      client_package_id: pkg.id,
      status: 'confirmed',
    })

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    // Decrement sessions_remaining
    await supabase.from('client_packages')
      .update({ sessions_remaining: pkg.sessions_remaining - 1 })
      .eq('id', pkg.id)

    // Mark as booked in the waitlist ('promoted' is not an allowed status)
    await supabase.from('waitlist').update({ status: 'booked' }).eq('id', waitlisted.id)

    // Get session info for notification
    const { data: session } = await supabase
      .from('class_sessions')
      .select('start_time, class_type:class_types(name)')
      .eq('id', session_id)
      .single()

    if (session) {
      const className = (session.class_type as any)?.name || 'Class'
      const time = new Date(session.start_time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
      const date = new Date(session.start_time).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      const title = "🎉 You're in!"
      const body = `Your spot in ${className} on ${date} at ${time} is confirmed!`

      // ── Web Push subscriptions ────────────────────────────────
      const { data: subs } = await supabase
        .from('push_subscriptions')
        .select('endpoint, p256dh, auth')
        .eq('client_id', waitlisted.client_id)

      let sent = false
      for (const sub of subs || []) {
        try {
          await webPush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify({
              title,
              body,
              icon: '/icon-192x192.png',
              badge: '/icon-96x96.png',
              tag: `waitlist_promoted_${session_id}`,
              data: { type: 'waitlist_promoted', url: '/schedule' },
            })
          )
          sent = true
        } catch (err: any) {
          if (err.statusCode === 410) {
            await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
          }
        }
      }

      // ── Native iOS (APNs) + Android (FCM) ─────────────────────
      const okIos = await sendApnsToClient(supabase, waitlisted.client_id, {
        title,
        body,
        data: { type: 'waitlist_promoted', url: '/schedule' },
      })
      const okAndroid = await sendFcmToClient(supabase, waitlisted.client_id, {
        title,
        body,
        data: { type: 'waitlist_promoted', url: '/schedule' },
      })
      if (okIos || okAndroid) sent = true

      // Log — status reflects whether push actually landed
      await supabase.from('notification_log').insert({
        client_id: waitlisted.client_id,
        type: 'waitlist_promoted',
        channel: 'push',
        message: body,
        status: sent ? 'sent' : 'pending',
        sent_at: new Date().toISOString(),
      })
    }

    return NextResponse.json({ promoted: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
