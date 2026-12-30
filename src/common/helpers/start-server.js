import { config } from '#/config.js'

import { createServer } from '#/server.js'
import { insertDataIntoHexagonsCollection } from '#/common/helpers/insert-hexagons.js'

export async function startServer() {
  const server = await createServer()
  await server.start()

  if (config.get('seedDb')) {
    // Not awaited: importing is slow and must not delay startup. Failures are logged.
    insertDataIntoHexagonsCollection(server).catch((error) => {
      server.logger.error(error, 'Hexagon import failed')
    })
  }

  server.logger.info('Server started successfully')
  server.logger.info(
    `Access your backend on http://localhost:${config.get('port')}`
  )

  return server
}
