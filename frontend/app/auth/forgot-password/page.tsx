'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { api } from '@/lib/api'
import { useAuth } from '@/store/auth'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { PasswordStrengthFields } from '@/components/auth/PasswordStrengthFields'
import {
  Mail,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  KeyRound,
  Lock,
  Building2,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react'

type Step = 'request' | 'verify' | 'done'

export default function ForgotPasswordPage() {
  const { toast } = useAuth()
  const [step, setStep] = useState<Step>('request')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [infoMessage, setInfoMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setInterval(() => {
      setCooldown((s) => (s > 1 ? s - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldown])

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const cleanEmail = email.trim()
    if (!cleanEmail) {
      setError('Please enter your registered email address.')
      return
    }

    setLoading(true)
    try {
      const res = await api.auth.forgotPassword(cleanEmail)
      setInfoMessage(
        res.message ||
          'If an account exists for that email address, we have sent a password reset link and 6-digit verification code.'
      )
      setCooldown(60)
      setStep('verify')
      toast('Reset instructions sent to your email', 'success')
    } catch (err: any) {
      setError(err.message || 'Unable to send password reset email.')
    } finally {
      setLoading(false)
    }
  }

  const handleResend = async () => {
    if (cooldown > 0 || resending) return
    setError('')
    setResending(true)
    try {
      const res = await api.auth.forgotPassword(email.trim())
      setInfoMessage(
        res.message ||
          'A fresh reset link and 6-digit verification code have been sent to your email.'
      )
      setCooldown(60)
      toast('Reset email resent', 'success')
    } catch (err: any) {
      setError(err.message || 'Could not resend reset email.')
    } finally {
      setResending(false)
    }
  }

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const cleanCode = code.replace(/\s+/g, '')

    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Please enter the 6-digit verification code from your email.')
      return
    }
    if (password.length < 8) {
      setError('New password must be at least 8 characters long.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setLoading(true)
    try {
      await api.auth.resetPassword({
        email: email.trim(),
        code: cleanCode,
        password,
      })
      toast('Password reset successfully', 'success')
      setStep('done')
    } catch (err: any) {
      setError(err.message || 'Could not reset password.')
    } finally {
      setLoading(false)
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
            Account Recovery Desk
          </span>

          <h2 className="font-display text-4xl font-bold text-white leading-tight">
            Verify Identity.<br />Restore Access.
          </h2>
          <p className="text-sm leading-relaxed max-w-md text-blue-100/90">
            Recover your Blue ridge Bank online portal credentials securely using a single-use email verification code or direct encrypted reset link.
          </p>

          <div className="rounded-3xl p-5 glass space-y-3 max-w-md">
            {[
              { icon: Mail, label: 'Instant delivery with both link & 6-digit security code' },
              { icon: KeyRound, label: 'Single-use cryptographic token valid for 15 minutes' },
              { icon: ShieldCheck, label: 'Automatic security notification when password changes' },
              { icon: Building2, label: 'Direct 24/7 compliance support at support@theblueridges.com' },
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
          <h1 className="font-display text-2xl font-bold text-white">Reset Password</h1>
          <p className="text-xs text-blue-200 mt-1">Recover access to your Blue ridge Bank account</p>
        </div>
      </div>

      {/* ── Right / Overlapping Recovery Card ──────────────────────────────── */}
      <div className="flex-1 flex items-start lg:items-center justify-center px-4 pb-10 -mt-12 lg:mt-0 lg:p-12 relative z-20">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200/80 shadow-float p-6 sm:p-9">
          {step === 'request' && (
            <>
              <div className="pb-5 mb-5 border-b border-slate-100">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[#EBF2FF] text-[#0052CC] mb-2">
                  Password Recovery
                </span>
                <h1 className="font-display text-2xl font-bold text-[#002B5B]">
                  Forgot Your Password?
                </h1>
                <p className="text-xs mt-2 text-slate-500 leading-relaxed">
                  Enter your registered email address and we will send you a password reset link along with a 6-digit verification code.
                </p>
              </div>

              {error && (
                <div className="mb-5 p-3.5 rounded-2xl text-xs sm:text-sm font-medium bg-red-50 border border-red-200 text-red-700">
                  {error}
                </div>
              )}

              <form onSubmit={handleRequestReset} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Registered Email Address
                  </label>
                  <div className="relative">
                    <Mail size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full pl-10 pr-4 py-3 rounded-xl text-sm outline-none transition-all font-sans border border-slate-200 bg-[#F8FAFC] focus:bg-white focus:border-[#0052CC] focus:ring-4 focus:ring-blue-500/10 text-[#0A192F]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 rounded-full text-sm font-semibold text-white flex items-center justify-center gap-2 shadow-brand transition-all hover:opacity-95 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                  style={{ background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }}
                >
                  {loading ? (
                    <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                  ) : (
                    <>
                      <span>Send Reset Link &amp; Code</span>
                      <ArrowRight size={15} />
                    </>
                  )}
                </button>
              </form>

              <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-between text-xs">
                <Link href="/auth/login" className="inline-flex items-center gap-1.5 font-semibold text-[#0052CC] hover:underline">
                  <ArrowLeft size={13} />
                  <span>Back to Sign In</span>
                </Link>
                <a href="mailto:support@theblueridges.com" className="text-slate-500 hover:text-[#002B5B] hover:underline">
                  Need help?
                </a>
              </div>
            </>
          )}

          {step === 'verify' && (
            <>
              <div className="pb-5 mb-5 border-b border-slate-100">
                <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold bg-[#EBF2FF] text-[#0052CC] mb-2">
                  Verify &amp; Reset
                </span>
                <h1 className="font-display text-2xl font-bold text-[#002B5B]">
                  Check Your Email
                </h1>
                <p className="text-xs mt-1.5 text-slate-500 leading-relaxed">
                  Click the <strong>Reset Password</strong> link in your email or enter the 6-digit code sent to{' '}
                  <strong className="text-[#002B5B]">{email}</strong>.
                </p>
              </div>

              {infoMessage && (
                <div className="mb-4 p-3 rounded-2xl text-xs bg-[#EBF2FF] border border-blue-200 text-[#002B5B] leading-relaxed">
                  {infoMessage}
                </div>
              )}

              {error && (
                <div className="mb-4 p-3.5 rounded-2xl text-xs sm:text-sm font-medium bg-red-50 border border-red-200 text-red-700">
                  {error}
                </div>
              )}

              <form onSubmit={handleResetSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    6-Digit Verification Code
                  </label>
                  <div className="relative">
                    <KeyRound size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      autoComplete="one-time-code"
                      placeholder="000000"
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full pl-10 pr-4 py-3 rounded-xl text-base font-mono font-bold tracking-[0.35em] outline-none transition-all border border-slate-200 bg-[#F8FAFC] focus:bg-white focus:border-[#0052CC] focus:ring-4 focus:ring-blue-500/10 text-[#002B5B]"
                    />
                  </div>
                </div>

                <PasswordStrengthFields
                  password={password}
                  onPasswordChange={setPassword}
                  confirmPassword={confirmPassword}
                  onConfirmPasswordChange={setConfirmPassword}
                  disabled={loading}
                />

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 rounded-full text-sm font-semibold text-white flex items-center justify-center gap-2 shadow-brand transition-all hover:opacity-95 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                  style={{ background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }}
                >
                  {loading ? (
                    <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                  ) : (
                    <>
                      <Lock size={14} />
                      <span>Reset Password</span>
                    </>
                  )}
                </button>
              </form>

              <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-2 text-xs flex-wrap">
                <button
                  type="button"
                  disabled={cooldown > 0 || resending}
                  onClick={handleResend}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#0052CC] hover:underline disabled:text-slate-400 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
                >
                  <RefreshCw size={12} className={resending ? 'animate-spin' : ''} />
                  <span>{cooldown > 0 ? `Resend in ${cooldown}s` : resending ? 'Sending…' : 'Resend Email'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError('')
                    setCode('')
                    setStep('request')
                  }}
                  className="font-medium text-slate-500 hover:text-[#002B5B] hover:underline cursor-pointer"
                >
                  Use a different email
                </button>
              </div>
            </>
          )}

          {step === 'done' && (
            <div className="text-center py-4 space-y-4">
              <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto border border-emerald-200">
                <CheckCircle2 size={32} />
              </div>
              <div>
                <h2 className="font-display text-2xl font-bold text-[#002B5B]">
                  Password Updated
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-2 leading-relaxed">
                  Your security password has been reset. You can now sign in to your Blue ridge Bank portal using your new credentials.
                </p>
              </div>
              <Link
                href="/auth/login?reset=success"
                className="w-full py-3.5 rounded-full text-sm font-semibold text-white flex items-center justify-center gap-2 shadow-brand transition-all hover:opacity-95"
                style={{ background: 'linear-gradient(135deg, #0052CC 0%, #003D99 100%)' }}
              >
                <span>Sign In to Your Account</span>
                <ArrowRight size={15} />
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
