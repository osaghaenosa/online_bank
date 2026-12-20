'use client'
import { useEffect, useRef, useState, useCallback } from 'react'
import { io, Socket } from 'socket.io-client'

const SOCKET_URL = process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:5000'

export interface ScrutinyCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

export interface ChatAttachmentInfo {
  _id: string
  roomId: string
  messageId: string | null
  uploaderId: string | null
  uploaderRole: 'user' | 'admin'
  uploaderName: string
  originalName: string
  sanitizedName: string
  extension: string
  claimedMime: string
  verifiedMime: string
  category: 'image' | 'video' | 'pdf' | 'word' | 'unknown'
  sizeBytes: number
  sha256: string
  storageProvider?: string
  metadata?: {
    width?: number
    height?: number
    pdfVersion?: string
    pageCount?: number
    wordCount?: number
    zipEntries?: number
    videoBrand?: string
    externalLinks?: number
  }
  previewText?: string
  scrutiny: {
    automatedStatus: 'passed' | 'flagged' | 'blocked'
    riskLevel: 'low' | 'medium' | 'high'
    summary: string
    flags: string[]
    checks: ScrutinyCheck[]
    scannedAt: string
  }
  reviewStatus: 'pending' | 'approved' | 'flagged' | 'rejected' | 'blocked'
  reviewedByName?: string
  reviewedAt?: string | null
  reviewNotes?: string
  quarantined: boolean
  deleted: boolean
  accessible: boolean
  fileUrl: string
  downloadUrl: string
  createdAt: string
  updatedAt?: string
  roomUser?: { _id: string; firstName: string; lastName: string; email: string } | null
}

export interface ChatMsg {
  _id: string
  roomId: string
  senderId: string
  senderRole: 'user' | 'admin'
  senderName: string
  message: string
  attachment?: ChatAttachmentInfo | null
  read: boolean
  edited?: boolean
  editedAt?: string | null
  createdAt: string
}

interface UseChatOptions {
  token: string | null
  roomId?: string        // for admin: userId of the open conversation
  role: 'user' | 'admin'
  onNewMessage?: (msg: ChatMsg) => void
  onAttachmentUpdated?: (att: ChatAttachmentInfo) => void
  onMessageEdited?: (msg: ChatMsg) => void
  onMessageDeleted?: (payload: { messageId: string; roomId: string }) => void
  onAttachmentBlocked?: (att: ChatAttachmentInfo) => void
}

