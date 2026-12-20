'use client'
import {
  FileText,
  Film,
  Image as ImageIcon,
  ShieldCheck,
  ShieldAlert,
  Eye,
  Download,
  Lock,
  Ban,
  CheckCircle2,
  AlertTriangle,
  Clock,
} from 'lucide-react'
import type { ChatAttachmentInfo } from '@/hooks/useChat'
import { api } from '@/lib/api'

export const CHAT_FILE_ACCEPT =
  '.jpg,.jpeg,.png,.webp,.gif,.mp4,.mov,.webm,.pdf,.doc,.docx,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const CLIENT_LIMITS: Record<string, { category: 'image' | 'video' | 'pdf' | 'word'; maxBytes: number }> = {
  jpg:  { category: 'image', maxBytes: 10 * 1024 * 1024 },
  jpeg: { category: 'image', maxBytes: 10 * 1024 * 1024 },
  png:  { category: 'image', maxBytes: 10 * 1024 * 1024 },
  webp: { category: 'image', maxBytes: 10 * 1024 * 1024 },
  gif:  { category: 'image', maxBytes: 10 * 1024 * 1024 },
  mp4:  { category: 'video', maxBytes: 50 * 1024 * 1024 },
  mov:  { category: 'video', maxBytes: 50 * 1024 * 1024 },
  webm: { category: 'video', maxBytes: 50 * 1024 * 1024 },
  pdf:  { category: 'pdf',   maxBytes: 15 * 1024 * 1024 },
  doc:  { category: 'word',  maxBytes: 15 * 1024 * 1024 },
  docx: { category: 'word',  maxBytes: 15 * 1024 * 1024 },
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function getAttachmentCategoryLabel(category: ChatAttachmentInfo['category'] | string): string {
  switch (String(category || '').toLowerCase()) {
    case 'image':
      return 'Image Attachment'
    case 'video':
      return 'Video Attachment'
    case 'pdf':
      return 'PDF Document'
    case 'word':
      return 'Word Document'
    default:
      return 'File Attachment'
  }
}

export function getFileCategoryLabel(file: File): string {
  const type = String(file.type || '').toLowerCase()
  const parts = String(file.name || '').split('.')
  const ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : ''

  if (type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
    return 'Image attached'
  }
  if (type.startsWith('video/') || ['mp4', 'mov', 'webm'].includes(ext)) {
    return 'Video attached'
  }
  if (type === 'application/pdf' || ext === 'pdf') {
    return 'PDF document attached'
  }
  if (type.includes('word') || ['doc', 'docx'].includes(ext)) {
    return 'Word document attached'
  }
  return 'File attached'
}

export function validateChatFileSelection(
  file: File
): { ok: true; category: 'image' | 'video' | 'pdf' | 'word'; ext: string } | { ok: false; error: string } {
  const parts = file.name.split('.')
  const ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : ''

  if (ext === 'svg' || ext === 'svgz') {
    return { ok: false, error: 'SVG images are blocked due to script/XSS risk. Use JPG, PNG, WebP, or GIF.' }
  }
  if (ext === 'docm' || ext === 'dotm') {
    return { ok: false, error: 'Macro-enabled Word files (.docm/.dotm) are blocked. Use .docx or .doc.' }
  }

  const spec = CLIENT_LIMITS[ext]
  if (!spec) {
    return {
      ok: false,
      error: `Unsupported file type ".${ext || 'unknown'}". Allowed: JPG, PNG, WebP, GIF, MP4, MOV, WebM, PDF, DOC, DOCX.`,
    }
  }
  if (file.size < 8) {
    return { ok: false, error: 'Selected file is empty or corrupted.' }
  }
  if (file.size > spec.maxBytes) {
    return {
      ok: false,
      error: `File (${formatBytes(file.size)}) exceeds the ${formatBytes(spec.maxBytes)} limit for ${spec.category}.`,
    }
  }
  return { ok: true, category: spec.category, ext }
}

