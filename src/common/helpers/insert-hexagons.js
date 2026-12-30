import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import zlib from 'node:zlib'

import { acquireLock } from '#/common/helpers/mongo-lock.js'

const MONGODB_DUPLICATE_KEY_ERROR_CODE = 11000
const gunzip = promisify(zlib.gunzip)

const isDataFile = (filename) =>
  filename.endsWith('.json') || filename.endsWith('.json.gz')

const readJson = async (filePath) => {
  const raw = await fs.readFile(filePath)
  const content = filePath.endsWith('.gz') ? await gunzip(raw) : raw
  return JSON.parse(content.toString('utf8'))
}

export const insertDataIntoHexagonsCollection = async (server) => {
  const { db, locker, logger } = server

  const lock = await acquireLock(locker, 'insert-hexagons', logger)

  if (!lock) {
    logger.info(
      'Hexagon data import already in progress or handled by another instance'
    )
    return
  }

  const dirname = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(dirname, 'data')
  try {
    const collection = db.collection('hexagons')

    const count = await collection.estimatedDocumentCount()
    logger.info(`Hexagons collection currently contains ${count} documents`)

    const files = (await fs.readdir(dataDir)).filter(isDataFile)

    let totalInserted = 0
    for (const filename of files) {
      const filePath = path.join(dataDir, filename)
      logger.debug(`Importing hexagon data from ${filename}...`)

      const data = await readJson(filePath)

      if (Array.isArray(data) && data.length > 0) {
        const result = await collection
          .insertMany(data, { ordered: false })
          .catch(ignoreDuplicateKeyError)
        const insertedCount = result.insertedCount || 0
        totalInserted += insertedCount
        logger.debug(
          `Successfully imported ${insertedCount} hexagons from ${filename}`
        )
      } else {
        logger.warn(
          `Hexagon data file ${filename} is empty or invalid, skipping`
        )
      }
    }
    logger.info(
      `Successfully imported ${totalInserted} hexagons across ${files.length} files`
    )
  } catch (error) {
    if (error.code === 'ENOENT') {
      logger.info(`Hexagon data directory not found, skipping import`)
    } else {
      logger.error(error, 'Failed to insert data into hexagons collection')
    }
  } finally {
    try {
      await lock.release()
    } catch (error) {
      logger.error(error, 'Failed to release lock')
    }
  }
}

const ignoreDuplicateKeyError = (err) => {
  // Ignore duplicate key errors if the data is already there
  if (err.code !== MONGODB_DUPLICATE_KEY_ERROR_CODE) {
    throw err
  }
  return { insertedCount: err.result?.nInserted || 0 }
}