export function useChat({
  token,
  roomId,
  role,
  onNewMessage,
  onAttachmentUpdated,
  onMessageEdited,
  onMessageDeleted,
  onAttachmentBlocked,
}: UseChatOptions) {
  const socketRef    = useRef<Socket | null>(null)
  const [messages,   setMessages]   = useState<ChatMsg[]>([])
  const [connected,  setConnected]  = useState(false)
  const [typingInfo, setTypingInfo] = useState<{ fromName?: string; isTyping: boolean }>({ isTyping: false })
  const typingTimer  = useRef<ReturnType<typeof setTimeout> | null>(null)

  // ── Keep callbacks in refs so the socket listener never goes stale ────────
  const onNewMessageRef = useRef(onNewMessage)
  useEffect(() => { onNewMessageRef.current = onNewMessage }, [onNewMessage])

  const onAttachmentUpdatedRef = useRef(onAttachmentUpdated)
  useEffect(() => { onAttachmentUpdatedRef.current = onAttachmentUpdated }, [onAttachmentUpdated])

  const onMessageEditedRef = useRef(onMessageEdited)
  useEffect(() => { onMessageEditedRef.current = onMessageEdited }, [onMessageEdited])

  const onMessageDeletedRef = useRef(onMessageDeleted)
  useEffect(() => { onMessageDeletedRef.current = onMessageDeleted }, [onMessageDeleted])

  const onAttachmentBlockedRef = useRef(onAttachmentBlocked)
  useEffect(() => { onAttachmentBlockedRef.current = onAttachmentBlocked }, [onAttachmentBlocked])

  // ── Keep roomId in a ref for the same reason ──────────────────────────────
  const roomIdRef = useRef(roomId)
  useEffect(() => { roomIdRef.current = roomId }, [roomId])

  // ── Socket lifecycle — only recreate when token or role changes ───────────
  useEffect(() => {
    if (!token) return

    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
    })
    socketRef.current = socket

    socket.on('connect',    () => { setConnected(true) })
    socket.on('disconnect', () => { setConnected(false) })
    socket.on('connect_error', (err) => {
      console.warn('Socket connect error:', err.message)
      setConnected(false)
    })

    socket.on('new_message', (msg: ChatMsg) => {
      const relevant =
        role === 'user' ||
        !roomIdRef.current ||
        msg.roomId === roomIdRef.current

      if (relevant) {
        setMessages(prev => {
          if (prev.some(m => m._id === msg._id)) return prev
          return [...prev, msg]
        })
      }

      onNewMessageRef.current?.(msg)
    })

    socket.on('attachment_updated', (att: ChatAttachmentInfo) => {
      setMessages(prev =>
        prev.map(m => (m.attachment?._id === att._id ? { ...m, attachment: att } : m))
      )
      onAttachmentUpdatedRef.current?.(att)
    })

    socket.on('message_edited', (msg: ChatMsg) => {
      setMessages(prev => prev.map(m => (m._id === msg._id ? msg : m)))
      onMessageEditedRef.current?.(msg)
    })

    socket.on('message_deleted', (payload: { messageId: string; roomId: string }) => {
      setMessages(prev => prev.filter(m => m._id !== payload.messageId))
      onMessageDeletedRef.current?.(payload)
    })

    socket.on('attachment_blocked', (att: ChatAttachmentInfo) => {
      onAttachmentBlockedRef.current?.(att)
    })

    socket.on('typing', (data: {
      fromAdmin?: boolean
      fromUserId?: string
      fromName?: string
      isTyping: boolean
    }) => {
      if (role === 'user' && data.fromAdmin) {
        setTypingInfo({ isTyping: data.isTyping })
      } else if (role === 'admin' && data.fromUserId === roomIdRef.current) {
        setTypingInfo({ fromName: data.fromName, isTyping: data.isTyping })
      }
    })

    return () => {
      socket.disconnect()
      socketRef.current = null
      setConnected(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, role])

  // ── Send a text message ───────────────────────────────────────────────────
  const sendMessage = useCallback((message: string, toUserId?: string) => {
    const socket = socketRef.current
    if (!socket?.connected || !message.trim()) return

    if (role === 'user') {
      socket.emit('user_message', { message })
    } else if (role === 'admin' && toUserId) {
      socket.emit('admin_message', { toUserId, message })
    }
  }, [role])

  // ── Typing indicator ──────────────────────────────────────────────────────
  const sendTyping = useCallback((isTyping: boolean, toUserId?: string) => {
    const socket = socketRef.current
    if (!socket?.connected) return

    socket.emit('typing', { isTyping, toUserId })

    if (isTyping) {
      if (typingTimer.current) clearTimeout(typingTimer.current)
      typingTimer.current = setTimeout(() => {
        socket.emit('typing', { isTyping: false, toUserId })
        setTypingInfo({ isTyping: false })
      }, 2000)
    }
  }, [])

  // ── Load history (used by parent to populate messages from REST) ──────────
  const loadHistory = useCallback((msgs: ChatMsg[]) => {
    setMessages(msgs)
  }, [])

  // ── Append a single message locally (deduplicated) ────────────────────────
  const appendMessage = useCallback((msg: ChatMsg) => {
    setMessages(prev => {
      if (prev.some(m => m._id === msg._id)) return prev
      return [...prev, msg]
    })
  }, [])

  return { messages, connected, typingInfo, sendMessage, sendTyping, loadHistory, appendMessage }
}
