import { useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  LoaderCircle,
  Mail,
  ShieldCheck,
} from 'lucide-react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'

import { AuthShell } from '../components/AuthShell'
import { useAuth } from '../hooks/useAuth'
import {
  getPasswordRequirements,
  isRegistrationPasswordValid,
} from '../utils/passwordValidation'

type AuthPageMode = 'login' | 'signup' | 'claim'

const pageText: Record<
  AuthPageMode,
  { eyebrow: string; title: string; submit: string; description: string }
> = {
  login: {
    eyebrow: 'Welcome back',
    title: 'Sign in to your workspace',
    submit: 'Sign in',
    description:
      'Pick up where you left off in your AI-powered knowledge workspace.',
  },
  signup: {
    eyebrow: 'Get started',
    title: 'Create your account',
    submit: 'Create account',
    description:
      'Bring documents, intelligent search, conversations, and connected knowledge together.',
  },
  claim: {
    eyebrow: 'Existing workspace',
    title: 'Claim your local data',
    submit: 'Claim data and sign in',
    description:
      'Connect your new account to the existing local workspace using its one-time claim secret.',
  },
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  visible,
  onToggle,
  autoComplete,
  minLength,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  visible: boolean
  onToggle: () => void
  autoComplete: string
  minLength?: number
}) {
  const ToggleIcon = visible ? EyeOff : Eye

  return (
    <div>
      <label htmlFor={id} className="auth-label">
        {label}
      </label>
      <div className="relative mt-2">
        <input
          id={id}
          autoComplete={autoComplete}
          type={visible ? 'text' : 'password'}
          required
          minLength={minLength}
          maxLength={128}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="auth-input auth-input--password"
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          aria-pressed={visible}
          className="auth-password-toggle"
        >
          <ToggleIcon aria-hidden="true" className="size-4" />
        </button>
      </div>
    </div>
  )
}

export function AuthPage({ mode }: { mode: AuthPageMode }) {
  const { user, isLoading, login, register, claimLegacyData } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false)
  const [claimSecret, setClaimSecret] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const authMessage =
    typeof location.state?.authMessage === 'string'
      ? location.state.authMessage
      : null
  const requiresStrongPassword = mode !== 'login'
  const requirements = getPasswordRequirements(password)
  const text = pageText[mode]

  if (!isLoading && user) return <Navigate to="/dashboard" replace />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)

    if (requiresStrongPassword && !isRegistrationPasswordValid(password)) {
      setError(
        'Update your password to meet all of the requirements before continuing.',
      )
      return
    }
    if (requiresStrongPassword && password !== confirmPassword) {
      setError('Your passwords do not match.')
      return
    }

    setSubmitting(true)
    try {
      if (mode === 'login') {
        await login(username, password)
      } else if (mode === 'signup') {
        await register(username, password, email)
        navigate('/verify-email', {
          replace: true,
          state: {
            email,
            purpose: 'signup_verification',
            codeRequested: true,
          },
        })
        return
      } else {
        await claimLegacyData(username, password, email, claimSecret)
        setClaimSecret('')
      }
      navigate('/dashboard', { replace: true })
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Authentication failed. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell
      eyebrow={text.eyebrow}
      title={text.title}
      description={text.description}
      transitionKey={mode}
      footer={
        mode === 'login' ? (
          <>
            Don’t have an account?{' '}
            <Link to="/signup" className="auth-link">
              Create account
            </Link>
          </>
        ) : (
          <>
            <Link to="/login" className="auth-link">
              Back to sign in
            </Link>
            {mode === 'signup' && (
              <>
                <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
                <Link
                  to="/claim-legacy"
                  className="text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Claim existing data
                </Link>
              </>
            )}
          </>
        )
      }
      note={
        <span className="inline-flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500">
          <ShieldCheck aria-hidden="true" className="size-3.5" />
          Your account credentials are securely protected.
        </span>
      }
    >
      <form className="space-y-5" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="auth-username" className="auth-label">
            Username
          </label>
          <input
            id="auth-username"
            autoComplete="username"
            required
            minLength={3}
            maxLength={64}
            value={username}
            onChange={(event) => {
              setUsername(event.target.value)
              setError(null)
            }}
            className="auth-input mt-2"
          />
        </div>

        {requiresStrongPassword && (
          <div>
            <label htmlFor="auth-email" className="auth-label">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value)
                setError(null)
              }}
              className="auth-input mt-2"
            />
          </div>
        )}

        <PasswordField
          id="auth-password"
          label="Password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          value={password}
          onChange={(value) => {
            setPassword(value)
            setError(null)
          }}
          visible={passwordVisible}
          onToggle={() => setPasswordVisible((visible) => !visible)}
          minLength={requiresStrongPassword ? 12 : undefined}
        />

        {mode === 'login' && (
          <div className="-mt-3 flex justify-end">
            <Link to="/forgot-password" className="auth-link text-sm">
              Forgot password?
            </Link>
          </div>
        )}

        {requiresStrongPassword && (
          <>
            <ul
              aria-label="Password requirements"
              className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-900/70"
            >
              {requirements.map(({ id, label, satisfied }) => (
                <li
                  key={id}
                  className={`flex items-center gap-2 text-xs ${
                    satisfied
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Check
                    aria-hidden="true"
                    className={`size-3.5 shrink-0 ${
                      satisfied ? 'opacity-100' : 'opacity-30'
                    }`}
                  />
                  {label}
                </li>
              ))}
            </ul>

            <div>
              <PasswordField
                id="auth-confirm-password"
                label="Confirm password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(value) => {
                  setConfirmPassword(value)
                  setError(null)
                }}
                visible={confirmPasswordVisible}
                onToggle={() =>
                  setConfirmPasswordVisible((visible) => !visible)
                }
                minLength={12}
              />
              {confirmPassword.length > 0 && (
                <p
                  role="status"
                  className={`mt-2 text-xs ${
                    password === confirmPassword
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-600 dark:text-rose-300'
                  }`}
                >
                  {password === confirmPassword
                    ? 'Passwords match.'
                    : 'Passwords do not match.'}
                </p>
              )}
            </div>
          </>
        )}

        {mode === 'claim' && (
          <div>
            <label htmlFor="auth-claim-secret" className="auth-label">
              One-time claim secret
            </label>
            <input
              id="auth-claim-secret"
              autoComplete="off"
              required
              minLength={32}
              maxLength={256}
              type="password"
              value={claimSecret}
              onChange={(event) => {
                setClaimSecret(event.target.value)
                setError(null)
              }}
              className="auth-input mt-2"
            />
          </div>
        )}

        {error && (
          <p role="alert" className="auth-alert-error">
            {error}
          </p>
        )}
        {authMessage && (
          <p role="status" className="auth-alert-info">
            {authMessage}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || isLoading}
          className="auth-button auth-button-primary"
        >
          {submitting ? (
            <>
              <LoaderCircle aria-hidden="true" className="auth-spinner size-4" />
              Please wait…
            </>
          ) : (
            <>
              {text.submit}
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </>
          )}
        </button>

        {mode === 'login' && (
          <>
            <div role="separator" aria-label="Or" className="auth-divider py-1">
              <span>Or</span>
            </div>
            <Link to="/email-login" className="auth-button auth-button-secondary">
              <Mail aria-hidden="true" className="size-4" />
              Continue with email code
            </Link>
          </>
        )}
      </form>
    </AuthShell>
  )
}
