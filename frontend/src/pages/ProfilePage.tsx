import { CalendarDays, LoaderCircle, MailCheck, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'

import { useAuth } from '../hooks/useAuth'

function formatMemberSince(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

export function ProfilePage() {
  const { user, updateProfile, requestEmailOtp } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState(user?.username ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [isSendingVerification, setIsSendingVerification] = useState(false)

  if (!user) return <Navigate to="/login" replace />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSuccess('')
    setIsSaving(true)
    try {
      await updateProfile(username.trim(), email.trim() || null)
      setSuccess('Your profile has been updated.')
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : 'Unable to update your profile. Please try again.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  async function handleRequestVerification() {
    if (!user || !user.email) return
    setError('')
    setSuccess('')
    setIsSendingVerification(true)
    try {
      await requestEmailOtp(user.email, 'verify_email')
      navigate('/verify-email', {
        state: {
          email: user.email,
          purpose: 'verify_email',
          codeRequested: true,
        },
      })
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Unable to send a verification code. Please try again.',
      )
    } finally {
      setIsSendingVerification(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl overflow-y-auto px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-7">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-indigo-600">
          Account
        </p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-950 dark:text-white">
          Profile
        </h2>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Your IntelliSearch AI account information.
        </p>
      </header>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-4 border-b border-slate-100 bg-gradient-to-r from-indigo-50 to-white px-6 py-6 dark:border-slate-800 dark:from-indigo-950/30 dark:to-slate-900">
          <span className="flex size-14 items-center justify-center rounded-full bg-indigo-600 text-white shadow-sm">
            <UserRound aria-hidden="true" className="size-7" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-lg font-semibold text-slate-950 dark:text-white">
              {user.username}
            </h3>
            <p className="mt-1 truncate text-sm text-slate-500 dark:text-slate-400">
              {user.email || 'No email on file'}
            </p>
          </div>
        </div>

        <form className="space-y-5 p-6" onSubmit={handleSubmit}>
          <div>
            <label
              className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200"
              htmlFor="profile-username"
            >
              Username
            </label>
            <input
              autoComplete="username"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              id="profile-username"
              maxLength={64}
              minLength={3}
              onChange={(event) => setUsername(event.target.value)}
              pattern="[A-Za-z0-9][A-Za-z0-9_.-]{2,63}"
              required
              value={username}
            />
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              3–64 characters; letters, numbers, periods, underscores, and hyphens.
            </p>
          </div>

          <div>
            <label
              className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-200"
              htmlFor="profile-email"
            >
              Email address
            </label>
            <input
              autoComplete="email"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              id="profile-email"
              maxLength={254}
              onChange={(event) => setEmail(event.target.value)}
              type="email"
              value={email}
            />
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              {user.email && !user.email_verified
                ? 'Email not verified'
                : 'Changing your email will require verification.'}
            </p>
            {user.email && !user.email_verified && (
              <button
                type="button"
                onClick={() => void handleRequestVerification()}
                disabled={isSendingVerification}
                className="mt-3 inline-flex items-center gap-2 rounded-lg border border-indigo-200 px-3 py-2 text-sm font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
              >
                {isSendingVerification ? (
                  <LoaderCircle
                    aria-hidden="true"
                    className="size-4 animate-spin"
                  />
                ) : (
                  <MailCheck aria-hidden="true" className="size-4" />
                )}
                Send verification code
              </button>
            )}
          </div>

          {error && (
            <p
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300"
              role="alert"
            >
              {error}
            </p>
          )}
          {success && (
            <p
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
              role="status"
            >
              {success}
            </p>
          )}

          <div className="flex justify-end">
            <button
              className="inline-flex min-w-32 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={isSaving}
              type="submit"
            >
              {isSaving && (
                <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
              )}
              {isSaving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>

        <dl className="border-t border-slate-100 p-6 dark:border-slate-800">
          <div className="flex items-start gap-3">
            <CalendarDays
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-slate-400"
            />
            <div className="min-w-0">
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Member since
              </dt>
              <dd className="mt-1 text-sm font-medium text-slate-800 dark:text-slate-200">
                {formatMemberSince(user.created_at)}
              </dd>
            </div>
          </div>
        </dl>
      </section>
    </div>
  )
}
