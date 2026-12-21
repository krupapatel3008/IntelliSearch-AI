import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  LoaderCircle,
} from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { AuthShell } from '../components/AuthShell'
import { useAuth } from '../hooks/useAuth'
import {
  requestEmailOtp,
  verifyPasswordResetOtp,
} from '../services/api'
import {
  getPasswordRequirements,
  isRegistrationPasswordValid,
} from '../utils/passwordValidation'
import { OtpInput } from './EmailOtpPage'

type ResetStage = 'email' | 'code' | 'password'

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

export function PasswordResetPage() {
  const { completePasswordReset } = useAuth()
  const navigate = useNavigate()
  const [stage, setStage] = useState<ResetStage>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [confirmVisible, setConfirmVisible] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [expiresIn, setExpiresIn] = useState(0)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const emailInput = useRef<HTMLInputElement>(null)
  const codeIsComplete = /^[0-9]{6}$/.test(code)
  const passwordRequirements = getPasswordRequirements(password)

  useEffect(() => {
    if (secondsLeft <= 0) return
    const interval = window.setInterval(
      () => setSecondsLeft((remaining) => Math.max(remaining - 1, 0)),
      1000,
    )
    return () => window.clearInterval(interval)
  }, [secondsLeft])

  useEffect(() => {
    if (expiresIn <= 0) return
    const interval = window.setInterval(
      () => setExpiresIn((remaining) => Math.max(remaining - 1, 0)),
      1000,
    )
    return () => window.clearInterval(interval)
  }, [expiresIn])

  async function handleRequestCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    setError('')
    setMessage('')
    setIsSubmitting(true)
    try {
      const result = await requestEmailOtp(
        email.trim().toLowerCase(),
        'password_reset',
      )
      setStage('code')
      setCode('')
      setResetToken('')
      setSecondsLeft(result.cooldown_seconds)
      setExpiresIn(result.expires_in_seconds)
      setMessage(
        'If the account is eligible, an email with further instructions will be sent.',
      )
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Unable to request a code. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleVerifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!codeIsComplete) {
      setError('Enter all six digits of the verification code.')
      return
    }
    setIsSubmitting(true)
    try {
      const result = await verifyPasswordResetOtp(
        email.trim().toLowerCase(),
        code,
      )
      setResetToken(result.reset_token)
      setStage('password')
      setMessage('Code verified. Choose a new password.')
    } catch (verifyError) {
      setError(
        verifyError instanceof Error
          ? verifyError.message
          : 'Unable to verify this code. Request a new one and try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!isRegistrationPasswordValid(password)) {
      setError(
        'Use at least 12 characters with an uppercase letter, a number, and a special character.',
      )
      return
    }
    if (password !== confirmPassword) {
      setError('Your passwords do not match.')
      return
    }

    setIsSubmitting(true)
    try {
      const result = await completePasswordReset(
        email.trim().toLowerCase(),
        resetToken,
        password,
      )
      navigate('/login', {
        replace: true,
        state: { authMessage: result.message },
      })
    } catch (resetError) {
      setError(
        resetError instanceof Error
          ? resetError.message
          : 'Unable to reset your password. Verify your code and try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  function changeEmail() {
    setStage('email')
    setCode('')
    setResetToken('')
    setMessage('')
    setError('')
    setSecondsLeft(0)
    setExpiresIn(0)
    window.setTimeout(() => emailInput.current?.focus(), 0)
  }

  const PasswordToggle = ({
    visible,
    onToggle,
    label,
  }: {
    visible: boolean
    onToggle: () => void
    label: string
  }) => {
    const Icon = visible ? EyeOff : Eye
    return (
      <button
        type="button"
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        aria-pressed={visible}
        onClick={onToggle}
        className="auth-password-toggle"
      >
        <Icon aria-hidden="true" className="size-4" />
      </button>
    )
  }

  const title =
    stage === 'email'
      ? 'Reset your password'
      : stage === 'code'
        ? 'Verify your email'
        : 'Choose a new password'
  const description =
    stage === 'email'
      ? 'We will send a one-time code to the email address on your account.'
      : stage === 'code'
        ? `Enter the six-digit code sent to ${email}.`
        : 'Choose a strong password to secure your account.'

  return (
    <AuthShell
      eyebrow="Account recovery"
      title={title}
      description={description}
      transitionKey={stage}
      note={
        <p className="text-xs text-slate-400 dark:text-slate-500">
          Verification codes expire after five minutes.
        </p>
      }
      footer={
        <Link to="/login" className="auth-link">
          Back to sign in
        </Link>
      }
    >
      {stage === 'email' && (
        <form className="space-y-5" onSubmit={handleRequestCode}>
          <div>
            <label htmlFor="reset-email" className="auth-label">
              Email address
            </label>
            <input
              ref={emailInput}
              id="reset-email"
              autoComplete="email"
              className="auth-input mt-2"
              maxLength={254}
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </div>
          {error && <p role="alert" className="auth-alert-error">{error}</p>}
          <button
            type="submit"
            disabled={isSubmitting}
            className="auth-button auth-button-primary"
          >
            {isSubmitting ? (
              <>
                <LoaderCircle aria-hidden="true" className="auth-spinner size-4" />
                Sending code…
              </>
            ) : (
              <>
                Send reset code
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </>
            )}
          </button>
        </form>
      )}

      {stage === 'code' && (
        <form className="space-y-5" onSubmit={handleVerifyCode}>
          <OtpInput value={code} onChange={setCode} disabled={isSubmitting} />
          {message && <p role="status" className="auth-alert-info">{message}</p>}
          <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
            {expiresIn > 0
              ? `Code expires in ${formatCountdown(expiresIn)}.`
              : 'This code may have expired. Request a new one to continue.'}
          </p>
          {error && <p role="alert" className="auth-alert-error">{error}</p>}
          <button
            type="submit"
            disabled={isSubmitting || !codeIsComplete || expiresIn === 0}
            className="auth-button auth-button-primary"
          >
            {isSubmitting ? (
              <>
                <LoaderCircle aria-hidden="true" className="auth-spinner size-4" />
                Verifying…
              </>
            ) : (
              <>
                Verify code
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </>
            )}
          </button>
          <div className="flex items-center justify-between gap-3 pt-1 text-sm">
            <button
              type="button"
              onClick={changeEmail}
              className="inline-flex items-center gap-1.5 text-slate-500 transition hover:text-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-400 dark:hover:text-indigo-300"
            >
              <ArrowLeft aria-hidden="true" className="size-3.5" />
              Change email
            </button>
            <button
              type="button"
              disabled={isSubmitting || secondsLeft > 0}
              onClick={() => void handleRequestCode()}
              className="auth-link disabled:cursor-not-allowed disabled:opacity-40"
            >
              {secondsLeft > 0 ? `Resend code in ${secondsLeft}s` : 'Resend code'}
            </button>
          </div>
        </form>
      )}

      {stage === 'password' && (
        <form className="space-y-5" onSubmit={handleResetPassword}>
          <div>
            <label htmlFor="reset-password" className="auth-label">
              New password
            </label>
            <div className="relative mt-2">
              <input
                id="reset-password"
                autoComplete="new-password"
                className="auth-input auth-input--password"
                maxLength={128}
                minLength={12}
                onChange={(event) => setPassword(event.target.value)}
                required
                type={passwordVisible ? 'text' : 'password'}
                value={password}
              />
              <PasswordToggle
                visible={passwordVisible}
                onToggle={() => setPasswordVisible((visible) => !visible)}
                label="new password"
              />
            </div>
          </div>
          <div>
            <label htmlFor="reset-confirm" className="auth-label">
              Confirm password
            </label>
            <div className="relative mt-2">
              <input
                id="reset-confirm"
                autoComplete="new-password"
                className="auth-input auth-input--password"
                maxLength={128}
                minLength={12}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                type={confirmVisible ? 'text' : 'password'}
                value={confirmPassword}
              />
              <PasswordToggle
                visible={confirmVisible}
                onToggle={() => setConfirmVisible((visible) => !visible)}
                label="confirm password"
              />
            </div>
          </div>
          <ul
            aria-label="Password requirements"
            className="grid gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 text-xs sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-900/70"
          >
            {passwordRequirements.map(({ id, label, satisfied }) => (
              <li
                key={id}
                className={`flex items-center gap-2 ${
                  satisfied
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Check
                  aria-hidden="true"
                  className={`size-3.5 shrink-0 ${satisfied ? '' : 'opacity-30'}`}
                />
                {label}
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="auth-alert-error">{error}</p>}
          <button
            type="submit"
            disabled={isSubmitting}
            className="auth-button auth-button-primary"
          >
            {isSubmitting ? (
              <>
                <LoaderCircle aria-hidden="true" className="auth-spinner size-4" />
                Updating password…
              </>
            ) : (
              <>
                Update password
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </>
            )}
          </button>
        </form>
      )}
    </AuthShell>
  )
}
