'use client'
import { useEffect, useRef, useState, useCallback } from 'react'
import { api, fmtDateTime } from '@/lib/api'
import { useChat, type ChatMsg, type ChatAttachmentInfo, type ScrutinyCheck } from '@/hooks/useChat'
import { useAuth } from '@/store/auth'
import {
  CHAT_FILE_ACCEPT,
  ChatAttachmentCard,
  formatBytes,
  getAttachmentCategoryLabel,
  getAutomatedStatusMeta,
  getFileCategoryLabel,
  getReviewStatusMeta,
  getRiskLevelMeta,
  validateChatFileSelection,
} from '@/components/shared/ChatAttachmentCard'
import { UploadScrutinyModal } from '@/components/shared/UploadScrutinyModal'
import {
  Send,
  MessageCircle,
  Search,
  Users,
  Trash2,
  Paperclip,
  UploadCloud,
  ShieldCheck,
  ShieldAlert,
  FileText,
  Film,
  Image as ImageIcon,
  X,
  RefreshCw,
  CheckCircle2,
  Lock,
  Eye,
  AlertCircle,
  Ban,
  Pencil,
  Check,
} from 'lucide-react'

interface Room {
  user: { _id: string; firstName: string; lastName: string; email: string }
  lastMessage: ChatMsg | null
  unreadCount: number
  pendingScrutinyCount?: number
}

interface UploadCounts {
  total: number
  pending: number
  approved: number
  flagged: number
  rejected: number
  blocked: number
}

const EMPTY_COUNTS: UploadCounts = {
  total: 0,
  pending: 0,
  approved: 0,
  flagged: 0,
  rejected: 0,
  blocked: 0,
}

