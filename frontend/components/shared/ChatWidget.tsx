'use client'
import { useEffect, useRef, useState } from 'react'
import {
  MessageCircle,
  X,
  Send,
  ChevronDown,
  Phone,
  Paperclip,
  UploadCloud,
  FileText,
  Film,
  ShieldAlert,
  AlertCircle,
} from 'lucide-react'
import { useChat, type ChatAttachmentInfo, type ScrutinyCheck } from '@/hooks/useChat'
import { api } from '@/lib/api'
import { useAuth } from '@/store/auth'
import { WhatsAppIcon } from '@/components/shared/WhatsAppIcon'
import {
  CHAT_FILE_ACCEPT,
  ChatAttachmentCard,
  formatBytes,
  getFileCategoryLabel,
  validateChatFileSelection,
} from '@/components/shared/ChatAttachmentCard'
import { UploadScrutinyModal } from '@/components/shared/UploadScrutinyModal'

interface UploadBlockAlert {
  summary: string
  checks: ScrutinyCheck[]
}

export function ChatWidget() {
  const { user, toast } = useAuth()
  const [open,        setOpen]       = useState(false)
  const [input,       setInput]      = useState('')
  const [hasUnread,   setHasUnread]  = useState(false)
  const [unreadCount, setUnreadCount]= useState(0)
  const [token,       setToken]      = useState<string | null>(null)
  const [mounted,     setMounted]    = useState(false)

  const [selectedFile,    setSelectedFile]    = useState<File | null>(null)
  const [filePreviewUrl,  setFilePreviewUrl]  = useState<string | null>(null)
  const [uploading,       setUploading]       = useState(false)
  const [dragging,        setDragging]        = useState(false)
  const [blockAlert,      setBlockAlert]      = useState<UploadBlockAlert | null>(null)
  const [inspectingAtt,   setInspectingAtt]   = useState<ChatAttachmentInfo | null>(null)

  const bottomRef    = useRef<HTMLDivElement>(null)
  const inputRef     = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setMounted(true)
    setToken(localStorage.getItem('nexabank_token'))
  }, [])

  // Create & revoke object URL for staged image preview
  useEffect(() => {
    if (!selectedFile || !selectedFile.type.startsWith('image/')) {
      setFilePreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(selectedFile)
    setFilePreviewUrl(url)
    return () => { URL.revokeObjectURL(url) }
  }, [selectedFile])

  const {
    messages,
    connected,
    typingInfo,
    sendMessage,
    sendTyping,
    loadHistory,
    appendMessage,
  } = useChat({
    token,
    role: 'user',
    onNewMessage: (msg) => {
      if (!open && msg.senderRole === 'admin') {
        setHasUnread(true)
        setUnreadCount(c => c + 1)
      }
    },
    onAttachmentUpdated: (att) => {
      setInspectingAtt(prev => (prev && prev._id === att._id ? att : prev))
    },
  })

  useEffect(() => {
    if (!token) return
    api.chat.history()
      .then(d => loadHistory(d.messages || []))
      .catch(() => {})
  }, [token, loadHistory])

  useEffect(() => {
    if (open) {
      setHasUnread(false)
      setUnreadCount(0)
      setTimeout(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, 50)
    }
  }, [open])

  useEffect(() => {
    if (open) bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, open])

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 100)
  }, [open])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`
  }, [input, open])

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
    if (!dragging) setDragging(true)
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
    const file = e.dataTransfer.files?.[0]
    stageFile(file)
  }

  const handleSend = async () => {
    if (uploading) return

    if (selectedFile) {
      setUploading(true)
      setBlockAlert(null)
      try {
        const res = await api.chat.upload(selectedFile, { message: input.trim() })
        if (res.message) appendMessage(res.message)
        setSelectedFile(null)
        setInput('')
        sendTyping(false)
        if (res.scrutiny?.automatedStatus === 'flagged') {
          toast('File uploaded and flagged for compliance review.', 'info')
        }
      } catch (err: any) {
        const failedChecks: ScrutinyCheck[] = Array.isArray(err.scrutiny?.checks)
          ? err.scrutiny.checks.filter((c: ScrutinyCheck) => c.status === 'fail')
          : []
        setBlockAlert({
          summary: err.message || 'Upload blocked by security scrutiny.',
          checks: failedChecks,
        })
        toast(err.message || 'Upload blocked by security scrutiny', 'error')
      } finally {
        setUploading(false)
      }
      return
    }

    if (!input.trim() || !connected) return
    sendMessage(input.trim())
    setInput('')
    sendTyping(false)
  }

  if (!mounted || !user || user.role === 'admin') return null

  const canSend = !uploading && ((input.trim().length > 0 && connected) || Boolean(selectedFile))

  return (
    <div className="fixed bottom-24 lg:bottom-6 right-4 sm:right-6 z-[80] flex flex-col items-end gap-3">
      {open && (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="relative w-[calc(100vw-2rem)] sm:w-[404px] flex flex-col shadow-float overflow-hidden rounded-3xl border border-slate-200/80 bg-white slide-up"
          style={{
            height: '510px',
            maxHeight: 'calc(100vh - 150px)',
          }}
        >
          {/* Drag-and-Drop Overlay */}
          {dragging && (
            <div className="absolute inset-0 z-30 bg-[#002B5B]/90 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center text-white pointer-events-none">
              <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/30 flex items-center justify-center mb-3">
                <UploadCloud size={28} />
              </div>
              <p className="font-display font-bold text-base">Drop File to Scan &amp; Upload</p>
              <p className="text-xs text-blue-100 mt-1 max-w-xs">
                Supports Images (JPG, PNG, WebP, GIF), Videos (MP4, MOV, WebM), PDF, and Word (DOC, DOCX).
              </p>
            </div>
          )}

          {/* Header */}
          <div className="flex items-center gap-3 px-4 py-3.5 flex-shrink-0 brand-card-gradient text-white">
            <div className="relative">
              <div className="w-10 h-10 rounded-full flex items-center justify-center text-white text-xs font-bold bg-white/15 border border-white/25">
                BRB
              </div>
              <div className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-[#002B5B] ${connected ? 'bg-[#10B981]' : 'bg-slate-400'}`} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-white text-sm font-display font-bold truncate">Blue Ridge Support</p>
              <p className="text-[11px] text-blue-200 flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-[#10B981]' : 'bg-slate-400'}`} />
                {connected ? 'Banking Manager Online' : 'Connecting…'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
            >
              <ChevronDown size={18} />
            </button>
          </div>

          {/* Persistent Telephone & WhatsApp Support Header Strip */}
          <div
            className="flex items-center justify-between px-4 py-2 border-b text-xs flex-shrink-0 bg-[#F4F7FC] border-slate-200/80 text-[#002B5B]"
          >
            <div className="flex items-center gap-1.5 font-semibold truncate">
              <Phone size={12} className="text-[#0052CC]" />
              <a href="tel:+12488346313" className="hover:underline">
                +1 (248) 834-6313
              </a>
            </div>
            <a
              href="https://wa.me/12488346313"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold text-white transition-opacity hover:opacity-90 flex-shrink-0"
              style={{ background: '#0052CC' }}
              title="Open WhatsApp Support Chat (+1 248 834-6313)"
            >
              <WhatsAppIcon size={13} />
              <span>WhatsApp</span>
            </a>
          </div>

          {/* Chat Thread */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#F4F7FC]">
            {messages.length === 0 && (
              <div className="flex justify-start">
                <div className="max-w-[90%] px-4 py-3 text-sm rounded-2xl rounded-bl-sm bg-white shadow-card border border-slate-200/60 space-y-2">
                  <p className="font-semibold text-xs text-[#002B5B]">Blue Ridge Bank Support Desk</p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Hello {user.firstName}, how can our banking support desk assist you today? You can also securely attach images, videos, PDFs, or Word documents using the paperclip button below.
                  </p>
                  <div className="pt-2 border-t border-slate-100 text-xs space-y-1.5">
                    <p className="font-semibold text-[11px] text-slate-500">
                      Direct Telephone &amp; WhatsApp
                    </p>
                    <a
                      href="https://wa.me/12488346313"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-semibold text-xs text-[#0052CC] hover:underline"
                    >
                      <Phone size={11} />
                      <span>+1 (248) 834-6313</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full text-white bg-[#0052CC]">
                        WhatsApp
                      </span>
                    </a>
                  </div>
                  <p className="text-[10px] text-slate-400">support@theblueridges.com</p>
                </div>
              </div>
            )}
            {messages.map((msg, i) => {
              const isMe = msg.senderRole === 'user'
              return (
                <div key={msg._id || i} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[84%] px-3 py-2.5 text-sm shadow-sm space-y-2 ${
                      isMe
                        ? 'rounded-2xl rounded-br-sm text-white'
                        : 'rounded-2xl rounded-bl-sm bg-white border border-slate-200/70 text-[#0A192F]'
                    }`}
                    style={
                      isMe
                        ? { background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }
                        : undefined
                    }
                  >
                    {!isMe && (i === 0 || messages[i - 1]?.senderRole !== msg.senderRole) && (
                      <p className="font-semibold text-[11px] text-[#0052CC]">{msg.senderName}</p>
                    )}

                    {msg.attachment && (
                      <ChatAttachmentCard
                        attachment={msg.attachment}
                        isOwnMessage={isMe}
                        isAdmin={false}
                        onInspect={setInspectingAtt}
                      />
                    )}

                    {msg.message && (
                      <p className="leading-relaxed break-words whitespace-pre-wrap text-[13px]">{msg.message}</p>
                    )}

                    <p
                      className={`text-[10px] ${isMe ? 'text-blue-100 text-right' : 'text-slate-400'}`}
                    >
                      {new Date(msg.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                </div>
              )
            })}
            {typingInfo.isTyping && (
              <div className="flex justify-start">
                <div className="px-4 py-3 rounded-2xl rounded-bl-sm bg-white border border-slate-200/70 shadow-sm">
                  <div className="flex items-center gap-1.5">
                    {[0, 1, 2].map(i => (
                      <div key={i} className="w-1.5 h-1.5 rounded-full bg-[#0052CC] chat-dot" />
                    ))}
                  </div>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Inline Security Block / Validation Alert */}
          {blockAlert && (
            <div className="mx-3 mt-2 p-2.5 rounded-2xl bg-red-50 border border-red-200 text-red-900 text-xs space-y-1 flex-shrink-0">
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
              <p className="text-[11px] leading-snug">{blockAlert.summary}</p>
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

          {/* Staged File Preview Tray */}
          {selectedFile && (
            <div className="mx-3 mt-2 px-3 py-2 rounded-2xl bg-[#F4F7FC] border border-blue-200 flex items-center gap-2.5 flex-shrink-0">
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
                className="p-1.5 rounded-full hover:bg-slate-200/70 text-slate-500 hover:text-red-600 cursor-pointer disabled:opacity-40"
                title="Remove file"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Composer */}
          <div className="px-3 py-3 border-t border-slate-200/80 flex-shrink-0 flex items-end gap-2 bg-white">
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
              className="w-9 h-9 rounded-full flex items-center justify-center border border-slate-200 bg-[#F4F7FC] hover:bg-[#EBF2FF] text-[#002B5B] hover:text-[#0052CC] transition-colors flex-shrink-0 cursor-pointer disabled:opacity-40"
              title="Attach image, video, PDF, or Word document"
              aria-label="Attach file"
            >
              <Paperclip size={16} />
            </button>

            <textarea
              ref={inputRef}
              rows={1}
              maxLength={2000}
              value={input}
              onChange={e => { setInput(e.target.value); sendTyping(e.target.value.length > 0) }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  handleSend()
                }
              }}
              placeholder={
                uploading
                  ? 'Scrutinizing & uploading…'
                  : selectedFile
                    ? 'Add an optional caption… (Shift+Enter for new line)'
                    : 'Write a message… (Shift+Enter for new line)'
              }
              className="flex-1 rounded-2xl border border-slate-200 bg-[#F4F7FC] focus:bg-white focus:border-[#0052CC] px-3.5 py-2 text-sm font-sans leading-snug outline-none min-w-0 max-h-[120px] overflow-y-auto resize-none transition-colors"
              style={{ color: '#0A192F' }}
              disabled={uploading || (!connected && !selectedFile)}
            />

            <button
              type="button"
              onClick={handleSend}
              disabled={!canSend}
              className="w-10 h-10 rounded-full flex items-center justify-center transition-all disabled:opacity-40 flex-shrink-0 shadow-brand cursor-pointer"
              style={{ background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }}
              title={selectedFile ? 'Scan & Send File' : 'Send Message'}
            >
              {uploading ? (
                <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
              ) : (
                <Send size={15} className="text-white" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Floating Circular FAB */}
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="w-14 h-14 rounded-full flex items-center justify-center shadow-brand border-2 border-white transition-transform hover:scale-105 active:scale-95 relative cursor-pointer"
        style={{
          background: open
            ? '#002B5B'
            : 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)',
        }}
        aria-label="Chat with support"
      >
        {open ? <X size={20} className="text-white" /> : <MessageCircle size={22} className="text-white" />}
        {!open && (unreadCount > 0 || hasUnread) && (
          <span className="absolute -top-1 -right-1 min-w-[20px] h-5 rounded-full flex items-center justify-center bg-red-500 text-white text-[10px] font-bold px-1 ring-2 ring-white">
            {unreadCount > 9 ? '9+' : unreadCount || 1}
          </span>
        )}
      </button>

      {inspectingAtt && (
        <UploadScrutinyModal
          attachment={inspectingAtt}
          mode="user"
          onClose={() => setInspectingAtt(null)}
        />
      )}
    </div>
  )
}
