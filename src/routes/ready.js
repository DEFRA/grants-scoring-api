import { StatusCodes } from 'http-status-codes'

/**
 * Readiness check: confirms the service can reach its datastore.
 * Kept separate from /health, which is the platform liveness probe and must
 * not restart the container because of a transient database outage.
 */
export const ready = {
  method: 'GET',
  path: '/ready',
  options: {
    auth: false
  },
  handler: async (request, h) => {
    try {
      await request.server.db.command({ ping: 1 })
      return h.response({ message: 'success' })
    } catch (error) {
      request.logger.error(
        error,
        'Readiness check failed: database unreachable'
      )
      return h
        .response({ message: 'database unavailable' })
        .code(StatusCodes.SERVICE_UNAVAILABLE)
    }
  }
}
