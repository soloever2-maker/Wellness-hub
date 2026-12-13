'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  Plus, MapPin, Calendar, Users, Edit2, Trash2,
  Globe, EyeOff, Loader2, Copy, CheckCircle, Bell, ChevronLeft, X, Check,
  Camera, Image as ImageIcon, Heart,
} from 'lucide-react'
import { AdminBottomNav } from '@/components/admin-bottom-nav'
import { ConfirmModal } from '@/components/confirm-modal'
import { supabase } from '@/lib/supabase'
import { authJsonHeaders } from '@/lib/auth-headers'
import Image from 'next/image'

type Retreat = {
  id: string
  title: string
  description: string
  location: string
  date: string
  end_date: string | null
  price: number | null
  capacity: number | null
  cover_image: string | null
  status: 'draft' | 'published'
  created_at: string
}

type FormData = {
  title: string
  description: string
  location: string
  date: string
  end_date: string
  price: string
  capacity: string
  cover_image: string
  status: 'draft' | 'published'
}

const EMPTY_FORM: FormData = {
  title: '', description: '', location: '',
  date: '', end_date: '', price: '', capacity: '',
  cover_image: '', status: 'draft',
}

export default function AdminRetreatsPage() {
  const router = useRouter()
  const [retreats,     setRetreats]     = useState<Retreat[]>([])
  const [loading,      setLoading]      = useState(true)
  const [showForm,     setShowForm]     = useState(false)
  const [editingId,    setEditingId]    = useState<string | null>(null)
  const [form,         setForm]         = useState<FormData>(EMPTY_FORM)
  const [saving,       setSaving]       = useState(false)
  const [deleting,     setDeleting]     = useState<string | null>(null)
  const [notifying,    setNotifying]    = useState<string | null>(null)
  const [copiedId,     setCopiedId]     = useState<string | null>(null)
  const [notifyDone,   setNotifyDone]   = useState<string | null>(null)
  const [uploadingCover, setUploadingCover] = useState(false)
  // Interested-clients viewer
  const [interestsFor, setInterestsFor] = useState<string | null>(null)
  const [interestsList, setInterestsList] = useState<{ name: string; phone: string; when: string }[]>([])
  const [interestsLoading, setInterestsLoading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingCover(true)
    try {
      const ext = file.name.split('.').pop()
      const path = `${Date.now()}.${ext}`
      const { error } = await supabase.storage
        .from('retreat-covers')
        .upload(path, file, { upsert: true })
      if (error) throw error
      const { data: { publicUrl } } = supabase.storage
        .from('retreat-covers')
        .getPublicUrl(path)
      setForm(f => ({ ...f, cover_image: publicUrl }))
    } catch (err) {
      console.error('Upload failed:', err)
    } finally {
      setUploadingCover(false)
    }
  }

  const fetchRetreats = async () => {
    const { data } = await supabase
      .from('retreats')
      .select('*')
      .order('date', { ascending: true })
    if (data) setRetreats(data)
    setLoading(false)
  }

  useEffect(() => { fetchRetreats() }, [])

  const openNew = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setShowForm(true)
  }

  const openEdit = (r: Retreat) => {
    setEditingId(r.id)
    setForm({
      title:       r.title       || '',
      description: r.description || '',
      location:    r.location    || '',
      date:        r.date ? r.date.split('T')[0] : '',
      end_date:    r.end_date ? r.end_date.split('T')[0] : '',
      price:       r.price    != null ? String(r.price)    : '',
      capacity:    r.capacity != null ? String(r.capacity) : '',
      cover_image: r.cover_image || '',
      status:      r.status,
    })
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.title || !form.date) return
    setSaving(true)

    const wasPublished = editingId
      ? retreats.find(r => r.id === editingId)?.status === 'published'
      : false

    const payload = {
      title:       form.title,
      description: form.description || null,
      location:    form.location    || null,
      date:        form.date,
      end_date:    form.end_date    || null,
      price:       form.price       ? parseFloat(form.price)   : null,
      capacity:    form.capacity    ? parseInt(form.capacity)   : null,
      cover_image: form.cover_image || null,
      status:      form.status,
    }

    let savedId = editingId
    if (editingId) {
      await supabase.from('retreats').update(payload).eq('id', editingId)
    } else {
      const { data } = await supabase.from('retreats').insert(payload).select('id').single()
      savedId = data?.id ?? null
    }

    // Auto-notify all clients if newly published
    if (form.status === 'published' && !wasPublished && savedId) {
      await sendNotification(savedId, form.title, true)
    }

    await fetchRetreats()
    setSaving(false)
    setShowForm(false)
  }

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const handleDelete = async (id: string) => {
    setConfirmDeleteId(null)
    setDeleting(id)
    await supabase.from('retreats').delete().eq('id', id)
    await fetchRetreats()
    setDeleting(null)
  }

  const sendNotification = async (id: string, title: string, silent = false) => {
    if (!silent) setNotifying(id)
    try {
      // Get all client IDs
      const { data: clients } = await supabase
        .from('users').select('id').eq('role', 'client').eq('status', 'approved')
      const clientIds = clients?.map(c => c.id) ?? []
      if (!clientIds.length) return

      await fetch('/api/push/broadcast', {
        method: 'POST',
        headers: await authJsonHeaders(),
        body: JSON.stringify({
          clientIds,
          title: '✨ New Retreat Announced',
          body: title,
          data: { type: 'retreat', retreatId: id },
        }),
      })

      if (!silent) {
        setNotifyDone(id)
        setTimeout(() => setNotifyDone(null), 3000)
      }
    } finally {
      if (!silent) setNotifying(null)
    }
  }

  const openInterests = async (retreatId: string) => {
    setInterestsFor(retreatId)
    setInterestsLoading(true)
    setInterestsList([])
    const { data } = await supabase
      .from('retreat_interests')
      .select('created_at, users:client_id ( full_name, phone )')
      .eq('retreat_id', retreatId)
      .order('created_at', { ascending: false })
    const list = (data || []).map((row: any) => ({
      name: row.users?.full_name || 'Unknown',
      phone: row.users?.phone || '',
      when: new Date(row.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    }))
    setInterestsList(list)
    setInterestsLoading(false)
  }

  const copyLink = async (id: string) => {
    const url = `${window.location.origin}/retreats/${id}`
    await navigator.clipboard.writeText(url)
    setCopiedId(id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  return (
    <main className="bg-background min-h-screen pb-28">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-background border-b border-border px-4 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => router.push('/admin/more')} className="w-8 h-8 rounded-full bg-muted flex items-center justify-center">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="font-bold text-foreground">Retreats</h1>
            <p className="text-xs text-muted-foreground">{retreats.length} retreats</p>
          </div>
        </div>
        <button
          onClick={openNew}
          className="flex items-center gap-1.5 px-3 py-2 bg-[#006D77] text-white rounded-xl text-sm font-semibold"
        >
          <Plus className="w-4 h-4" /> New
        </button>
      </div>

      <div className="px-4 py-4 space-y-3 max-w-lg mx-auto">
        {loading ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 rounded-full border-4 border-[#006D77] border-t-transparent animate-spin" />
          </div>
        ) : retreats.length === 0 ? (
          <div className="flex flex-col items-center py-16 gap-3 text-center">
            <MapPin className="w-10 h-10 text-muted-foreground/40" />
            <p className="font-semibold text-foreground">No retreats yet</p>
            <p className="text-sm text-muted-foreground">Tap "New" to create your first retreat.</p>
          </div>
        ) : (
          retreats.map(r => (
            <div key={r.id} className="bg-white border border-border rounded-2xl p-4 shadow-sm">
              {/* Status + Title */}
              <div className="flex items-start justify-between gap-2 mb-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      r.status === 'published'
                        ? 'bg-green-100 text-green-700'
                        : 'bg-amber-100 text-amber-700'
                    }`}>
                      {r.status === 'published' ? 'Published' : 'Draft'}
                    </span>
                  </div>
                  <h3 className="font-bold text-foreground">{r.title}</h3>
                  {r.location && (
                    <div className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
                      <MapPin className="w-3 h-3" />{r.location}
                    </div>
                  )}
                  <div className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
                    <Calendar className="w-3 h-3" />
                    {new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => openEdit(r)} className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center">
                    <Edit2 className="w-3.5 h-3.5 text-muted-foreground" />
                  </button>
                  <button
                    onClick={() => setConfirmDeleteId(r.id)}
                    disabled={deleting === r.id}
                    className="w-8 h-8 rounded-lg bg-red-50 flex items-center justify-center"
                  >
                    {deleting === r.id
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin text-red-400" />
                      : <Trash2 className="w-3.5 h-3.5 text-red-400" />
                    }
                  </button>
                </div>
              </div>

              {/* Actions */}
              {r.status === 'published' && (
                <div className="flex gap-2 pt-3 border-t border-border">
                  {/* Copy Link */}
                  <button
                    onClick={() => copyLink(r.id)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-border rounded-xl text-xs font-medium text-foreground active:scale-[0.97] transition-all"
                  >
                    {copiedId === r.id
                      ? <><CheckCircle className="w-3.5 h-3.5 text-green-500" /> Copied!</>
                      : <><Copy className="w-3.5 h-3.5" /> Copy Link</>
                    }
                  </button>

                  {/* Notify */}
                  <button
                    onClick={() => sendNotification(r.id, r.title)}
                    disabled={notifying === r.id}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-[#006D77]/10 border border-[#006D77]/20 rounded-xl text-xs font-medium text-[#006D77] active:scale-[0.97] transition-all"
                  >
                    {notifying === r.id
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      : notifyDone === r.id
                      ? <><CheckCircle className="w-3.5 h-3.5" /> Sent!</>
                      : <><Bell className="w-3.5 h-3.5" /> Notify All</>
                    }
                  </button>

                  {/* Interested clients */}
                  <button
                    onClick={() => openInterests(r.id)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-[#B8612A]/10 border border-[#B8612A]/20 rounded-xl text-xs font-medium text-[#B8612A] active:scale-[0.97] transition-all"
                  >
                    <Heart className="w-3.5 h-3.5" /> Interested
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Interested Clients Modal */}
      {interestsFor && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end" onClick={() => setInterestsFor(null)}>
          <div className="bg-background w-full rounded-t-3xl max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 bg-background border-b border-border px-4 py-4 flex items-center justify-between rounded-t-3xl">
              <div className="flex items-center gap-2">
                <Heart className="w-5 h-5 text-[#B8612A]" />
                <h2 className="font-bold text-foreground">Interested ({interestsList.length})</h2>
              </div>
              <button onClick={() => setInterestsFor(null)} className="w-8 h-8 rounded-full bg-muted flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4">
              {interestsLoading ? (
                <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-[#006D77]" /></div>
              ) : interestsList.length === 0 ? (
                <p className="text-center text-sm text-muted-foreground py-8">No one has shown interest yet.</p>
              ) : (
                <div className="space-y-2">
                  {interestsList.map((it, i) => (
                    <div key={i} className="flex items-center justify-between bg-white border border-border rounded-xl px-4 py-3">
                      <div>
                        <p className="text-sm font-semibold text-foreground">{it.name}</p>
                        <p className="text-xs text-muted-foreground">{it.phone}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">{it.when}</span>
                        {it.phone && (
                          <a href={`https://wa.me/${it.phone.replace(/[^0-9]/g, '')}`} target="_blank" rel="noopener noreferrer"
                            className="px-2.5 py-1 bg-[#25D366]/10 text-[#128C7E] rounded-lg text-[11px] font-medium">
                            WhatsApp
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Form Sheet */}
      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end">
          <div className="bg-background w-full rounded-t-3xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 bg-background border-b border-border px-4 py-4 flex items-center justify-between rounded-t-3xl">
              <h2 className="font-bold text-foreground">{editingId ? 'Edit Retreat' : 'New Retreat'}</h2>
              <button onClick={() => setShowForm(false)} className="w-8 h-8 rounded-full bg-muted flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-4 space-y-4 pb-8">
              {/* Title */}
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">Title *</label>
                <input
                  value={form.title}
                  onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Sinai Sound Healing Retreat"
                  className="w-full border border-border rounded-xl px-3 py-3 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-[#006D77]/30"
                />
              </div>

              {/* Description */}
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">Description</label>
                <textarea
                  value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="Tell participants what to expect..."
                  rows={4}
                  className="w-full border border-border rounded-xl px-3 py-3 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-[#006D77]/30 resize-none"
                />
              </div>

              {/* Location */}
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">Location</label>
                <input
                  value={form.location}
                  onChange={e => setForm(f => ({ ...f, location: e.target.value }))}
                  placeholder="e.g. Dahab, South Sinai"
                  className="w-full border border-border rounded-xl px-3 py-3 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-[#006D77]/30"
                />
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">Start Date *</label>
                  <input
                    type="date"
                    value={form.date}
                    onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
                    className="w-full border border-border rounded-xl px-3 py-3 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-[#006D77]/30"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">End Date</label>
                  <input
                    type="date"
                    value={form.end_date}
                    onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))}
                    className="w-full border border-border rounded-xl px-3 py-3 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-[#006D77]/30"
                  />
                </div>
              </div>

              {/* Price + Capacity */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">Price (EGP)</label>
                  <input
                    type="number"
                    value={form.price}
                    onChange={e => setForm(f => ({ ...f, price: e.target.value }))}
                    placeholder="0"
                    className="w-full border border-border rounded-xl px-3 py-3 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-[#006D77]/30"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">Capacity</label>
                  <input
                    type="number"
                    value={form.capacity}
                    onChange={e => setForm(f => ({ ...f, capacity: e.target.value }))}
                    placeholder="e.g. 20"
                    className="w-full border border-border rounded-xl px-3 py-3 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-[#006D77]/30"
                  />
                </div>
              </div>

              {/* Cover Image Upload */}
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5 block">Cover Photo</label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleCoverUpload}
                />
                {form.cover_image ? (
                  <div className="relative rounded-xl overflow-hidden h-36">
                    <Image src={form.cover_image} alt="Cover" fill className="object-cover" sizes="500px" />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="absolute bottom-2 right-2 px-3 py-1.5 bg-black/60 text-white text-xs font-medium rounded-lg flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5" /> Change
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingCover}
                    className="w-full h-28 border-2 border-dashed border-border rounded-xl flex flex-col items-center justify-center gap-2 text-muted-foreground hover:border-[#006D77]/40 hover:text-[#006D77] transition-colors"
                  >
                    {uploadingCover
                      ? <Loader2 className="w-6 h-6 animate-spin" />
                      : <><ImageIcon className="w-6 h-6" /><span className="text-sm font-medium">Upload Cover Photo</span></>
                    }
                  </button>
                )}
              </div>

              {/* Status */}
              <div>
                <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 block">Status</label>
                <div className="flex gap-3">
                  {(['draft', 'published'] as const).map(s => (
                    <button
                      key={s}
                      onClick={() => setForm(f => ({ ...f, status: s }))}
                      className={`flex-1 py-3 rounded-xl text-sm font-semibold border transition-all ${
                        form.status === s
                          ? s === 'published'
                            ? 'bg-[#006D77] text-white border-[#006D77]'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-background text-muted-foreground border-border'
                      }`}
                    >
                      {s === 'published' ? '🌐 Published' : '📝 Draft'}
                    </button>
                  ))}
                </div>
                {form.status === 'published' && !editingId && (
                  <p className="text-xs text-[#006D77] mt-2 text-center">
                    ✨ Clients will be notified automatically when you save
                  </p>
                )}
              </div>

              {/* Save */}
              <button
                onClick={handleSave}
                disabled={saving || !form.title || !form.date}
                className="w-full py-3.5 bg-[#006D77] text-white rounded-xl font-semibold flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.98] transition-all"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Retreat'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!confirmDeleteId}
        title="Delete This Retreat?"
        message="This will permanently remove the retreat and its image. This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={() => confirmDeleteId && handleDelete(confirmDeleteId)}
        onCancel={() => setConfirmDeleteId(null)}
      />

      <AdminBottomNav activePage="more" />
    </main>
  )
}
