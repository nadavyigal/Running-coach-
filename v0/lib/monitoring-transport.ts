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
 * never stop. All the endpoints do is write to the server log, so on the server
 * this writes there directly.
 *
 * Never throws and never rejects: monitoring must not break the caller.
 */
export async function sendMonitoringPayload(
  path: MonitoringPath,
  payload: unknown,
  failureMessage: string
): Promise<void> {
  if (typeof window === 'undefined') {
    logger.log(`Monitoring ${path}:`, payload)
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