export function getReviewStatusMeta(status: ChatAttachmentInfo['reviewStatus']) {
  switch (status) {
    case 'approved':
      return {
        label: 'Verified',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        dotClass: 'bg-emerald-500',
      }
    case 'flagged':
      return {
        label: 'Flagged',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        dotClass: 'bg-amber-500',
      }
    case 'rejected':
      return {
        label: 'Quarantined',
        badgeClass: 'bg-red-50 text-red-700 border-red-200',
        dotClass: 'bg-red-500',
      }
    case 'blocked':
      return {
        label: 'Auto-Blocked',
        badgeClass: 'bg-red-100 text-red-800 border-red-300',
        dotClass: 'bg-red-600',
      }
    default:
      return {
        label: 'Pending Scrutiny',
        badgeClass: 'bg-blue-50 text-[#0052CC] border-blue-200',
        dotClass: 'bg-[#0052CC]',
      }
  }
}

export function getRiskLevelMeta(risk: 'low' | 'medium' | 'high') {
  switch (risk) {
    case 'high':
      return { label: 'High Risk', badgeClass: 'bg-red-50 text-red-700 border-red-200' }
    case 'medium':
      return { label: 'Medium Risk', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' }
    default:
      return { label: 'Low Risk', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
  }
}

export function getAutomatedStatusMeta(status: 'passed' | 'flagged' | 'blocked') {
  switch (status) {
    case 'blocked':
      return { label: 'Auto-Blocked', badgeClass: 'bg-red-100 text-red-800 border-red-300' }
    case 'flagged':
      return { label: 'Auto-Flagged', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' }
    default:
      return { label: 'Checks Passed', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
  }
}

interface ChatAttachmentCardProps {
  attachment: ChatAttachmentInfo
  isOwnMessage: boolean
  isAdmin: boolean
  onInspect: (att: ChatAttachmentInfo) => void
}

export function ChatAttachmentCard({
  attachment,
  isAdmin,
  onInspect,
}: ChatAttachmentCardProps) {
  const reviewMeta = getReviewStatusMeta(attachment.reviewStatus)
  const riskMeta = getRiskLevelMeta(attachment.scrutiny?.riskLevel || 'low')

  // Quarantined / rejected / purged state when inaccessible
  if (!attachment.accessible) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50/95 p-3 text-left text-red-900 space-y-1.5 min-w-[220px]">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0">
            {attachment.deleted ? <Ban size={14} /> : <Lock size={14} />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-red-900 truncate">{getAttachmentCategoryLabel(attachment.category)}</p>
            <p className="text-[10px] font-semibold text-red-700">
              {attachment.deleted ? 'Attachment Purged by Compliance' : 'Quarantined by Compliance'}
            </p>
          </div>
        </div>
        {attachment.reviewNotes && (
          <p className="text-[11px] text-red-800 bg-white/70 rounded-lg px-2 py-1 border border-red-100 leading-snug">
            {attachment.reviewNotes}
          </p>
        )}
        <button
          type="button"
          onClick={() => onInspect(attachment)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
        >
          <ShieldAlert size={11} />
          <span>View Scrutiny Report</span>
        </button>
      </div>
    )
  }

  const fileUrl = api.chat.attachmentFileUrl(attachment._id)
  const downloadUrl = api.chat.attachmentFileUrl(attachment._id, true)

  const renderStatusIcon = () => {
    if (attachment.reviewStatus === 'approved') return <CheckCircle2 size={10} />
    if (attachment.reviewStatus === 'flagged') return <AlertTriangle size={10} />
    if (attachment.reviewStatus === 'rejected' || attachment.reviewStatus === 'blocked') return <ShieldAlert size={10} />
    return <Clock size={10} />
  }

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white text-[#0A192F] overflow-hidden shadow-sm min-w-[220px] max-w-[300px]">
      {/* Visual Preview / File Summary */}
      {attachment.category === 'image' && (
        <button
          type="button"
          onClick={() => onInspect(attachment)}
          className="relative block w-full bg-slate-100 group cursor-pointer overflow-hidden"
        >
          <img
            src={fileUrl}
            alt="Attached image"
            className="w-full max-h-48 object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
            <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 text-[#002B5B] text-[11px] font-semibold shadow">
              <Eye size={12} />
              {isAdmin ? 'Scrutinize Image' : 'Preview'}
            </span>
          </div>
          {attachment.metadata?.width && attachment.metadata?.height && (
            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[9px] font-mono">
              {attachment.metadata.width}×{attachment.metadata.height}
            </span>
          )}
        </button>
      )}

      {attachment.category === 'video' && (
        <div className="bg-slate-950">
          <video
            controls
            preload="metadata"
            src={fileUrl}
            className="w-full max-h-48 bg-black"
          />
        </div>
      )}

      {(attachment.category === 'pdf' || attachment.category === 'word') && (
        <button
          type="button"
          onClick={() => onInspect(attachment)}
          className="w-full flex items-center gap-2.5 p-2.5 text-left hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
              attachment.category === 'pdf'
                ? 'bg-red-50 text-red-600 border border-red-100'
                : 'bg-[#EBF2FF] text-[#0052CC] border border-blue-100'
            }`}
          >
            <FileText size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[#002B5B] truncate">{getAttachmentCategoryLabel(attachment.category)}</p>
            <p className="text-[10px] text-slate-500 mt-0.5">
              {attachment.category === 'pdf' ? 'PDF' : attachment.extension.toUpperCase()} · {formatBytes(attachment.sizeBytes)}
              {attachment.category === 'pdf' && attachment.metadata?.pageCount
                ? ` · ${attachment.metadata.pageCount}p`
                : ''}
              {attachment.category === 'word' && typeof attachment.metadata?.wordCount === 'number'
                ? ` · ~${attachment.metadata.wordCount}w`
                : ''}
            </p>
          </div>
        </button>
      )}

      {/* Filename bar for image / video */}
      {(attachment.category === 'image' || attachment.category === 'video') && (
        <div className="px-2.5 pt-2 pb-1 flex items-center gap-1.5 text-[11px] text-slate-600">
          {attachment.category === 'image' ? (
            <ImageIcon size={12} className="text-[#0052CC] flex-shrink-0" />
          ) : (
            <Film size={12} className="text-[#0052CC] flex-shrink-0" />
          )}
          <span className="truncate font-medium text-[#002B5B] flex-1">{getAttachmentCategoryLabel(attachment.category)}</span>
          <span className="text-[10px] text-slate-400 flex-shrink-0">{formatBytes(attachment.sizeBytes)}</span>
        </div>
      )}

      {/* Scrutiny Footer */}
      <div className="px-2.5 py-2 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 flex-wrap">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${reviewMeta.badgeClass}`}
          >
            {renderStatusIcon()}
            <span>{reviewMeta.label}</span>
          </span>
          {attachment.scrutiny?.riskLevel && attachment.scrutiny.riskLevel !== 'low' && (
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${riskMeta.badgeClass}`}
            >
              {riskMeta.label}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onInspect(attachment)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#EBF2FF] hover:bg-blue-100 text-[#0052CC] text-[10px] font-bold transition-colors cursor-pointer"
          >
            {isAdmin ? <ShieldCheck size={11} /> : <Eye size={11} />}
            <span>{isAdmin ? 'Scrutinize' : 'Preview & Scan'}</span>
          </button>
          <a
            href={downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1 rounded-lg text-slate-500 hover:text-[#002B5B] hover:bg-slate-200/70 transition-colors"
            title="Download file"
          >
            <Download size={12} />
          </a>
        </div>
      </div>
    </div>
  )
}
