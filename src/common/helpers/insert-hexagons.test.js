import zlib from 'node:zlib'
import fs from 'node:fs/promises'
import { insertDataIntoHexagonsCollection } from './insert-hexagons.js'

vi.mock('node:fs/promises', () => ({
  default: { readdir: vi.fn(), readFile: vi.fn() }
}))

describe('insertDataIntoHexagonsCollection', () => {
  let server
  let collection
  let lock

  const files = (contents) => {
    fs.readdir.mockResolvedValue(Object.keys(contents))
    fs.readFile.mockImplementation(async (filePath) => {
      const name = Object.keys(contents).find((n) => filePath.endsWith(n))
      return contents[name]
    })
  }
  const json = (data) => Buffer.from(JSON.stringify(data))
  const gz = (data) => zlib.gzipSync(json(data))

  beforeEach(() => {
    lock = { release: vi.fn().mockResolvedValue() }
    collection = {
      estimatedDocumentCount: vi.fn().mockResolvedValue(0),
      insertMany: vi
        .fn()
        .mockImplementation(async (docs) => ({ insertedCount: docs.length }))
    }
    server = {
      db: { collection: vi.fn().mockReturnValue(collection) },
      locker: { lock: vi.fn().mockResolvedValue(lock) },
      logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
    }
  })

  it('should skip the import when the lock is held elsewhere', async () => {
    server.locker.lock.mockResolvedValue(null)

    await insertDataIntoHexagonsCollection(server)

    expect(fs.readdir).not.toHaveBeenCalled()
    expect(collection.insertMany).not.toHaveBeenCalled()
  })

  it('should import both .json and .json.gz files and ignore other files', async () => {
    files({
      'a.json': json([{ q: 1, r: 1, score: 5 }]),
      'b.json.gz': gz([{ q: 2, r: 2, score: 9 }]),
      'notes.txt': Buffer.from('ignored')
    })

    await insertDataIntoHexagonsCollection(server)

    expect(collection.insertMany).toHaveBeenCalledTimes(2)
    expect(collection.insertMany).toHaveBeenCalledWith(
      [{ q: 1, r: 1, score: 5 }],
      { ordered: false }
    )
    expect(collection.insertMany).toHaveBeenCalledWith(
      [{ q: 2, r: 2, score: 9 }],
      { ordered: false }
    )
    expect(lock.release).toHaveBeenCalled()
  })

  it('should skip empty or non-array files', async () => {
    files({ 'a.json': json([]), 'b.json': json({ not: 'an array' }) })

    await insertDataIntoHexagonsCollection(server)

    expect(collection.insertMany).not.toHaveBeenCalled()
    expect(server.logger.warn).toHaveBeenCalledTimes(2)
  })

  it('should tolerate duplicate key errors from already imported data', async () => {
    files({ 'a.json': json([{ q: 1, r: 1, score: 5 }]) })
    collection.insertMany.mockRejectedValue({
      code: 11000,
      result: { nInserted: 0 }
    })

    await insertDataIntoHexagonsCollection(server)

    expect(server.logger.error).not.toHaveBeenCalled()
    expect(lock.release).toHaveBeenCalled()
  })

  it('should log other insert errors and still release the lock', async () => {
    files({ 'a.json': json([{ q: 1, r: 1, score: 5 }]) })
    const error = new Error('boom')
    collection.insertMany.mockRejectedValue(error)

    await insertDataIntoHexagonsCollection(server)

    expect(server.logger.error).toHaveBeenCalledWith(
      error,
      'Failed to insert data into hexagons collection'
    )
    expect(lock.release).toHaveBeenCalled()
  })

  it('should skip quietly when the data directory does not exist', async () => {
    fs.readdir.mockRejectedValue(
      Object.assign(new Error('missing'), { code: 'ENOENT' })
    )

    await insertDataIntoHexagonsCollection(server)

    expect(server.logger.error).not.toHaveBeenCalled()
    expect(lock.release).toHaveBeenCalled()
  })

  it('should log a failure to release the lock', async () => {
    files({})
    const error = new Error('release failed')
    lock.release.mockRejectedValue(error)

    await insertDataIntoHexagonsCollection(server)

    expect(server.logger.error).toHaveBeenCalledWith(
      error,
      'Failed to release lock'
    )
  })
})
