import { useBackendHealth, type BackendStatus as Status } from '../hooks/useBackendHealth'

const dotStyles: Record<Status, string> = {
  checking: 'bg-amber-400 animate-pulse',
  online: 'bg-emerald-500',
  offline: 'bg-red-500',
}

const labels: Record<Status, string> = {
  checking: 'Checking backend…',
  online: 'Backend online',
  offline: 'Backend offline',
}

export function BackendStatus({ detailed = false }: { detailed?: boolean }) {
  const { status, health } = useBackendHealth()

  if (detailed) {
    return (
      <div className="flex items-start gap-3">
        <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${dotStyles[status]}`} />
        <div className="text-sm">
          <p className="font-medium">{labels[status]}</p>
          {health ? (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {health.service} · v{health.version} · {health.environment}
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Start the API at http://127.0.0.1:8000
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <span
      role="status"
      className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400"
    >
      <span className={`size-2 rounded-full ${dotStyles[status]}`} />
      {labels[status]}
    </span>
  )
}
