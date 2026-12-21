import { ArrowLeft, ArrowUpRight, LoaderCircle } from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import { AuthShell } from '../components/AuthShell'
import { useAuth } from '../hooks/useAuth'
import type { EmailOtpPurpose as ApiEmailOtpPurpose } from '../types/auth'

type EmailOtpFlowPurpose = Extract<
  ApiEmailOtpPurpose,
  'signup_verification' | 'verify_email' | 'passwordless_login'
>

function formatCountdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${minutes}:${String(remainder).padStart(2, '0')}`
}

export function OtpInput({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (value: string) => void
  disabled: boolean
}) {
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  const digits = Array.from({ length: 6 }, (_, index) =>
    /^[0-9]$/.test(value[index] ?? '') ? value[index] : '',
  )

  function updateDigit(index: number, digit: string) {
    const next = [...digits]
    next[index] = digit
    onChange(next.map((value) => value || ' ').join(''))
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault()
    const pasted = event.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, 6)
    if (!pasted) return
    onChange(pasted)
    inputs.current[Math.min(pasted.length, 5)]?.focus()
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLInputElement>,
    index: number,
  ) {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      inputs.current[index - 1]?.focus()
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault()
      inputs.current[index - 1]?.focus()
    } else if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault()
      inputs.current[index + 1]?.focus()
    }
  }

  return (
    <div
      role="group"
      aria-label="Six-digit verification code"
      className="auth-otp-group"
      onPaste={handlePaste}
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(element) => {
            inputs.current[index] = element
          }}
          aria-label={`Digit ${index + 1} of 6`}
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          autoFocus={index === 0}
          className="auth-otp-input"
          disabled={disabled}
          inputMode="numeric"
          maxLength={1}
          onChange={(event) => {
            const digit = event.target.value.replace(/\D/g, '').slice(-1)
            updateDigit(index, digit)
            if (digit && index < 5) inputs.current[index + 1]?.focus()
          }}
          onKeyDown={(event) => handleKeyDown(event, index)}
          pattern="[0-9]*"
          value={digit}
        />
      ))}
    </div>
  )
}

export function EmailOtpPage({
  purpose,
}: {
  purpose: 'verify_email' | 'passwordless_login'
}) {
  const { requestEmailOtp, verifyEmailOtp } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const activePurpose: EmailOtpFlowPurpose =
    purpose === 'verify_email' &&
    location.state?.purpose === 'signup_verification'
      ? 'signup_verification'
      : purpose
  const initialEmail =
    typeof location.state?.email === 'string' ? location.state.email : ''
  const alreadyRequested = location.state?.codeRequested === true
  const [email, setEmail] = useState(initialEmail)
  const [stage, setStage] = useState<'email' | 'code'>(
    alreadyRequested ? 'code' : 'email',
  )
  const [code, setCode] = useState('')
  const [secondsLeft, setSecondsLeft] = useState(
    alreadyRequested ? 60 : 0,
  )
  const [expiresIn, setExpiresIn] = useState(alreadyRequested ? 300 : 0)
  const [message, setMessage] = useState(
    alreadyRequested
      ? 'Enter the six-digit code sent to your email address.'
      : '',
  )
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const emailInput = useRef<HTMLInputElement>(null)

  const isVerification =
    activePurpose === 'verify_email' ||
    activePurpose === 'signup_verification'
  const codeIsComplete = /^[0-9]{6}$/.test(code)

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
        activePurpose,
      )
      setStage('code')
      setCode('')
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

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!codeIsComplete) {
      setError('Enter all six digits of the verification code.')
      return
    }
    setIsSubmitting(true)
    try {
      await verifyEmailOtp(
        email.trim().toLowerCase(),
        activePurpose,
        code,
      )
      navigate('/dashboard', { replace: true })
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

  function changeEmail() {
    setStage('email')
    setCode('')
    setMessage('')
    setError('')
    setSecondsLeft(0)
    setExpiresIn(0)
    window.setTimeout(() => emailInput.current?.focus(), 0)
  }

  const title =
    stage === 'code'
      ? 'Enter your email code'
      : isVerification
        ? 'Verify your email'
        : 'Sign in with an email code'
  const description =
    stage === 'code'
      ? `Enter the six-digit code sent to ${email}.`
      : isVerification
        ? 'Confirm your email address to finish setting up your account.'
        : 'We will send a one-time sign-in code to your registered email.'

  return (
    <AuthShell
      eyebrow={isVerification ? 'Email verification' : 'Passwordless sign in'}
      title={title}
      description={description}
      transitionKey={stage}
      note={
        <p className="text-xs text-slate-400 dark:text-slate-500">
          Codes expire after five minutes and can only be used once.
        </p>
      }
      footer={
        <Link to="/login" className="auth-link">
          Back to username and password sign in
        </Link>
      }
    >
      {stage === 'email' ? (
        <form className="space-y-5" onSubmit={handleRequestCode}>
          <div>
            <label htmlFor="otp-email" className="auth-label">
              Email address
            </label>
            <input
              ref={emailInput}
              id="otp-email"
              autoComplete="email"
              className="auth-input mt-2"
              maxLength={254}
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </div>
          {error && (
            <p role="alert" className="auth-alert-error">
              {error}
            </p>
          )}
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
                Send code
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </>
            )}
          </button>
        </form>
      ) : (
        <form className="space-y-5" onSubmit={handleVerify}>
          <OtpInput value={code} onChange={setCode} disabled={isSubmitting} />
          {message && (
            <p role="status" className="auth-alert-info">
              {message}
            </p>
          )}
          <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
            {expiresIn > 0
              ? `Code expires in ${formatCountdown(expiresIn)}.`
              : 'This code may have expired. Request a new one to continue.'}
          </p>
          {error && (
            <p role="alert" className="auth-alert-error">
              {error}
            </p>
          )}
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
                Verify and continue
                <ArrowUpRight aria-hidden="true" className="size-4" />
              </>
            )}
          </button>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-sm">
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
              {secondsLeft > 0
                ? `Resend code in ${secondsLeft}s`
                : 'Resend code'}
            </button>
          </div>
        </form>
      )}
    </AuthShell>
  )
}
