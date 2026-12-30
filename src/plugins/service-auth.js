import Boom from '@hapi/boom'
import { createLogger } from '../common/helpers/logging/logger.js'
import { config } from '../config.js'

const logger = createLogger()

export const LOCAL_SUBJECT = 'local'

export const serviceAuth = {
  plugin: {
    name: 'service-auth',
    dependencies: ['@hapi/jwt'],
    register: async (server) => {
      addServiceAccessPreHandler(server)

      const isLocal = config.get('cdpEnvironment') === 'local'
      if (isLocal) {
        server.auth.scheme('local', () => ({
          authenticate: (_request, h) => {
            return h.authenticated({
              credentials: {
                sub: `s/${LOCAL_SUBJECT}`,
                serviceName: LOCAL_SUBJECT
              }
            })
          }
        }))
        server.auth.strategy('service', 'local')
        server.auth.default('service')
        return
      }

      const jwksUri = config.get('serviceAuth.jwksUri')
      const audience = config.get('serviceAuth.audience')
      const issuer = config.get('serviceAuth.issuer')
      if (!jwksUri) {
        throw new Error('Missing serviceAuth.jwksUri')
      }
      if (!audience) {
        throw new Error('Missing serviceAuth.audience')
      }
      if (!issuer) {
        throw new Error('Missing serviceAuth.issuer')
      }
      if (parseAllowedServices().length === 0) {
        throw new Error('Missing serviceAuth.allowedServices')
      }

      server.auth.strategy('service', 'jwt', {
        keys: {
          uri: jwksUri
        },
        verify: {
          aud: audience,
          iss: issuer,
          sub: false
        },
        validate: (artifacts) => {
          const sub = artifacts.decoded.payload.sub
          if (!sub) {
            logger.warn('Service-to-service auth rejected: missing sub claim')
            throw Boom.unauthorized()
          }

          const serviceName = sub.split('/').pop()
          if (serviceNotAllowed(serviceName)) {
            logger.warn(
              `Service-to-service auth rejected: service '${serviceName}' is not in allowed list`
            )
            throw Boom.unauthorized()
          }

          return { isValid: true, credentials: { sub, serviceName } }
        }
      })
      server.auth.default('service')
    }
  }
}

const addServiceAccessPreHandler = (server) => {
  server.ext('onPreHandler', (request, h) => {
    const allowedSubjects =
      request.route.settings.plugins?.['service-auth']?.allowedSubjects

    if (allowedSubjects) {
      const { serviceName } = request.auth.credentials
      const isAllowed =
        serviceName === LOCAL_SUBJECT || allowedSubjects.includes(serviceName)

      if (!serviceName || !isAllowed) {
        logger.warn(
          `Access denied for subject '${serviceName}' to restricted endpoint '${request.path}'`
        )
        throw Boom.forbidden()
      }
    }

    return h.continue
  })
}

const parseAllowedServices = () =>
  config
    .get('serviceAuth.allowedServices')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

const serviceNotAllowed = (serviceName) =>
  !parseAllowedServices().includes(serviceName)
