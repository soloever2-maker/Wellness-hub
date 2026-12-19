'use client'
import {useMemberLanguage} from '@/components/member-locale'
// ============================================================
// انسخ الملف ده فوق القديم في المسار ده:
//   components/quick-actions.tsx
// (أضفت زرار Packages واضح في الصفحة الرئيسية للعميل)
// ============================================================

import Link from 'next/link'
import { Calendar, Package, MessageCircle, Tag, Sparkles, MapPin, HeartHandshake, Star } from 'lucide-react'

export function QuickActions() {
  const {l}=useMemberLanguage()
  return (
    <div className="space-y-2.5">

      {/* Primary — Book a Class */}
      <Link href="/schedule"
        className="flex items-center justify-center gap-3 w-full py-4 rounded-2xl font-bold text-base text-white shadow-lg shadow-[#006D77]/20 hover:opacity-90 active:scale-[0.98] transition-all"
        style={{ background: 'linear-gradient(135deg, #006D77 0%, #004E5C 100%)' }}
      >
        <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center">
          <Calendar className="w-4 h-4 text-white" />
        </div>
        {l('Book a Class','احجزي حصة')}
      </Link>

      {/* Secondary — 2x2 grid */}
      <div className="grid grid-cols-2 gap-2.5">
        <Link href="/my-package"
          className="flex flex-col items-center justify-center gap-1.5 py-3.5 bg-white border border-[#006D77]/20 text-[#006D77] rounded-2xl font-semibold text-xs hover:bg-[#E0EEF0] active:scale-[0.97] transition-all shadow-sm">
          <Package className="w-4 h-4" />
          {l('My Package','باقتي')}
        </Link>
        <Link href="/packages"
          className="flex flex-col items-center justify-center gap-1.5 py-3.5 bg-white border border-[#B8612A]/25 text-[#B8612A] rounded-2xl font-semibold text-xs hover:bg-[#B8612A]/5 active:scale-[0.97] transition-all shadow-sm">
          <Tag className="w-4 h-4" />
          {l('Packages','الباقات')}
        </Link>
        <Link href="/prepare"
          className="flex flex-col items-center justify-center gap-1.5 py-3.5 bg-white border border-[#B8612A]/25 text-[#B8612A] rounded-2xl font-semibold text-xs hover:bg-[#B8612A]/5 active:scale-[0.97] transition-all shadow-sm">
          <Sparkles className="w-4 h-4" />
          Enjy&apos;s Tips
        </Link>
        <a href="https://wa.me/201063751653" target="_blank" rel="noopener noreferrer"
          className="flex flex-col items-center justify-center gap-1.5 py-3.5 bg-white border border-[#25D366]/25 text-[#1a9e4a] rounded-2xl font-semibold text-xs hover:bg-[#25D366]/5 active:scale-[0.97] transition-all shadow-sm">
          <MessageCircle className="w-4 h-4" />
          {l('Contact','تواصلي معانا')}
        </a>
      </div>

      <section aria-labelledby="discover-heading" className="pt-3">
        <h2 id="discover-heading" className="text-lg font-bold text-foreground mb-2">{l('Explore with Enjy','اكتشفي مع إنجي')}</h2>
        <div className="grid gap-2">
          <Link href="/explore?tab=private" className="flex items-center gap-3 rounded-2xl bg-white border border-border p-4 text-foreground">
            <HeartHandshake className="w-5 h-5 text-[#006D77]" aria-hidden="true" /><span className="font-semibold">{l('Private sessions','جلسات خاصة')}</span>
          </Link>
          <Link href="/retreats" className="flex items-center gap-3 rounded-2xl bg-white border border-border p-4 text-foreground">
            <MapPin className="w-5 h-5 text-[#B8612A]" aria-hidden="true" /><span className="font-semibold">{l('Retreats','الرحلات')}</span>
          </Link>
          <Link href="/reviews" className="flex items-center gap-3 rounded-2xl bg-white border border-border p-4 text-foreground">
            <Star className="w-5 h-5 text-[#B8612A]" aria-hidden="true" /><span className="font-semibold">{l('Community reviews','آراء المشتركات')}</span>
          </Link>
        </div>
      </section>

    </div>
  )
}
