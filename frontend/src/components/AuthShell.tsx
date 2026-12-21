import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Network, Search, ShieldCheck } from 'lucide-react'

import { ThemeToggle } from './ThemeToggle'

export function AuthShell({
  eyebrow,
  title,
  description,
  transitionKey,
  children,
  footer,
  note,
}: {
  eyebrow: string
  title: string
  description: string
  transitionKey: string
  children: ReactNode
  footer?: ReactNode
  note?: ReactNode
}) {
  return (
    <main className="auth-page relative isolate min-h-dvh overflow-hidden px-4 py-16 text-slate-950 sm:px-8 sm:py-20 lg:p-12 dark:text-slate-100">
      <div aria-hidden="true" className="auth-atmosphere auth-atmosphere--one" />
      <div aria-hidden="true" className="auth-atmosphere auth-atmosphere--two" />
      <div aria-hidden="true" className="auth-grid-texture" />

      <div className="absolute right-4 top-4 z-20 rounded-xl border border-slate-200/80 bg-white/75 shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-slate-900/70 sm:right-8 sm:top-8">
        <ThemeToggle />
      </div>

      <div className="relative z-10 flex min-h-[calc(100dvh-8rem)] items-center justify-center lg:min-h-[calc(100dvh-6rem)]">
        <div className="auth-shell-enter grid w-full max-w-6xl overflow-hidden rounded-[2rem] border border-white/80 bg-white/90 shadow-[0_32px_100px_-44px_rgba(27,39,79,0.42)] backdrop-blur-xl dark:border-white/10 dark:bg-slate-950/85 dark:shadow-black/40 lg:min-h-[670px] lg:grid-cols-[1.04fr_.96fr]">
          <aside className="auth-showcase relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex xl:p-14">
            <div aria-hidden="true" className="auth-showcase-glow" />
            <div className="relative z-10">
              <Link to="/login" className="inline-flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-2xl border border-white/15 bg-white/10 shadow-inner shadow-white/10">
                  <Search aria-hidden="true" className="size-[18px]" />
                </span>
                <span className="text-sm font-semibold tracking-tight">
                  IntelliSearch <span className="text-indigo-200">AI</span>
                </span>
              </Link>

              <div className="auth-copy-enter mt-24 max-w-md xl:mt-28">
                <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-indigo-200">
                  <span className="size-1.5 rounded-full bg-cyan-300 shadow-[0_0_14px_rgba(103,232,249,.9)]" />
                  Your knowledge, connected
                </p>
                <h2 className="mt-5 font-serif text-5xl leading-[1.05] tracking-[-0.04em] xl:text-[3.6rem]">
                  Research that
                  <br />
                  connects the dots.
                </h2>
                <p className="mt-6 max-w-sm text-sm leading-7 text-indigo-100/75">
                  Bring your documents, questions, and ideas into one thoughtful
                  workspace—then follow every answer back to its source.
                </p>
              </div>

              <div className="auth-network-stage relative mt-9 h-40 max-w-lg xl:mt-12">
                <svg
                  aria-hidden="true"
                  className="absolute inset-0 h-full w-full overflow-visible"
                  fill="none"
                  viewBox="0 0 520 180"
                >
                  <defs>
                    <linearGradient id="auth-network-gradient" x1="30" x2="490" y1="20" y2="160">
                      <stop stopColor="#93c5fd" stopOpacity=".15" />
                      <stop offset=".52" stopColor="#a5b4fc" stopOpacity=".85" />
                      <stop offset="1" stopColor="#67e8f9" stopOpacity=".22" />
                    </linearGradient>
                  </defs>
                  <path
                    className="auth-network-line"
                    d="M25 121 116 74l82 45 93-83 91 56 105-53M116 74l18-52m64 97 70 40 23-123m93 67 18 55m-18-55 87 30"
                    stroke="url(#auth-network-gradient)"
                    strokeWidth="1.25"
                  />
                  {[
                    [25, 121, 3],
                    [116, 74, 5],
                    [134, 22, 3],
                    [198, 119, 4],
                    [268, 159, 3],
                    [291, 36, 5],
                    [382, 92, 4],
                    [400, 147, 3],
                    [487, 39, 4],
                    [469, 122, 3],
                  ].map(([cx, cy, radius], index) => (
                    <circle
                      key={index}
                      className={index === 1 || index === 5 ? 'auth-network-node auth-network-node--pulse' : 'auth-network-node'}
                      cx={cx}
                      cy={cy}
                      r={radius}
                    />
                  ))}
                </svg>
                <div className="absolute bottom-0 left-1 flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-2 text-[11px] text-indigo-100/80 backdrop-blur-sm">
                  <Network aria-hidden="true" className="size-3.5 text-cyan-200" />
                  Documents · ideas · answers
                </div>
              </div>
            </div>

            <p className="relative z-10 flex items-center gap-2 text-xs text-indigo-200/65">
              <ShieldCheck aria-hidden="true" className="size-4" />
              A private space for your research
            </p>
          </aside>

          <section className="flex items-center justify-center px-5 py-9 sm:px-10 sm:py-12 lg:px-12 xl:px-16">
            <div className="w-full max-w-[27rem]">
              <Link
                to="/login"
                className="mb-9 inline-flex items-center gap-2.5 text-sm font-semibold tracking-tight text-slate-900 dark:text-white lg:hidden"
              >
                <span className="flex size-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/20">
                  <Search aria-hidden="true" className="size-4" />
                </span>
                IntelliSearch <span className="text-indigo-600 dark:text-indigo-300">AI</span>
              </Link>

              <div className="auth-copy-enter">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-indigo-600 dark:text-indigo-300">
                  {eyebrow}
                </p>
                <h1
                  key={title}
                  className="auth-title-enter mt-3 text-[2rem] font-semibold leading-tight tracking-[-0.035em] text-slate-950 dark:text-white sm:text-[2.25rem]"
                >
                  {title}
                </h1>
                <p className="mt-3 max-w-md text-sm leading-6 text-slate-500 dark:text-slate-400">
                  {description}
                </p>
              </div>

              <div key={transitionKey} className="auth-form-enter mt-8">
                {children}
              </div>

              {note && (
                <div className="auth-note-enter mt-6 text-center">
                  {note}
                </div>
              )}
              {footer && (
                <div className="mt-7 border-t border-slate-200/80 pt-5 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  {footer}
                </div>
              )}
              <p className="mt-6 text-center text-[11px] tracking-wide text-slate-400 dark:text-slate-500">
                IntelliSearch AI · Knowledge, with context.
              </p>
            </div>
          </section>
        </div>
      </div>
    </main>
  )
}
