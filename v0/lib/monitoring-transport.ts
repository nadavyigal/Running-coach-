import { logger } from './logger'

type MonitoringPath =
  | '/api/monitoring/metrics'
  | '/api/monitoring/performance-alert'
  | '/api/security/alert'
  | '/api/security/csp-violation'
  | '/api/security/event'

/**
 * Sends a monitoring payload to our own endpoint, from the browser only.
 *
 * The monitors also run inside API routes. There a relative URL cannot be parsed
 * (ERR_INVALID_URL), and an absolute one would be worse: these endpoints go
 * through the same security middleware, so every report would report itself and
 * never stop. All the endpoints do is write to the server log. Alerts and CSP
 * violations are already logged by the monitor that raised them, and a line per
 * metric would flood the log, so on the server only security events are written.
 * Just their type and severity: the payload can hold an IP address or user agent.
 *
 * Never throws and never rejects: monitoring must not break the caller.
 */
export async function sendMonitoringPayload(
  path: MonitoringPath,
  payload: unknown,
  failureMessage: string
): Promise<void> {
  if (typeof window === 'undefined') {
    if (path === '/api/security/event') {
      const { type, severity } = (payload ?? {}) as { type?: unknown; severity?: unknown }
      // Not logger.log: that one is silent in production.
      logger.warn(`Security event: ${String(type)} (${String(severity)})`)
    }
    return
  }

  try {
    await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (error) {
    console.error(failureMessage, error)
  }
}
