'use client'
import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { api } from '@/lib/api'
import { useAuth } from '@/store/auth'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { PasswordStrengthFields } from '@/components/auth/PasswordStrengthFields'
import {
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Lock,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Building2,
} from 'lucide-react'

function ResetPasswordContent() {
  const searchParams = useSearchParams()
  const { toast } = useAuth()
  const token = (searchParams.get('token') || '').trim()

  const [checking, setChecking] = useState(true)
  const [tokenValid, setTokenValid] = useState(false)
  const [maskedEmail, setMaskedEmail] = useState('')
  const [verifyError, setVerifyError] = useState('')

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    let active = true
    if (!token) {
      setChecking(false)
      setTokenValid(false)
      setVerifyError('No password reset token was provided in this link.')
      return
    }

    setChecking(true)
    api.auth
      .verifyResetToken(token)
      .then((res) => {
        if (!active) return
        setTokenValid(true)
        setMaskedEmail(res.email || '')
        setVerifyError('')
      })
      .catch((err: any) => {
        if (!active) return
        setTokenValid(false)
        setVerifyError(err.message || 'This password reset link is invalid or has expired.')
      })
      .finally(() => {
        if (active) setChecking(false)
      })

    return () => {
      active = false
    }
  }, [token])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitError('')

    if (password.length < 8) {
      setSubmitError('New password must be at least 8 characters long.')
      return
    }
    if (password !== confirmPassword) {
      setSubmitError('Passwords do not match.')
      return
    }

    setSubmitting(true)
    try {
      await api.auth.resetPassword({ token, password })
      toast('Password reset successfully', 'success')
      setDone(true)
    } catch (err: any) {
      setSubmitError(err.message || 'Failed to reset password.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row" style={{ background: '#F4F7FC' }}>
      {/* ── Desktop Left Brand Showcase ─────────────────────────────────────── */}
      <div className="hidden lg:flex flex-col justify-between w-5/12 p-12 brand-card-gradient text-white relative overflow-hidden">
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#3B82F6]/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-white/10 blur-3xl pointer-events-none" />

        <div className="relative z-10">
          <Link href="/home" className="inline-block">
            <BrandLogo variant="light" size="lg" showTagline />
          </Link>
        </div>

        <div className="relative z-10 my-10 space-y-6">
          <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white/15 border border-white/20 text-blue-100">
            <span className="w-2 h-2 rounded-full bg-[#60A5FA]" />
            Credential Reset Security
          </span>

          <h2 className="font-display text-4xl font-bold text-white leading-tight">
            Create Your New<br />Security Password.
          </h2>
          <p className="text-sm leading-relaxed max-w-md text-blue-100/90">
            Set a strong, unique password for your Blue ridge Bank account. Your existing reset link is invalidated immediately once saved.
          </p>

          <div className="rounded-3xl p-5 glass space-y-3 max-w-md">
            {[
              { icon: KeyRound, label: 'Single-use encrypted reset token verification' },
              { icon: Lock, label: '12-round bcrypt credential hashing' },
              { icon: ShieldCheck, label: 'Instant confirmation notice on completion' },
              { icon: Building2, label: 'Protected institutional banking portal' },
            ].map(({ icon: Icon, label }) => (
              <div key={label} className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center flex-shrink-0 text-blue-200">
                  <Icon size={15} />
                </div>
                <span className="text-xs font-medium text-white/95">{label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="relative z-10 pt-6 border-t border-white/15 flex items-center justify-between text-xs text-blue-200">
          <span>FDIC Insured · 256-Bit TLS</span>
          <span>SOC 2 Type II Certified</span>
        </div>
      </div>

      {/* ── Mobile Curved Brand Splash Header ──────────────────────────────── */}
      <div className="lg:hidden brand-card-gradient text-white px-5 pt-6 pb-20 rounded-b-[2.25rem] relative overflow-hidden">
        <div className="flex items-center justify-between mb-6 relative z-10">
          <Link href="/home">
            <BrandLogo variant="light" size="sm" />
          </Link>
          <Link
            href="/auth/login"
            className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-white/15 border border-white/25"
          >
            Sign In
          </Link>
        </div>
        <div className="text-center relative z-10">
          <h1 className="font-display text-2xl font-bold text-white">Choose New Password</h1>
          <p className="text-xs text-blue-200 mt-1">Secure Blue ridge Bank credential reset</p>
        </div>
      </div>

      {/* ── Right / Overlapping Reset Card ─────────────────────────────────── */}
      <div className="flex-1 flex items-start lg:items-center justify-center px-4 pb-10 -mt-12 lg:mt-0 lg:p-12 relative z-20">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200/80 shadow-float p-6 sm:p-9">
          {checking ? (
            <div className="py-10 text-center space-y-3">
              <div className="w-10 h-10 border-[3px] border-[#EBF2FF] border-t-[#0052CC] rounded-full animate-spin mx-auto" />
              <p className="text-sm font-semibold text-[#002B5B]">Verifying your reset link…</p>
              <p className="text-xs text-slate-500">Checking token authenticity and expiration.</p>
            </div>
          ) : done ? (
            <div className="text-center py-4 space-y-4">
              <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto border border-emerald-200">
                <CheckCircle2 size={32} />
              </div>
              <div>
                <h2 className="font-display text-2xl font-bold text-[#002B5B]">
                  Password Reset Complete
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-2 leading-relaxed">
                  Your Blue ridge Bank password has been updated. Sign in now with your new password.
                </p>
              </div>
              <Link
                href="/auth/login?reset=success"
                className="w-full py-3.5 rounded-full text-sm font-semibold text-white flex items-center justify-center gap-2 shadow-brand transition-all hover:opacity-95"
                style={{ background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }}
              >
                <span>Sign In Now</span>
                <ArrowRight size={15} />
              </Link>
            </div>
          ) : !tokenValid ? (
            <div className="text-center py-3 space-y-4">
              <div className="w-14 h-14 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto border border-red-200">
                <AlertCircle size={28} />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold text-[#002B5B]">
                  Reset Link Invalid or Expired
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-2 leading-relaxed">
                  {verifyError || 'This password reset link is invalid or has expired.'}
                </p>
              </div>
              <div className="space-y-2.5 pt-2">
                <Link
                  href="/auth/forgot-password"
                  className="w-full py-3.5 rounded-full text-sm font-semibold text-white flex items-center justify-center gap-2 shadow-brand transition-all hover:opacity-95"
                  style={{ background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }}
                >
                  <span>Request New Reset Link</span>
                  <ArrowRight size={15} />
                </Link>
                <Link
                  href="/auth/login"
                  className="w-full py-3 rounded-full text-xs font-semibold text-[#002B5B] bg-[#F4F7FC] hover:bg-[#EBF2FF] border border-slate-200 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ArrowLeft size={13} />
                  <span>Back to Sign In</span>
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="pb-5 mb-5 border-b border-slate-100">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[#EBF2FF] text-[#0052CC] mb-2">
                  Verified Reset Link
                </span>
                <h1 className="font-display text-2xl font-bold text-[#002B5B]">
                  Set a New Password
                </h1>
                {maskedEmail && (
                  <p className="text-xs mt-1.5 text-slate-500">
                    Resetting password for <strong className="text-[#002B5B]">{maskedEmail}</strong>
                  </p>
                )}
              </div>

              {submitError && (
                <div className="mb-4 p-3.5 rounded-2xl text-xs sm:text-sm font-medium bg-red-50 border border-red-200 text-red-700">
                  {submitError}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <PasswordStrengthFields
                  password={password}
                  onPasswordChange={setPassword}
                  confirmPassword={confirmPassword}
                  onConfirmPasswordChange={setConfirmPassword}
                  disabled={submitting}
                />

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3.5 rounded-full text-sm font-semibold text-white flex items-center justify-center gap-2 shadow-brand transition-all hover:opacity-95 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                  style={{ background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }}
                >
                  {submitting ? (
                    <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                  ) : (
                    <>
                      <Lock size={14} />
                      <span>Save New Password</span>
                    </>
                  )}
                </button>
              </form>

              <div className="mt-6 pt-4 border-t border-slate-100 text-center">
                <Link href="/auth/login" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0052CC] hover:underline">
                  <ArrowLeft size={13} />
                  <span>Back to Sign In</span>
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center p-6" style={{ background: '#F4F7FC' }}>
          <div className="bg-white rounded-3xl p-8 shadow-float border border-slate-200/80 text-center max-w-xs w-full">
            <div className="flex justify-center mb-5">
              <BrandLogo variant="dark" size="md" />
            </div>
            <div className="w-9 h-9 border-[3px] border-[#EBF2FF] border-t-[#0052CC] rounded-full animate-spin mx-auto mb-3" />
            <p className="text-xs font-medium text-slate-500">Loading password reset…</p>
          </div>
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  )
}