export default function AdminChatPage() {
  const { toast } = useAuth()

  // ── Token: read client-side only ──────────────────────────────────────────
  const [token, setToken] = useState<string | null>(null)
  useEffect(() => {
    const t = typeof window !== 'undefined' ? localStorage.getItem('nexabank_token') : null
    setToken(t)
  }, [])

  // ── Mode & room / chat state ──────────────────────────────────────────────
  const [viewMode,     setViewMode]     = useState<'conversations' | 'scrutiny'>('conversations')
  const [rooms,        setRooms]        = useState<Room[]>([])
  const [activeRoom,   setActiveRoom]   = useState<Room | null>(null)
  const [roomMsgs,     setRoomMsgs]     = useState<ChatMsg[]>([])
  const [input,        setInput]        = useState('')
  const [search,       setSearch]       = useState('')
  const [loadingRooms, setLoadingRooms] = useState(true)

  // ── Composer upload state ─────────────────────────────────────────────────
  const [selectedFile,   setSelectedFile]   = useState<File | null>(null)
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null)
  const [uploading,      setUploading]      = useState(false)
  const [dragging,       setDragging]       = useState(false)
  const [blockAlert,     setBlockAlert]     = useState<{ summary: string; checks: ScrutinyCheck[] } | null>(null)

  // ── Upload Scrutiny Desk state ────────────────────────────────────────────
  const [uploads,        setUploads]        = useState<ChatAttachmentInfo[]>([])
  const [uploadCounts,   setUploadCounts]   = useState<UploadCounts>(EMPTY_COUNTS)
  const [loadingUploads, setLoadingUploads] = useState(false)
  const [uploadSearch,   setUploadSearch]   = useState('')
  const [filterRoomId,   setFilterRoomId]   = useState('')
  const [filterStatus,   setFilterStatus]   = useState<'all' | 'pending' | 'flagged' | 'approved' | 'rejected' | 'blocked'>('all')
  const [filterCategory, setFilterCategory] = useState<'all' | 'image' | 'video' | 'pdf' | 'word'>('all')
  const [actingUploadId, setActingUploadId] = useState<string | null>(null)

  // ── Scrutiny Inspector Modal ──────────────────────────────────────────────
  const [inspectingAtt, setInspectingAtt] = useState<ChatAttachmentInfo | null>(null)

  // ── Admin Inline Edit / Delete State ──────────────────────────────────────
  const [editingMsgId,       setEditingMsgId]       = useState<string | null>(null)
  const [editDraft,          setEditDraft]          = useState('')
  const [savingEdit,         setSavingEdit]         = useState(false)
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null)
  const [deletingMsgId,      setDeletingMsgId]      = useState<string | null>(null)

  const bottomRef       = useRef<HTMLDivElement>(null)
  const inputRef        = useRef<HTMLTextAreaElement>(null)
  const fileInputRef    = useRef<HTMLInputElement>(null)
  const prevMsgCountRef = useRef(0)

  const activeRoomRef = useRef<Room | null>(null)
  useEffect(() => { activeRoomRef.current = activeRoom }, [activeRoom])

  // Manage staged image object URL safely
  useEffect(() => {
    if (!selectedFile || !selectedFile.type.startsWith('image/')) {
      setFilePreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(selectedFile)
    setFilePreviewUrl(url)
    return () => { URL.revokeObjectURL(url) }
  }, [selectedFile])

  // ── Load room list ────────────────────────────────────────────────────────
  const loadRooms = useCallback(async () => {
    setLoadingRooms(true)
    try {
      const d = await api.chat.adminRooms()
      setRooms(d.rooms || [])
    } catch (err: any) { toast(err.message, 'error') }
    finally { setLoadingRooms(false) }
  }, [toast])

  useEffect(() => { loadRooms() }, [loadRooms])

  // ── Load uploads for Scrutiny Desk ────────────────────────────────────────
  const loadUploads = useCallback(async () => {
    setLoadingUploads(true)
    try {
      const params: Record<string, string> = {}
      if (filterRoomId) params.roomId = filterRoomId
      if (filterStatus !== 'all') params.reviewStatus = filterStatus
      if (filterCategory !== 'all') params.category = filterCategory
      if (uploadSearch.trim()) params.search = uploadSearch.trim()
      const d = await api.chat.adminUploads(params)
      setUploads(d.uploads || [])
      setUploadCounts(d.counts || EMPTY_COUNTS)
    } catch (err: any) {
      toast(err.message || 'Failed to load uploads', 'error')
    } finally {
      setLoadingUploads(false)
    }
  }, [filterRoomId, filterStatus, filterCategory, uploadSearch, toast])

  useEffect(() => {
    loadUploads()
  }, [loadUploads])

  const loadRoomsRef = useRef(loadRooms)
  useEffect(() => { loadRoomsRef.current = loadRooms }, [loadRooms])

  const loadUploadsRef = useRef(loadUploads)
  useEffect(() => { loadUploadsRef.current = loadUploads }, [loadUploads])

  // ── Stable Socket Handlers ────────────────────────────────────────────────
  const handleNewMessage = useCallback((msg: ChatMsg) => {
    const needsScrutiny =
      msg.attachment &&
      (msg.attachment.reviewStatus === 'pending' || msg.attachment.reviewStatus === 'flagged')

    setRooms(prev => prev.map(r => {
      if (r.user._id !== msg.roomId) return r
      const isActive = activeRoomRef.current?.user._id === msg.roomId
      return {
        ...r,
        lastMessage: msg,
        unreadCount: isActive ? 0 : r.unreadCount + (msg.senderRole === 'user' ? 1 : 0),
        pendingScrutinyCount: (r.pendingScrutinyCount || 0) + (needsScrutiny ? 1 : 0),
      }
    }))

    if (activeRoomRef.current?.user._id === msg.roomId) {
      setRoomMsgs(prev => {
        if (prev.some(m => m._id === msg._id)) return prev
        return [...prev, msg]
      })
    }

    if (msg.attachment) {
      loadUploadsRef.current()
    }
  }, [])

  const handleAttachmentUpdated = useCallback((att: ChatAttachmentInfo) => {
    setRoomMsgs(prev =>
      prev.map(m => (m.attachment?._id === att._id ? { ...m, attachment: att } : m))
    )
    setUploads(prev =>
      prev.map(u => (u._id === att._id ? { ...u, ...att, roomUser: u.roomUser || att.roomUser } : u))
    )
    setInspectingAtt(prev => (prev && prev._id === att._id ? { ...prev, ...att, roomUser: prev.roomUser || att.roomUser } : prev))
    loadRoomsRef.current()
    loadUploadsRef.current()
  }, [])

  const handleMessageEdited = useCallback((msg: ChatMsg) => {
    setRoomMsgs(prev => prev.map(m => (m._id === msg._id ? msg : m)))
    setRooms(prev => prev.map(r => (r.lastMessage?._id === msg._id ? { ...r, lastMessage: msg } : r)))
  }, [])

  const handleMessageDeleted = useCallback((payload: { messageId: string; roomId: string }) => {
    setRoomMsgs(prev => prev.filter(m => m._id !== payload.messageId))
    setEditingMsgId(prev => (prev === payload.messageId ? null : prev))
    setConfirmDeleteMsgId(prev => (prev === payload.messageId ? null : prev))
    loadRoomsRef.current()
    loadUploadsRef.current()
  }, [])

  const handleAttachmentBlocked = useCallback((att: ChatAttachmentInfo) => {
    toast(`Blocked unsafe ${getAttachmentCategoryLabel(att.category).toLowerCase()} from ${att.uploaderName}`, 'error')
    loadUploadsRef.current()
  }, [toast])

  // ── Socket connection ─────────────────────────────────────────────────────
  const { connected, typingInfo, sendMessage, sendTyping } = useChat({
    token,
    role: 'admin',
    roomId: activeRoom?.user._id,
    onNewMessage: handleNewMessage,
    onAttachmentUpdated: handleAttachmentUpdated,
    onMessageEdited: handleMessageEdited,
    onMessageDeleted: handleMessageDeleted,
    onAttachmentBlocked: handleAttachmentBlocked,
  })

  // ── Open a room ───────────────────────────────────────────────────────────
  const openRoom = async (room: Room) => {
    setViewMode('conversations')
    setActiveRoom(room)
    setInput('')
    setSelectedFile(null)
    setBlockAlert(null)
    setEditingMsgId(null)
    setEditDraft('')
    setConfirmDeleteMsgId(null)
    setRoomMsgs([])
    try {
      const d = await api.chat.adminRoom(room.user._id)
      setRoomMsgs(d.messages || [])
      setRooms(prev => prev.map(r =>
        r.user._id === room.user._id ? { ...r, unreadCount: 0 } : r
      ))
    } catch (err: any) { toast(err.message, 'error') }
  }

  const openRoomByUserId = (userId: string) => {
    const found = rooms.find(r => r.user._id === userId)
    if (found) {
      openRoom(found)
    } else {
      setViewMode('conversations')
    }
  }

  // ── Auto-scroll only when new messages arrive or room loads ──────────────
  useEffect(() => {
    if (viewMode === 'conversations' && roomMsgs.length > prevMsgCountRef.current) {
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
    }
    prevMsgCountRef.current = roomMsgs.length
  }, [roomMsgs, viewMode])

  useEffect(() => {
    if (activeRoom && viewMode === 'conversations') {
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [activeRoom, viewMode])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [input, activeRoom, viewMode])

  // ── File staging / Drag & Drop ────────────────────────────────────────────
  const stageFile = (file: File | null | undefined) => {
    if (!file) return
    setBlockAlert(null)
    const check = validateChatFileSelection(file)
    if (!check.ok) {
      setBlockAlert({ summary: check.error, checks: [] })
      toast(check.error, 'error')
      return
    }
    setSelectedFile(file)
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    stageFile(file)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (activeRoom && !dragging) setDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.currentTarget === e.target) setDragging(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragging(false)
    if (!activeRoom) return
    const file = e.dataTransfer.files?.[0]
    stageFile(file)
  }

  // ── Send text or upload attachment ────────────────────────────────────────
  const handleSend = async () => {
    if (!activeRoom || uploading) return

    if (selectedFile) {
      setUploading(true)
      setBlockAlert(null)
      try {
        const res = await api.chat.upload(selectedFile, {
          message: input.trim(),
          toUserId: activeRoom.user._id,
        })
        if (res.message) {
          setRoomMsgs(prev => (prev.some(m => m._id === res.message._id) ? prev : [...prev, res.message]))
        }
        setSelectedFile(null)
        setInput('')
        sendTyping(false, activeRoom.user._id)
        loadRooms()
        loadUploads()
      } catch (err: any) {
        const failedChecks: ScrutinyCheck[] = Array.isArray(err.scrutiny?.checks)
          ? err.scrutiny.checks.filter((c: ScrutinyCheck) => c.status === 'fail')
          : []
        setBlockAlert({
          summary: err.message || 'Upload blocked by security scrutiny.',
          checks: failedChecks,
        })
        toast(err.message || 'Upload blocked by security scrutiny', 'error')
        loadUploads()
      } finally {
        setUploading(false)
      }
      return
    }

    if (!input.trim() || !connected) return
    sendMessage(input.trim(), activeRoom.user._id)
    setInput('')
    sendTyping(false, activeRoom.user._id)
  }

  const handleKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); handleSend() }
  }

  const startEditMessage = (msg: ChatMsg) => {
    setConfirmDeleteMsgId(null)
    setEditingMsgId(msg._id)
    setEditDraft(msg.message || '')
  }

  const cancelEditMessage = () => {
    setEditingMsgId(null)
    setEditDraft('')
  }

  const saveEditMessage = async (msg: ChatMsg) => {
    const trimmed = editDraft.trim()
    if (!trimmed && !msg.attachment) {
      toast('Message text cannot be empty', 'error')
      return
    }
    setSavingEdit(true)
    try {
      const res = await api.chat.editMessage(msg._id, trimmed)
      const updated: ChatMsg = res.message
      setRoomMsgs(prev => prev.map(m => (m._id === updated._id ? updated : m)))
      setRooms(prev => prev.map(r => (r.lastMessage?._id === updated._id ? { ...r, lastMessage: updated } : r)))
      setEditingMsgId(null)
      setEditDraft('')
      toast('Message updated', 'success')
    } catch (err: any) {
      toast(err.message || 'Failed to update message', 'error')
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDeleteMessage = async (msgId: string) => {
    setDeletingMsgId(msgId)
    try {
      await api.chat.deleteMessage(msgId)
      setRoomMsgs(prev => prev.filter(m => m._id !== msgId))
      setConfirmDeleteMsgId(null)
      if (editingMsgId === msgId) cancelEditMessage()
      loadRooms()
      loadUploads()
      toast('Message deleted', 'success')
    } catch (err: any) {
      toast(err.message || 'Failed to delete message', 'error')
    } finally {
      setDeletingMsgId(null)
    }
  }

  const handleQuickReview = async (att: ChatAttachmentInfo, status: 'approved' | 'rejected') => {
    setActingUploadId(att._id)
    try {
      const res = await api.chat.reviewAttachment(att._id, {
        reviewStatus: status,
        reviewNotes: status === 'approved' ? 'Approved via Scrutiny Desk' : 'Quarantined via Scrutiny Desk',
      })
      handleAttachmentUpdated(res.attachment)
      toast(status === 'approved' ? 'Upload verified & approved' : 'Upload quarantined', 'success')
    } catch (err: any) {
      toast(err.message || 'Failed to update verdict', 'error')
    } finally {
      setActingUploadId(null)
    }
  }

  const handleModalUpdated = (att: ChatAttachmentInfo) => {
    handleAttachmentUpdated(att)
    toast(`Status updated to "${att.reviewStatus}"`, 'success')
  }

  const handleModalDeleted = (deletedId: string) => {
    setRoomMsgs(prev =>
      prev.map(m =>
        m.attachment?._id === deletedId && m.attachment
          ? { ...m, attachment: { ...m.attachment, deleted: true, accessible: false, fileUrl: '', downloadUrl: '' } }
          : m
      )
    )
    setUploads(prev => prev.filter(u => u._id !== deletedId))
    loadRooms()
    loadUploads()
    toast('Attachment binary purged', 'success')
  }

  const formatRoomPreview = (msg: ChatMsg) => {
    const prefix = msg.senderRole === 'admin' ? 'You: ' : ''
    if (msg.attachment) {
      const tag = `[${msg.attachment.category.toUpperCase()}]`
      return `${prefix}${tag} ${msg.message || getAttachmentCategoryLabel(msg.attachment.category)}`
    }
    return prefix + msg.message
  }

  const filtered = rooms.filter(r =>
    (r.user.firstName + ' ' + r.user.lastName + ' ' + r.user.email)
      .toLowerCase().includes(search.toLowerCase())
  )
  const totalUnread = rooms.reduce((s, r) => s + r.unreadCount, 0)
  const totalPendingScrutiny = rooms.reduce((s, r) => s + (r.pendingScrutinyCount || 0), 0)
  const canSend = Boolean(activeRoom) && !uploading && ((input.trim().length > 0 && connected) || Boolean(selectedFile))

  return (
    <div className="space-y-4">
      {/* ── Top Mode & Scrutiny Switcher Bar ──────────────────────────────── */}
      <div
        className="rounded-2xl border p-2.5 sm:p-3 flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}
      >
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setViewMode('conversations')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              viewMode === 'conversations'
                ? 'bg-[#0052CC] text-white shadow-sm'
                : 'bg-[#F4F7FC] text-[#002B5B] hover:bg-[#EBF2FF]'
            }`}
          >
            <MessageCircle size={14} />
            <span>Live Conversations</span>
            {totalUnread > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500 text-white">
                {totalUnread}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setViewMode('scrutiny')
              loadUploads()
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              viewMode === 'scrutiny'
                ? 'bg-[#002B5B] text-white shadow-sm'
                : 'bg-[#F4F7FC] text-[#002B5B] hover:bg-[#EBF2FF]'
            }`}
          >
            <ShieldCheck size={14} />
            <span>Upload Scrutiny Desk</span>
            {totalPendingScrutiny > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white">
                {totalPendingScrutiny}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <span className="hidden md:inline-block text-[11px] font-medium px-2.5 py-1 rounded-full bg-[#F4F7FC] border border-slate-200 text-slate-600">
            Accepts: Images · Videos · PDF · Word (DOC / DOCX)
          </span>
          <div className={`flex items-center gap-1.5 text-[11px] font-semibold ${connected ? 'text-emerald-600' : 'text-slate-400'}`}>
            <div
              className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-400'}`}
              style={connected ? { boxShadow: '0 0 0 3px rgba(16,185,129,.2)' } : undefined}
            />
            {token ? (connected ? 'Socket Live' : 'Connecting…') : 'Loading…'}
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════ */}
      {/* VIEW 1: LIVE CONVERSATIONS                                            */}
      {/* ══════════════════════════════════════════════════════════════════════ */}
      {viewMode === 'conversations' ? (
        <div
          className="flex gap-0 h-[calc(100vh-245px)] min-h-[520px] rounded-2xl overflow-hidden border"
          style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}
        >
          {/* ── Sidebar ────────────────────────────────────────────────────── */}
          <div
            className={`flex flex-col border-r flex-shrink-0 ${activeRoom ? 'hidden sm:flex' : 'flex'} w-full sm:w-76 lg:w-80`}
            style={{ borderColor: 'var(--color-border)' }}
          >
            <div className="p-4 border-b flex-shrink-0" style={{ borderColor: 'var(--color-border)' }}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <MessageCircle size={16} style={{ color: 'var(--color-accent)' }} />
                  <h3 className="font-bold text-sm">Client Threads</h3>
                  {totalUnread > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-600">
                      {totalUnread}
                    </span>
                  )}
                </div>
              </div>
              <div className="relative">
                <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--color-muted)' }} />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search users…"
                  className="w-full pl-8 pr-3 py-2 rounded-xl border text-xs font-sans outline-none"
                  style={{ background: 'var(--color-bg)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                />
              </div>
            </div>

            {/* Room list */}
            <div className="flex-1 overflow-y-auto">
              {loadingRooms ? (
                <div className="space-y-2 p-3">
                  {[1, 2, 3, 4].map(i => <div key={i} className="shimmer h-16 rounded-xl" />)}
                </div>
              ) : filtered.length === 0 ? (
                <div
                  className="flex flex-col items-center justify-center py-14 gap-2"
                  style={{ color: 'var(--color-muted)' }}
                >
                  <Users size={28} className="opacity-20" />
                  <p className="text-xs">No users found</p>
                </div>
              ) : filtered.map(room => {
                const isActive = activeRoom?.user._id === room.user._id
                const pendingFiles = room.pendingScrutinyCount || 0
                return (
                  <button
                    key={room.user._id}
                    type="button"
                    onClick={() => openRoom(room)}
                    className="w-full flex items-center gap-3 px-4 py-3.5 text-left transition-colors border-b cursor-pointer"
                    style={{
                      borderColor: 'var(--color-border)',
                      background: isActive ? 'rgba(0,82,204,.08)' : 'transparent',
                    }}
                  >
                    <div className="relative flex-shrink-0">
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold"
                        style={{ background: '#002B5B' }}
                      >
                        {room.user.firstName[0]}{room.user.lastName[0]}
                      </div>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <p className="text-xs font-semibold truncate">{room.user.firstName} {room.user.lastName}</p>
                        {room.lastMessage && (
                          <p className="text-[10px] flex-shrink-0" style={{ color: 'var(--color-muted)' }}>
                            {new Date(room.lastMessage.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        )}
                      </div>
                      <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--color-muted)' }}>
                        {room.lastMessage ? formatRoomPreview(room.lastMessage) : 'No messages yet'}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 flex-shrink-0">
                      {room.unreadCount > 0 && (
                        <span className="min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-emerald-500 text-white text-[10px] font-bold px-1">
                          {room.unreadCount}
                        </span>
                      )}
                      {pendingFiles > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[9px] font-bold"
                          title={`${pendingFiles} upload(s) awaiting scrutiny`}
                        >
                          <ShieldAlert size={9} />
                          {pendingFiles}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* ── Chat panel ─────────────────────────────────────────────────── */}
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`relative flex-1 flex flex-col min-w-0 ${activeRoom ? 'flex' : 'hidden sm:flex'}`}
          >
            {/* Drag-and-drop overlay */}
            {dragging && activeRoom && (
              <div className="absolute inset-0 z-30 bg-[#002B5B]/90 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center text-white pointer-events-none">
                <div className="w-16 h-16 rounded-2xl bg-white/15 border border-white/30 flex items-center justify-center mb-3">
                  <UploadCloud size={32} />
                </div>
                <p className="font-display font-bold text-base">
                  Drop File to Scan &amp; Send to {activeRoom.user.firstName}
                </p>
                <p className="text-xs text-blue-100 mt-1">
                  Images, Videos, PDF, and Word documents are automatically scrutinized before delivery.
                </p>
              </div>
            )}

            {!activeRoom ? (
              <div
                className="flex-1 flex flex-col items-center justify-center gap-4"
                style={{ color: 'var(--color-muted)' }}
              >
                <div
                  className="w-16 h-16 rounded-2xl flex items-center justify-center"
                  style={{ background: 'var(--color-bg)' }}
                >
                  <MessageCircle size={28} className="opacity-30" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-semibold">Select a conversation</p>
                  <p className="text-xs mt-1 opacity-70">
                    Choose a user from the list to view messages, send media/documents, or scrutinize uploads
                  </p>
                </div>
              </div>
            ) : (
              <>
                {/* Chat header */}
                <div
                  className="flex items-center gap-3 px-4 py-3 border-b flex-shrink-0"
                  style={{ background: '#002B5B', borderColor: '#1E2D47' }}
                >
                  <button
                    type="button"
                    className="sm:hidden text-white/70 hover:text-white p-1 cursor-pointer"
                    onClick={() => setActiveRoom(null)}
                  >
                    ←
                  </button>
                  <div
                    className="w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold flex-shrink-0"
                    style={{ background: '#0052CC' }}
                  >
                    {activeRoom.user.firstName[0]}{activeRoom.user.lastName[0]}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-white text-sm font-semibold truncate">
                      {activeRoom.user.firstName} {activeRoom.user.lastName}
                    </p>
                    <p className="text-white/50 text-[10px] truncate">{activeRoom.user.email}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setFilterRoomId(activeRoom.user._id)
                      setViewMode('scrutiny')
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold transition-colors flex-shrink-0 cursor-pointer"
                    title="Inspect all uploads for this client"
                  >
                    <ShieldCheck size={13} />
                    <span className="hidden md:inline">Scrutinize Uploads</span>
                    {(activeRoom.pendingScrutinyCount || 0) > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-[#002B5B] text-[10px] font-bold">
                        {activeRoom.pendingScrutinyCount}
                      </span>
                    )}
                  </button>

                  <div
                    className={`hidden sm:block text-[10px] font-semibold px-2.5 py-1 rounded-full ${
                      connected ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-700/50 text-slate-400'
                    }`}
                  >
                    {connected ? '● Live' : '◌ Connecting'}
                  </div>
                </div>

                {/* Messages */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {roomMsgs.length === 0 ? (
                    <div
                      className="flex flex-col items-center justify-center h-full gap-3"
                      style={{ color: 'var(--color-muted)' }}
                    >
                      <MessageCircle size={24} className="opacity-20" />
                      <p className="text-xs">No messages yet — start the conversation or attach a file</p>
                    </div>
                  ) : roomMsgs.map((msg, i) => {
                    const isAdmin = msg.senderRole === 'admin'
                    const isEditing = editingMsgId === msg._id
                    const isConfirmingDelete = confirmDeleteMsgId === msg._id
                    const isDeleting = deletingMsgId === msg._id
                    return (
                      <div key={msg._id || i} className={`flex items-end gap-1.5 group ${isAdmin ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`${isEditing ? 'w-full max-w-[85%]' : 'max-w-[78%]'} rounded-2xl px-3.5 py-2.5 text-sm space-y-2 ${isAdmin ? 'rounded-tr-sm' : 'rounded-tl-sm'}`}
                          style={{
                            background: isAdmin ? '#0052CC' : 'var(--color-bg)',
                            color: isAdmin ? '#fff' : 'var(--color-text)',
                          }}
                        >
                          {(i === 0 || roomMsgs[i - 1]?.senderRole !== msg.senderRole) && (
                            <p
                              className={`text-[10px] font-semibold ${isAdmin ? 'text-white/75' : ''}`}
                              style={{ color: isAdmin ? undefined : 'var(--color-accent)' }}
                            >
                              {isAdmin ? `${msg.senderName} (Admin)` : activeRoom.user.firstName}
                            </p>
                          )}

                          {msg.attachment && (
                            <ChatAttachmentCard
                              attachment={msg.attachment}
                              isOwnMessage={isAdmin}
                              isAdmin={true}
                              onInspect={setInspectingAtt}
                            />
                          )}

                          {isEditing ? (
                            <div className="space-y-2">
                              <textarea
                                autoFocus
                                rows={Math.min(6, Math.max(2, editDraft.split('\n').length))}
                                maxLength={2000}
                                value={editDraft}
                                onChange={e => setEditDraft(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                    e.preventDefault()
                                    saveEditMessage(msg)
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault()
                                    cancelEditMessage()
                                  }
                                }}
                                placeholder={msg.attachment ? 'Edit attachment caption (optional)…' : 'Edit message text…'}
                                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-[#0A192F] leading-snug outline-none resize-y min-h-[54px] max-h-[160px]"
                                disabled={savingEdit}
                              />
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={cancelEditMessage}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                                    isAdmin
                                      ? 'bg-white/15 hover:bg-white/25 text-white'
                                      : 'bg-white border border-slate-200 hover:bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  <X size={12} />
                                  <span>Cancel</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={() => saveEditMessage(msg)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                                    isAdmin
                                      ? 'bg-white text-[#0052CC] hover:bg-blue-50'
                                      : 'bg-[#0052CC] text-white hover:bg-[#003D99]'
                                  }`}
                                >
                                  <Check size={12} />
                                  <span>{savingEdit ? 'Saving…' : 'Save'}</span>
                                </button>
                              </div>
                            </div>
                          ) : (
                            msg.message && (
                              <p className="leading-relaxed break-words whitespace-pre-wrap">{msg.message}</p>
                            )
                          )}

                          {/* Footer: timestamp, edited indicator, and admin-only edit/delete controls */}
                          <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                            <p
                              className={`text-[10px] ${isAdmin ? 'text-white/65' : ''}`}
                              style={{ color: isAdmin ? undefined : 'var(--color-muted)' }}
                            >
                              {new Date(msg.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                              {msg.edited && <span className="ml-1 opacity-85">· edited</span>}
                            </p>

                            {!isEditing && (
                              isConfirmingDelete ? (
                                <div
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[10px] font-semibold ${
                                    isAdmin
                                      ? 'bg-red-950/60 text-white border border-red-300/40'
                                      : 'bg-red-50 text-red-800 border border-red-200'
                                  }`}
                                >
                                  <span>Delete?</span>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => handleDeleteMessage(msg._id)}
                                    className="px-1.5 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    {isDeleting ? '…' : 'Yes'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmDeleteMsgId(null)}
                                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                      isAdmin ? 'hover:bg-white/15 text-white/85' : 'hover:bg-red-100 text-slate-600'
                                    }`}
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1 opacity-85 sm:opacity-55 sm:group-hover:opacity-100 transition-opacity">
                                  <button
                                    type="button"
                                    onClick={() => startEditMessage(msg)}
                                    className={`p-1 rounded-md transition-colors cursor-pointer ${
                                      isAdmin
                                        ? 'text-white/80 hover:text-white hover:bg-white/15'
                                        : 'text-slate-500 hover:text-[#0052CC] hover:bg-blue-50'
                                    }`}
                                    title={msg.attachment ? 'Edit caption' : 'Edit message'}
                                    aria-label="Edit message"
                                  >
                                    <Pencil size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingMsgId(null)
                                      setConfirmDeleteMsgId(msg._id)
                                    }}
                                    className={`p-1 rounded-md transition-colors cursor-pointer ${
                                      isAdmin
                                        ? 'text-white/80 hover:text-red-200 hover:bg-red-500/30'
                                        : 'text-slate-500 hover:text-red-600 hover:bg-red-50'
                                    }`}
                                    title="Delete message"
                                    aria-label="Delete message"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}

                  {typingInfo.isTyping && (
                    <div className="flex justify-start">
                      <div className="rounded-2xl rounded-tl-sm px-4 py-3" style={{ background: 'var(--color-bg)' }}>
                        <div className="flex items-center gap-1">
                          {[0, 1, 2].map(i => (
                            <div key={i} className="w-1.5 h-1.5 rounded-full bg-emerald-500 chat-dot" />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                  <div ref={bottomRef} />
                </div>

                {/* Inline Upload Rejection / Security Alert */}
                {blockAlert && (
                  <div className="mx-3 mb-2 p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-xs space-y-1 flex-shrink-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-red-800">
                        <ShieldAlert size={14} className="text-red-600 flex-shrink-0" />
                        <span>Upload Blocked by Security Scrutiny</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBlockAlert(null)}
                        className="p-0.5 rounded hover:bg-red-100 text-red-600 cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <p className="text-[11px]">{blockAlert.summary}</p>
                    {blockAlert.checks.length > 0 && (
                      <ul className="text-[10px] text-red-800 space-y-0.5 pt-1 border-t border-red-200/70">
                        {blockAlert.checks.map((chk) => (
                          <li key={chk.id} className="flex items-start gap-1">
                            <AlertCircle size={10} className="flex-shrink-0 mt-0.5" />
                            <span><strong>{chk.label}:</strong> {chk.detail}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Staged Attachment Tray */}
                {selectedFile && (
                  <div className="mx-3 mb-2 px-3 py-2 rounded-xl bg-[#F4F7FC] border border-blue-200 flex items-center gap-2.5 flex-shrink-0">
                    {filePreviewUrl ? (
                      <img
                        src={filePreviewUrl}
                        alt="Selected attachment"
                        className="w-10 h-10 rounded-lg object-cover border border-slate-200 flex-shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-[#EBF2FF] text-[#0052CC] flex items-center justify-center flex-shrink-0">
                        {selectedFile.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(selectedFile.name) ? (
                          <Film size={18} />
                        ) : (
                          <FileText size={18} />
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#002B5B] truncate">{getFileCategoryLabel(selectedFile)}</p>
                      <p className="text-[10px] text-slate-500">
                        {formatBytes(selectedFile.size)} · Ready to scan &amp; send
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => setSelectedFile(null)}
                      className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500 hover:text-red-600 cursor-pointer disabled:opacity-40"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                {/* Composer */}
                <div
                  className="px-3 py-3 border-t flex-shrink-0 flex items-end gap-2"
                  style={{ borderColor: 'var(--color-border)' }}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={CHAT_FILE_ACCEPT}
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-9 h-9 flex items-center justify-center rounded-xl border transition-colors flex-shrink-0 cursor-pointer disabled:opacity-40 hover:bg-[#EBF2FF]"
                    style={{ borderColor: 'var(--color-border)', color: '#0052CC' }}
                    title="Upload image, video, PDF, or Word document"
                    aria-label="Attach file"
                  >
                    <Paperclip size={16} />
                  </button>

                  <textarea
                    ref={inputRef}
                    rows={1}
                    maxLength={2000}
                    value={input}
                    onChange={e => {
                      setInput(e.target.value)
                      sendTyping(e.target.value.length > 0, activeRoom.user._id)
                    }}
                    onKeyDown={handleKey}
                    placeholder={
                      uploading
                        ? 'Scrutinizing & uploading…'
                        : selectedFile
                          ? 'Add an optional caption… (Shift+Enter for new line)'
                          : connected
                            ? `Reply to ${activeRoom.user.firstName}… (Shift+Enter for new line)`
                            : 'Connecting…'
                    }
                    className="flex-1 rounded-xl border px-3.5 py-2 text-sm font-sans leading-snug outline-none min-w-0 max-h-[140px] overflow-y-auto resize-none"
                    style={{ background: 'var(--color-bg)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                    disabled={uploading || (!connected && !selectedFile)}
                  />

                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={!canSend}
                    className="w-9 h-9 flex items-center justify-center rounded-xl transition-all disabled:opacity-40 flex-shrink-0 cursor-pointer"
                    style={{ background: '#0052CC' }}
                    title={selectedFile ? 'Scan & Send File' : 'Send Message'}
                  >
                    {uploading ? (
                      <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                    ) : (
                      <Send size={15} className="text-white" />
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* ════════════════════════════════════════════════════════════════════ */
        /* VIEW 2: UPLOAD SCRUTINY DESK                                         */
        /* ════════════════════════════════════════════════════════════════════ */
        <div className="space-y-4">
          {/* Summary Stats Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {[
              { key: 'all',      label: 'Total Uploads',  count: uploadCounts.total,    color: '#002B5B', bg: '#FFFFFF' },
              { key: 'pending',  label: 'Pending Review', count: uploadCounts.pending,  color: '#0052CC', bg: '#EBF2FF' },
              { key: 'flagged',  label: 'Flagged',        count: uploadCounts.flagged,  color: '#B45309', bg: '#FFFBEB' },
              { key: 'approved', label: 'Verified',       count: uploadCounts.approved, color: '#059669', bg: '#ECFDF5' },
              { key: 'rejected', label: 'Quarantined',    count: uploadCounts.rejected, color: '#DC2626', bg: '#FEF2F2' },
              { key: 'blocked',  label: 'Auto-Blocked',   count: uploadCounts.blocked,  color: '#991B1B', bg: '#FEE2E2' },
            ].map(item => {
              const active = filterStatus === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setFilterStatus(active && item.key !== 'all' ? 'all' : item.key as typeof filterStatus)}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                    active ? 'ring-2 ring-[#0052CC]' : 'hover:shadow-sm'
                  }`}
                  style={{
                    background: item.bg,
                    borderColor: active ? '#0052CC' : 'var(--color-border)',
                  }}
                >
                  <p className="text-[11px] font-semibold text-slate-500">{item.label}</p>
                  <p className="text-xl font-bold font-mono mt-0.5" style={{ color: item.color }}>
                    {item.count}
                  </p>
                </button>
              )
            })}
          </div>

          {/* Filter & Search Bar */}
          <div
            className="rounded-2xl border p-4 space-y-3"
            style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}
          >
            <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
              <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
                <div className="relative flex-1 max-w-md">
                  <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={uploadSearch}
                    onChange={(e) => setUploadSearch(e.target.value)}
                    placeholder="Search file reference, uploader, or SHA-256…"
                    className="w-full rounded-xl border pl-9 pr-3 py-2 text-xs outline-none"
                    style={{ background: 'var(--color-bg)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                  />
                </div>

                <select
                  value={filterRoomId}
                  onChange={(e) => setFilterRoomId(e.target.value)}
                  className="rounded-xl border px-3 py-2 text-xs font-medium outline-none sm:w-60"
                  style={{ background: 'var(--color-bg)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                >
                  <option value="">All Clients</option>
                  {rooms.map(r => (
                    <option key={r.user._id} value={r.user._id}>
                      {r.user.firstName} {r.user.lastName} ({r.user.email})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => loadUploads()}
                disabled={loadingUploads}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold hover:bg-[#F4F7FC] transition-colors cursor-pointer self-start md:self-auto"
                style={{ borderColor: 'var(--color-border)', color: '#002B5B' }}
              >
                <RefreshCw size={13} className={loadingUploads ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-slate-400 mr-1">Type:</span>
                {(['all', 'image', 'video', 'pdf', 'word'] as const).map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFilterCategory(cat)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase transition-colors cursor-pointer ${
                      filterCategory === cat
                        ? 'bg-[#0052CC] text-white'
                        : 'bg-[#F4F7FC] text-[#002B5B] hover:bg-[#EBF2FF]'
                    }`}
                  >
                    {cat === 'all' ? 'All Types' : cat}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-slate-400 mr-1">Status:</span>
                {(['all', 'pending', 'flagged', 'approved', 'rejected', 'blocked'] as const).map(st => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setFilterStatus(st)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold capitalize transition-colors cursor-pointer ${
                      filterStatus === st
                        ? 'bg-[#002B5B] text-white'
                        : 'bg-[#F4F7FC] text-[#002B5B] hover:bg-[#EBF2FF]'
                    }`}
                  >
                    {st === 'rejected' ? 'Quarantined' : st === 'blocked' ? 'Auto-Blocked' : st}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Uploads List */}
          {loadingUploads ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map(i => <div key={i} className="shimmer h-24 rounded-2xl" />)}
            </div>
          ) : uploads.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed p-12 text-center space-y-2"
              style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}
            >
              <ShieldCheck size={34} className="mx-auto text-[#0052CC] opacity-40" />
              <p className="text-sm font-bold text-[#002B5B]">No matching uploads found</p>
              <p className="text-xs text-slate-500">
                Every image, video, PDF, and Word document uploaded in live chat appears here with full automated scrutiny telemetry.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {uploads.map(att => {
                const reviewMeta = getReviewStatusMeta(att.reviewStatus)
                const autoMeta = getAutomatedStatusMeta(att.scrutiny?.automatedStatus || 'passed')
                const riskMeta = getRiskLevelMeta(att.scrutiny?.riskLevel || 'low')
                const isBusy = actingUploadId === att._id

                return (
                  <div
                    key={att._id}
                    className="rounded-2xl border p-4 flex flex-col lg:flex-row lg:items-center gap-4 transition-shadow hover:shadow-sm"
                    style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}
                  >
                    {/* Thumbnail / Icon Tile */}
                    <button
                      type="button"
                      onClick={() => setInspectingAtt(att)}
                      className="w-16 h-16 rounded-2xl border border-slate-200 bg-[#F4F7FC] overflow-hidden flex items-center justify-center flex-shrink-0 cursor-pointer hover:opacity-90"
                    >
                      {att.category === 'image' && att.accessible ? (
                        <img
                          src={api.chat.attachmentFileUrl(att._id)}
                          alt={getAttachmentCategoryLabel(att.category)}
                          className="w-full h-full object-cover"
                        />
                      ) : att.reviewStatus === 'blocked' ? (
                        <Ban size={24} className="text-red-600" />
                      ) : att.category === 'video' ? (
                        <Film size={24} className="text-[#0052CC]" />
                      ) : att.category === 'pdf' ? (
                        <FileText size={24} className="text-red-600" />
                      ) : att.category === 'word' ? (
                        <FileText size={24} className="text-[#0052CC]" />
                      ) : (
                        <ImageIcon size={24} className="text-slate-400" />
                      )}
                    </button>

                    {/* Core File & Scrutiny Info */}
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setInspectingAtt(att)}
                          className="font-bold text-sm text-[#002B5B] hover:text-[#0052CC] hover:underline truncate max-w-md cursor-pointer"
                        >
                          {getAttachmentCategoryLabel(att.category)}
                        </button>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono font-bold text-slate-600 uppercase">
                          {att.extension ? att.extension.toUpperCase() : 'FILE'}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${reviewMeta.badgeClass}`}>
                          {reviewMeta.label}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${autoMeta.badgeClass}`}>
                          {autoMeta.label}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${riskMeta.badgeClass}`}>
                          {riskMeta.label}
                        </span>
                      </div>

                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                          <strong className="uppercase">{att.category}</strong> · {formatBytes(att.sizeBytes)}
                        </span>
                        <span>
                          Uploaded by <strong className="text-[#002B5B]">{att.uploaderName}</strong> ({att.uploaderRole})
                        </span>
                        {att.roomUser && (
                          <span>
                            Room: <strong className="text-[#002B5B]">{att.roomUser.firstName} {att.roomUser.lastName}</strong>
                          </span>
                        )}
                        <span className="text-slate-400">{fmtDateTime(att.createdAt)}</span>
                      </div>

                      {att.scrutiny?.summary && (
                        <p
                          className={`text-[11px] leading-snug ${
                            att.scrutiny.automatedStatus === 'blocked'
                              ? 'text-red-700 font-semibold'
                              : att.scrutiny.automatedStatus === 'flagged'
                                ? 'text-amber-800'
                                : 'text-slate-500'
                          }`}
                        >
                          {att.scrutiny.summary}
                        </p>
                      )}
                    </div>

                    {/* Action Controls */}
                    <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => setInspectingAtt(att)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#EBF2FF] hover:bg-blue-100 text-[#0052CC] text-xs font-bold transition-colors cursor-pointer"
                      >
                        <Eye size={13} />
                        <span>Scrutinize</span>
                      </button>

                      {att.reviewStatus !== 'blocked' && !att.deleted && (
                        <>
                          {att.reviewStatus !== 'approved' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleQuickReview(att, 'approved')}
                              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                              title="Approve & Verify"
                            >
                              <CheckCircle2 size={13} />
                              <span>Approve</span>
                            </button>
                          )}
                          {att.reviewStatus !== 'rejected' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleQuickReview(att, 'rejected')}
                              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                              title="Quarantine File"
                            >
                              <Lock size={13} />
                              <span>Quarantine</span>
                            </button>
                          )}
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => openRoomByUserId(att.roomId)}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 hover:bg-[#F4F7FC] text-[#002B5B] text-xs font-semibold transition-colors cursor-pointer"
                        title="Open client conversation"
                      >
                        <MessageCircle size={13} />
                        <span>Chat</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Scrutiny Inspector Modal */}
      {inspectingAtt && (
        <UploadScrutinyModal
          attachment={inspectingAtt}
          mode="admin"
          onClose={() => setInspectingAtt(null)}
          onUpdated={handleModalUpdated}
          onDeleted={handleModalDeleted}
        />
      )}
    </div>
  )
}
