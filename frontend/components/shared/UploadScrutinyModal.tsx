'use client'
import { useEffect, useState } from 'react'
import {
  X,
  ZoomIn,
  ZoomOut,
  ExternalLink,
  Download,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Copy,
  Check,
  Lock,
  Trash2,
  FileText,
  Film,
  Image as ImageIcon,
  Flag,
  Clock,
} from 'lucide-react'
import type { ChatAttachmentInfo } from '@/hooks/useChat'
import { api, fmtDateTime } from '@/lib/api'
import {
  formatBytes,
  getAttachmentCategoryLabel,
  getAutomatedStatusMeta,
  getReviewStatusMeta,
  getRiskLevelMeta,
} from './ChatAttachmentCard'

interface UploadScrutinyModalProps {
  attachment: ChatAttachmentInfo
  mode: 'admin' | 'user'
  onClose: () => void
  onUpdated?: (att: ChatAttachmentInfo) => void
  onDeleted?: (id: string) => void
}

export function UploadScrutinyModal({
  attachment,
  mode,
  onClose,
  onUpdated,
  onDeleted,
}: UploadScrutinyModalProps) {
  const [currentAtt, setCurrentAtt] = useState<ChatAttachmentInfo>(attachment)
  const [zoom, setZoom] = useState<1 | 1.5 | 2>(1)
  const [notes, setNotes] = useState(attachment.reviewNotes || '')
  const [saving, setSaving] = useState<'approved' | 'flagged' | 'rejected' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [confirmPurge, setConfirmPurge] = useState(false)
  const [copiedHash, setCopiedHash] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    setCurrentAtt(attachment)
    setNotes(attachment.reviewNotes || '')
    setConfirmPurge(false)
    setErrorMsg('')
    setZoom(1)
  }, [attachment])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const autoMeta = getAutomatedStatusMeta(currentAtt.scrutiny?.automatedStatus || 'passed')
  const reviewMeta = getReviewStatusMeta(currentAtt.reviewStatus)
  const riskMeta = getRiskLevelMeta(currentAtt.scrutiny?.riskLevel || 'low')

  const fileUrl = currentAtt.accessible ? api.chat.attachmentFileUrl(currentAtt._id) : ''
  const downloadUrl = currentAtt.accessible ? api.chat.attachmentFileUrl(currentAtt._id, true) : ''

  const handleCopyHash = async () => {
    if (!currentAtt.sha256) return
    try {
      await navigator.clipboard.writeText(currentAtt.sha256)
      setCopiedHash(true)
      setTimeout(() => setCopiedHash(false), 1800)
    } catch {
      // Clipboard unavailable
    }
  }

  const handleVerdict = async (status: 'approved' | 'flagged' | 'rejected') => {
    setErrorMsg('')
    setSaving(status)
    try {
      const res = await api.chat.reviewAttachment(currentAtt._id, {
        reviewStatus: status,
        reviewNotes: notes.trim(),
      })
      const updated: ChatAttachmentInfo = res.attachment
      setCurrentAtt(updated)
      onUpdated?.(updated)
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update scrutiny verdict')
    } finally {
      setSaving(null)
    }
  }

  const handlePurge = async () => {
    setErrorMsg('')
    setDeleting(true)
    try {
      await api.chat.deleteAttachment(currentAtt._id, false)
      onDeleted?.(currentAtt._id)
      onClose()
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to purge attachment')
    } finally {
      setDeleting(false)
    }
  }

  const renderCheckIcon = (status: 'pass' | 'warn' | 'fail') => {
    if (status === 'pass') return <CheckCircle2 size={14} className="text-emerald-600 flex-shrink-0 mt-0.5" />
    if (status === 'warn') return <AlertTriangle size={14} className="text-amber-600 flex-shrink-0 mt-0.5" />
    return <XCircle size={14} className="text-red-600 flex-shrink-0 mt-0.5" />
  }

  const renderCategoryIcon = () => {
    if (currentAtt.category === 'image') return <ImageIcon size={16} className="text-[#0052CC]" />
    if (currentAtt.category === 'video') return <Film size={16} className="text-[#0052CC]" />
    return <FileText size={16} className={currentAtt.category === 'pdf' ? 'text-red-600' : 'text-[#0052CC]'} />
  }

  return (
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center p-3 sm:p-5 bg-[#00142B]/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-[#F8FAFC] flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EBF2FF] flex items-center justify-center flex-shrink-0">
              {renderCategoryIcon()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display font-bold text-sm sm:text-base text-[#002B5B] truncate max-w-[320px] sm:max-w-md">
                  {getAttachmentCategoryLabel(currentAtt.category)}
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${reviewMeta.badgeClass}`}>
                  {reviewMeta.label}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${riskMeta.badgeClass}`}>
                  {riskMeta.label}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {currentAtt.verifiedMime} · {formatBytes(currentAtt.sizeBytes)} · Uploaded by {currentAtt.uploaderName} ({currentAtt.uploaderRole})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {currentAtt.accessible && (
              <>
                {currentAtt.category !== 'word' && (
                  <a
                    href={fileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#002B5B]"
                  >
                    <ExternalLink size={13} />
                    <span>Open</span>
                  </a>
                )}
                <a
                  href={downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0052CC] hover:bg-[#003D99] text-white text-xs font-semibold"
                >
                  <Download size={13} />
                  <span className="hidden sm:inline">Download</span>
                </a>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:text-[#002B5B] hover:bg-slate-200/70 transition-colors cursor-pointer"
              aria-label="Close scrutiny inspector"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Main 2-Column Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* Left Column — Safe Previewer */}
          <div className="lg:col-span-7 bg-[#F4F7FC] p-4 sm:p-5 flex flex-col gap-3 border-b lg:border-b-0 lg:border-r border-slate-200 min-h-[300px]">
            {(!currentAtt.accessible || currentAtt.reviewStatus === 'blocked') ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 rounded-2xl bg-red-50 border border-red-200">
                <div className="w-14 h-14 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center mb-3">
                  {currentAtt.reviewStatus === 'blocked' ? <ShieldAlert size={28} /> : <Lock size={28} />}
                </div>
                <h4 className="font-display font-bold text-base text-red-900 mb-1">
                  {currentAtt.reviewStatus === 'blocked'
                    ? 'Blocked by Automated Security Scrutiny'
                    : currentAtt.deleted
                      ? 'Attachment Permanently Purged'
                      : 'Attachment Quarantined'}
                </h4>
                <p className="text-xs text-red-800 max-w-md leading-relaxed">
                  {currentAtt.reviewStatus === 'blocked'
                    ? currentAtt.scrutiny.summary
                    : currentAtt.deleted
                      ? 'This file was removed from storage by an administrator.'
                      : 'Access to this file has been locked by compliance review.'}
                </p>
                {currentAtt.reviewNotes && (
                  <p className="mt-3 text-xs bg-white px-3.5 py-2 rounded-xl border border-red-200 text-red-900 max-w-md">
                    <strong>Compliance Note:</strong> {currentAtt.reviewNotes}
                  </p>
                )}
              </div>
            ) : currentAtt.category === 'image' ? (
              <>
                <div className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-600">Zoom:</span>
                    {([1, 1.5, 2] as const).map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={() => setZoom(z)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                          zoom === z
                            ? 'bg-[#0052CC] text-white'
                            : 'bg-slate-100 text-[#002B5B] hover:bg-slate-200'
                        }`}
                      >
                        {Math.round(z * 100)}%
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <button
                      type="button"
                      onClick={() => setZoom(zoom === 2 ? 1.5 : 1)}
                      className="p-1 rounded hover:bg-slate-100 cursor-pointer"
                      title="Zoom out"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(zoom === 1 ? 1.5 : 2)}
                      className="p-1 rounded hover:bg-slate-100 cursor-pointer"
                      title="Zoom in"
                    >
                      <ZoomIn size={14} />
                    </button>
                    {currentAtt.metadata?.width && currentAtt.metadata?.height && (
                      <span className="font-mono font-semibold text-[#002B5B]">
                        {currentAtt.metadata.width} × {currentAtt.metadata.height} px
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex-1 overflow-auto rounded-2xl border border-slate-200 bg-slate-900/5 p-3 flex items-center justify-center max-h-[62vh]">
                  <img
                    src={fileUrl}
                    alt={getAttachmentCategoryLabel(currentAtt.category)}
                    style={zoom === 1 ? undefined : { width: `${zoom * 100}%`, maxWidth: 'none' }}
                    className={zoom === 1 ? 'max-w-full max-h-[56vh] object-contain rounded-lg shadow-sm' : 'rounded-lg shadow-sm'}
                  />
                </div>
              </>
            ) : currentAtt.category === 'video' ? (
              <div className="flex-1 flex flex-col gap-2">
                <div className="rounded-2xl overflow-hidden bg-black border border-slate-800 flex items-center justify-center">
                  <video
                    controls
                    src={fileUrl}
                    className="w-full max-h-[60vh]"
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
                  <span>Container brand: <strong className="text-[#002B5B]">{currentAtt.metadata?.videoBrand || currentAtt.extension.toUpperCase()}</strong></span>
                  <span>{formatBytes(currentAtt.sizeBytes)}</span>
                </div>
              </div>
            ) : currentAtt.category === 'pdf' ? (
              <div className="flex-1 flex flex-col gap-2.5">
                {currentAtt.scrutiny?.automatedStatus === 'flagged' && (
                  <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                    <AlertTriangle size={15} className="text-amber-600 flex-shrink-0 mt-0.5" />
                    <span>
                      <strong>Caution:</strong> Automated scrutiny flagged non-standard PDF objects ({currentAtt.scrutiny.flags.join('; ')}). Review carefully.
                    </span>
                  </div>
                )}
                <iframe
                  src={fileUrl}
                  title={getAttachmentCategoryLabel(currentAtt.category)}
                  className="w-full flex-1 min-h-[420px] h-[60vh] rounded-2xl border border-slate-200 bg-white"
                />
              </div>
            ) : (
              /* Word (.docx / .doc) Sandboxed Plain-Text Reader */
              <div className="flex-1 flex flex-col gap-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2 bg-white px-3.5 py-2.5 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#002B5B]">
                    <ShieldCheck size={15} className="text-[#0052CC]" />
                    <span>Sandboxed Plain-Text Document Reader</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {typeof currentAtt.metadata?.wordCount === 'number' ? `~${currentAtt.metadata.wordCount} words` : 'Word Document'}
                    {currentAtt.metadata?.zipEntries ? ` · ${currentAtt.metadata.zipEntries} archive entries` : ''}
                  </span>
                </div>

                {currentAtt.extension === 'doc' && (
                  <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                    <AlertTriangle size={15} className="text-amber-600 flex-shrink-0 mt-0.5" />
                    <span>
                      Legacy binary <strong>.doc</strong> format — showing best-effort extracted ASCII preview. Download only if trusted.
                    </span>
                  </div>
                )}

                <div className="flex-1 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 overflow-y-auto max-h-[56vh] min-h-[280px]">
                  {currentAtt.previewText ? (
                    <pre className="whitespace-pre-wrap font-sans text-xs sm:text-sm leading-relaxed text-slate-800 break-words">
                      {currentAtt.previewText}
                    </pre>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-center py-10 text-slate-500">
                      <FileText size={28} className="opacity-30 mb-2" />
                      <p className="text-xs font-semibold text-[#002B5B]">No plain text could be extracted</p>
                      <p className="text-[11px] mt-1 max-w-xs">
                        This document may contain primarily embedded images or formatting. Use Download above to open locally.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right Column — Automated & Human Scrutiny Dossier */}
          <div className="lg:col-span-5 p-4 sm:p-5 space-y-4 overflow-y-auto bg-white">
            {/* Automated Verdict Card */}
            <div className="rounded-2xl border border-slate-200 p-3.5 bg-[#F8FAFC] space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold uppercase tracking-wide text-[#002B5B]">
                  Automated Security Scan
                </span>
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${autoMeta.badgeClass}`}>
                  {autoMeta.label}
                </span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">
                {currentAtt.scrutiny?.summary}
              </p>
            </div>

            {/* File Fingerprint & Metadata */}
            <div className="rounded-2xl border border-slate-200 p-3.5 space-y-2.5 text-xs">
              <p className="font-bold text-[#002B5B]">File Metadata &amp; Fingerprint</p>
              <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                <div className="col-span-2">
                  {mode === 'admin' ? (
                    <>
                      <span className="text-slate-400 block">Assigned File Reference</span>
                      <span className="font-semibold text-[#002B5B] break-all">{currentAtt.sanitizedName}</span>
                    </>
                  ) : (
                    <>
                      <span className="text-slate-400 block">Attachment Type</span>
                      <span className="font-semibold text-[#002B5B]">{getAttachmentCategoryLabel(currentAtt.category)}</span>
                    </>
                  )}
                </div>
                <div>
                  <span className="text-slate-400 block">Verified MIME</span>
                  <span className="font-mono text-[#002B5B] break-all">{currentAtt.verifiedMime}</span>
                  {currentAtt.claimedMime && currentAtt.claimedMime !== currentAtt.verifiedMime && (
                    <span className="text-[10px] text-slate-500 block">Claimed: {currentAtt.claimedMime}</span>
                  )}
                </div>
                <div>
                  <span className="text-slate-400 block">Size &amp; Category</span>
                  <span className="font-semibold text-[#002B5B] uppercase">
                    {currentAtt.category} · {formatBytes(currentAtt.sizeBytes)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Uploaded By</span>
                  <span className="font-semibold text-[#002B5B]">
                    {currentAtt.uploaderName} ({currentAtt.uploaderRole})
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Uploaded At</span>
                  <span className="text-slate-700">{fmtDateTime(currentAtt.createdAt)}</span>
                </div>

                {/* Format-specific metadata */}
                {currentAtt.metadata?.width && currentAtt.metadata?.height && (
                  <div>
                    <span className="text-slate-400 block">Dimensions</span>
                    <span className="font-mono text-[#002B5B]">
                      {currentAtt.metadata.width} × {currentAtt.metadata.height} px
                    </span>
                  </div>
                )}
                {currentAtt.metadata?.pdfVersion && (
                  <div>
                    <span className="text-slate-400 block">PDF Details</span>
                    <span className="text-[#002B5B]">
                      v{currentAtt.metadata.pdfVersion} · {currentAtt.metadata.pageCount ?? '?'} pages
                    </span>
                  </div>
                )}
                {typeof currentAtt.metadata?.externalLinks === 'number' && currentAtt.metadata.externalLinks > 0 && (
                  <div>
                    <span className="text-slate-400 block">External Links</span>
                    <span className="font-semibold text-amber-700">{currentAtt.metadata.externalLinks} detected</span>
                  </div>
                )}
              </div>

              {currentAtt.sha256 && (
                <div className="pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] text-slate-400">SHA-256 Digest</span>
                    <button
                      type="button"
                      onClick={handleCopyHash}
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#0052CC] hover:underline cursor-pointer"
                    >
                      {copiedHash ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedHash ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <p className="font-code text-[10px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 break-all text-slate-700">
                    {currentAtt.sha256}
                  </p>
                </div>
              )}
            </div>

            {/* Automated Checks Checklist */}
            <div className="rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
              <p className="text-xs font-bold text-[#002B5B]">Scrutiny Checklist ({currentAtt.scrutiny?.checks?.length || 0} checks)</p>
              <div className="space-y-2">
                {(currentAtt.scrutiny?.checks || []).map((chk) => (
                  <div
                    key={chk.id}
                    className={`flex items-start gap-2 p-2 rounded-xl border text-xs ${
                      chk.status === 'fail'
                        ? 'bg-red-50/70 border-red-200 text-red-900'
                        : chk.status === 'warn'
                          ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                          : 'bg-slate-50/70 border-slate-200/80 text-slate-700'
                    }`}
                  >
                    {renderCheckIcon(chk.status)}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[11px] text-[#002B5B]">{chk.label}</p>
                      <p className="text-[11px] leading-snug mt-0.5 break-words">{chk.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Human Compliance Review Info */}
            {(currentAtt.reviewedByName || currentAtt.reviewNotes) && (
              <div className="rounded-2xl border border-slate-200 p-3.5 bg-[#F4F7FC] text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-[#002B5B]">
                  <Clock size={13} className="text-[#0052CC]" />
                  <span>Last Review Record</span>
                </div>
                {currentAtt.reviewedByName && (
                  <p className="text-[11px] text-slate-600">
                    Reviewed by <strong>{currentAtt.reviewedByName}</strong>
                    {currentAtt.reviewedAt ? ` on ${fmtDateTime(currentAtt.reviewedAt)}` : ''}
                  </p>
                )}
                {currentAtt.reviewNotes && (
                  <p className="text-[11px] text-slate-700 bg-white rounded-lg p-2 border border-slate-200 mt-1">
                    {currentAtt.reviewNotes}
                  </p>
                )}
              </div>
            )}

            {/* Admin Verdict Controls */}
            {mode === 'admin' && !currentAtt.deleted && currentAtt.reviewStatus !== 'blocked' && (
              <div className="rounded-2xl border-2 border-[#0052CC]/20 bg-[#EBF2FF]/40 p-3.5 space-y-3">
                <p className="text-xs font-bold text-[#002B5B] flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-[#0052CC]" />
                  <span>Admin Compliance Verdict</span>
                </p>

                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add scrutiny notes or rejection reason (visible to client if quarantined)…"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#0052CC] resize-none"
                />

                {errorMsg && (
                  <p className="text-xs text-red-600 font-semibold">{errorMsg}</p>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={!!saving || deleting}
                    onClick={() => handleVerdict('approved')}
                    className="flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 size={13} />
                    <span>{saving === 'approved' ? 'Saving…' : 'Approve'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!!saving || deleting}
                    onClick={() => handleVerdict('flagged')}
                    className="flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Flag size={13} />
                    <span>{saving === 'flagged' ? 'Saving…' : 'Flag'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!!saving || deleting}
                    onClick={() => handleVerdict('rejected')}
                    className="flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Lock size={13} />
                    <span>{saving === 'rejected' ? 'Saving…' : 'Quarantine'}</span>
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2">
                  {!confirmPurge ? (
                    <button
                      type="button"
                      disabled={!!saving || deleting}
                      onClick={() => setConfirmPurge(true)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-red-600 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 size={13} />
                      <span>Purge Binary File</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 w-full justify-between bg-red-50 border border-red-200 rounded-xl px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold text-red-800">Permanently delete file?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmPurge(false)}
                          className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-semibold text-slate-600 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={handlePurge}
                          className="px-2 py-1 rounded-lg bg-red-600 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {deleting ? 'Purging…' : 'Confirm Purge'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
