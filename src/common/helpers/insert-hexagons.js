import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import zlib from 'node:zlib'

import { acquireLock } from '#/common/helpers/mongo-lock.js'

const HEXAGONS_COLLECTION = 'hexagons'
const STAGING_COLLECTION = 'hexagons_import'
const gunzip = promisify(zlib.gunzip)

const isDataFile = (filename) =>
  filename.endsWith('.json') || filename.endsWith('.json.gz')

const readJson = async (filePath) => {
  const raw = await fs.readFile(filePath)
  const content = filePath.endsWith('.gz') ? await gunzip(raw) : raw
  return JSON.parse(content.toString('utf8'))
}

/**
 * Replaces the hexagons collection with the contents of the data files.
 *
 * The data is loaded into a staging collection first and swapped in only once
 * every file has been imported, so the existing hexagons are dropped but the
 * service keeps scoring against the old data until the new data is complete.
 * If anything fails, the existing hexagons are left untouched.
 */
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
  const staging = db.collection(STAGING_COLLECTION)
  try {
    const files = (await fs.readdir(dataDir)).filter(isDataFile)
    if (files.length === 0) {
      logger.warn('No hexagon data files found, existing hexagons left as is')
      return
    }

    const existing = await db
      .collection(HEXAGONS_COLLECTION)
      .estimatedDocumentCount()
    logger.info(
      `Replacing ${existing} existing hexagons with data from ${files.length} files`
    )

    // Clear any leftovers from an earlier failed import
    await staging.drop()
    await staging.createIndex({ q: 1, r: 1 }, { unique: true })

    let totalInserted = 0
    for (const filename of files) {
      logger.debug(`Importing hexagon data from ${filename}...`)

      const data = await readJson(path.join(dataDir, filename))
      if (!Array.isArray(data) || data.length === 0) {
        throw new Error(`Hexagon data file ${filename} is empty or invalid`)
      }

      const result = await staging.insertMany(data, { ordered: false })
      totalInserted += result.insertedCount
      logger.debug(
        `Successfully imported ${result.insertedCount} hexagons from ${filename}`
      )
    }

    await staging.rename(HEXAGONS_COLLECTION, { dropTarget: true })
    logger.info(
      `Successfully imported ${totalInserted} hexagons across ${files.length} files, replacing ${existing} existing`
    )
  } catch (error) {
    if (error.code === 'ENOENT') {
      logger.info(`Hexagon data directory not found, skipping import`)
    } else {
      logger.error(
        error,
        'Failed to import hexagons, existing hexagons left as is'
      )
      await staging.drop().catch(() => {})
    }
  } finally {
    try {
      await lock.free()
    } catch (error) {
      logger.error(error, 'Failed to release lock')
    }
  }
}
