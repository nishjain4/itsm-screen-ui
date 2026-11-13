type LogDetails = {
  count?: number
  status?: number
  requestId?: string | null
  reason?: string
}

let actionSequence = 0

function redact(text: string) {
  return text
    .replace(/\b(Bearer\s+)[^\s,;"']+/gi, '$1[REDACTED]')
    .replace(/(\b(?:password|passwd|client_secret|secret|access_token|refresh_token|token|api_key|authorization|sig|signature|code)\b["']?\s*[:=]\s*["']?)([^\s&,"'}]+)/gi, '$1[REDACTED]')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
}

function describe(action: string) {
  const labels: Record<string, string> = {
    'teams.refresh': 'Load Teams directory',
    'teams.refresh.started': 'Loading Teams directory from the backend',
    'teams.response': 'Teams directory HTTP response',
    'teams.loaded': 'Teams directory loaded',
    'teams.refresh.failed': 'Load Teams directory failed',
    'workspace.enter': 'Enter workspace',
    'workspace.leave': 'Leave workspace',
    'policies.save': 'Save channel policies',
    'channels.save_monitoring': 'Save channel monitoring settings',
    'incident.open_or_close': 'Open or close incident details',
    'app.start': 'Start OpsPilot',
  }
  return labels[action] ?? action.replace(/[._]/g, ' ')
}

export function formatLog(action: string, details: Record<string, unknown>) {
  const state = details.outcome === 'started' ? 'START' : details.outcome === 'failed' ? 'FAILED'
    : details.outcome === 'completed' ? 'DONE' : 'STEP'
  const metadata = Object.entries(details)
    .filter(([key, value]) => !['outcome', 'stack', 'errorType', 'errorMessage'].includes(key) && value != null)
    .map(([key, value]) => `${key === 'requestId' ? 'backend request' : key}: ${value}`)
    .join(' | ')
  const error = details.errorType ? `\n  ${details.errorType}: ${details.errorMessage ?? ''}` : ''
  const stack = details.stack ? `\n${details.stack}` : ''
  return redact(`${state} - ${describe(action)}${metadata ? ` (${metadata})` : ''}${error}${stack}`)
}

function write(level: 'info' | 'warn' | 'error', action: string, details: object) {
  const message = formatLog(action, { ...details })
  console[level](`[OpsPilot] ${message}`)
}

function errorDetails(error: unknown) {
  return {
    errorType: error instanceof Error ? error.name : typeof error,
    errorMessage: redact(error instanceof Error ? error.message : String(error)),
    stack: error instanceof Error
      ? redact(error.stack ?? '')
      : undefined,
  }
}

export const logger = {
  info(action: string, details: LogDetails = {}) { write('info', action, details) },
  warn(action: string, details: LogDetails = {}) { write('warn', action, details) },
  error(action: string, error: unknown, details: LogDetails = {}) {
    write('error', action, { ...details, ...errorDetails(error) })
  },
}

export function loggedAction<Args extends unknown[], Result>(action: string, fn: (...args: Args) => Promise<Result>): (...args: Args) => Promise<Result>
export function loggedAction<Args extends unknown[], Result>(action: string, fn: (...args: Args) => Result): (...args: Args) => Result
export function loggedAction<Args extends unknown[], Result>(action: string, fn: (...args: Args) => Result | Promise<Result>) {
  return (...args: Args): Result | Promise<Result> => {
    const actionId = `${Date.now().toString(36)}-${++actionSequence}`
    const started = performance.now()
    write('info', action, { actionId, outcome: 'started' })
    const complete = () => write('info', action, {
      actionId, outcome: 'completed', durationMs: Math.round((performance.now() - started) * 100) / 100,
    })
    const fail = (error: unknown) => write('error', action, {
      actionId, outcome: 'failed', durationMs: Math.round((performance.now() - started) * 100) / 100,
      ...errorDetails(error),
    })
    try {
      const result = fn(...args)
      if (result instanceof Promise) {
        return result.then(value => {
          complete()
          return value
        }, error => {
          fail(error)
          throw error
        })
      }
      complete()
      return result
    } catch (error) {
      fail(error)
      throw error
    }
  }
}

export function runAction<Result>(action: string, fn: () => Result): Result {
  return loggedAction(action, fn)()
}

export function installGlobalErrorLogging() {
  const onError = (event: ErrorEvent) => {
    if (event instanceof ErrorEvent) logger.error('browser.uncaught_error', event.error ?? new Error(event.message))
  }
  const onRejection = (event: PromiseRejectionEvent) => logger.error('browser.unhandled_rejection', event.reason)
  const onResourceError = (event: Event) => {
    if (!(event instanceof ErrorEvent)) logger.warn('browser.resource_failed')
  }

  window.addEventListener('error', onError)
  window.addEventListener('error', onResourceError, true)
  window.addEventListener('unhandledrejection', onRejection)
  return () => {
    window.removeEventListener('error', onError)
    window.removeEventListener('error', onResourceError, true)
    window.removeEventListener('unhandledrejection', onRejection)
  }
}
