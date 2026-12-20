'use client'
import { useState } from 'react'
import { Eye, EyeOff, Lock, CheckCircle2, AlertCircle } from 'lucide-react'

interface PasswordStrengthFieldsProps {
  password: string
  onPasswordChange: (val: string) => void
  confirmPassword: string
  onConfirmPasswordChange: (val: string) => void
  disabled?: boolean
}

function getPasswordStrength(pwd: string) {
  let score = 0
  if (pwd.length >= 8) score++
  if (pwd.length >= 12) score++
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score++
  if (/\d/.test(pwd)) score++
  if (/[^A-Za-z0-9]/.test(pwd)) score++

  if (!pwd) return { level: 0, label: '', color: 'bg-slate-200', textColor: 'text-slate-400' }
  if (score <= 2) return { level: 1, label: 'Weak', color: 'bg-red-500', textColor: 'text-red-600' }
  if (score === 3) return { level: 2, label: 'Fair', color: 'bg-amber-500', textColor: 'text-amber-600' }
  if (score === 4) return { level: 3, label: 'Good', color: 'bg-[#0052CC]', textColor: 'text-[#0052CC]' }
  return { level: 4, label: 'Strong', color: 'bg-emerald-500', textColor: 'text-emerald-600' }
}

export function PasswordStrengthFields({
  password,
  onPasswordChange,
  confirmPassword,
  onConfirmPasswordChange,
  disabled = false,
}: PasswordStrengthFieldsProps) {
  const [showPwd, setShowPwd] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  const strength = getPasswordStrength(password)
  const hasMinLen = password.length >= 8
  const matches = password.length > 0 && confirmPassword.length > 0 && password === confirmPassword
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="block text-xs font-semibold text-slate-700">
            New Security Password
          </label>
          {strength.label && (
            <span className={`text-[11px] font-bold ${strength.textColor}`}>
              {strength.label}
            </span>
          )}
        </div>
        <div className="relative">
          <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type={showPwd ? 'text' : 'password'}
            required
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            placeholder="Minimum 8 characters"
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            disabled={disabled}
            className="w-full pl-10 pr-11 py-3 rounded-xl text-sm outline-none font-sans border border-slate-200 bg-[#F8FAFC] focus:bg-white focus:border-[#0052CC] focus:ring-4 focus:ring-blue-500/10 transition-all text-[#0A192F] disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => setShowPwd((v) => !v)}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            aria-label={showPwd ? 'Hide password' : 'Show password'}
          >
            {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>

        {password.length > 0 && (
          <div className="grid grid-cols-4 gap-1.5 mt-2">
            {[1, 2, 3, 4].map((step) => (
              <div
                key={step}
                className={`h-1.5 rounded-full transition-colors ${
                  strength.level >= step ? strength.color : 'bg-slate-200'
                }`}
              />
            ))}
          </div>
        )}
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
          Confirm New Password
        </label>
        <div className="relative">
          <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type={showConfirm ? 'text' : 'password'}
            required
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            placeholder="Re-enter your new password"
            value={confirmPassword}
            onChange={(e) => onConfirmPasswordChange(e.target.value)}
            disabled={disabled}
            className={`w-full pl-10 pr-11 py-3 rounded-xl text-sm outline-none font-sans border bg-[#F8FAFC] focus:bg-white focus:ring-4 transition-all text-[#0A192F] disabled:opacity-60 ${
              mismatch
                ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                : 'border-slate-200 focus:border-[#0052CC] focus:ring-blue-500/10'
            }`}
          />
          <button
            type="button"
            onClick={() => setShowConfirm((v) => !v)}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
          >
            {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        <span className={`inline-flex items-center gap-1 font-medium ${hasMinLen ? 'text-emerald-600' : 'text-slate-500'}`}>
          <CheckCircle2 size={12} />
          At least 8 characters
        </span>
        {confirmPassword.length > 0 && (
          <span className={`inline-flex items-center gap-1 font-medium ${matches ? 'text-emerald-600' : 'text-red-600'}`}>
            {matches ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
            {matches ? 'Passwords match' : 'Passwords do not match'}
          </span>
        )}
      </div>
    </div>
  )
}
