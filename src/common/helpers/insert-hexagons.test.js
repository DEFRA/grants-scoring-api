import zlib from 'node:zlib'
import fs from 'node:fs/promises'
import { insertDataIntoHexagonsCollection } from './insert-hexagons.js'

vi.mock('node:fs/promises', () => ({
  default: { readdir: vi.fn(), readFile: vi.fn() }
}))

describe('insertDataIntoHexagonsCollection', () => {
  let server
  let live
  let staging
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
    lock = { free: vi.fn().mockResolvedValue() }
    live = { estimatedDocumentCount: vi.fn().mockResolvedValue(42) }
    staging = {
      drop: vi.fn().mockResolvedValue(true),
      createIndex: vi.fn().mockResolvedValue('q_1_r_1'),
      insertMany: vi
        .fn()
        .mockImplementation(async (docs) => ({ insertedCount: docs.length })),
      rename: vi.fn().mockResolvedValue()
    }
    server = {
      db: {
        collection: vi
          .fn()
          .mockImplementation((name) =>
            name === 'hexagons_import' ? staging : live
          )
      },
      locker: { lock: vi.fn().mockResolvedValue(lock) },
      logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
    }
  })

  it('should skip the import when the lock is held elsewhere', async () => {
    server.locker.lock.mockResolvedValue(null)

    await insertDataIntoHexagonsCollection(server)

    expect(fs.readdir).not.toHaveBeenCalled()
    expect(staging.drop).not.toHaveBeenCalled()
    expect(staging.rename).not.toHaveBeenCalled()
  })

  it('should drop the staging collection, import .json and .json.gz files, then swap it in', async () => {
    files({
      'a.json': json([{ q: 1, r: 1, score: 5 }]),
      'b.json.gz': gz([{ q: 2, r: 2, score: 9 }]),
      'notes.txt': Buffer.from('ignored')
    })

    await insertDataIntoHexagonsCollection(server)

    expect(staging.insertMany).toHaveBeenCalledTimes(2)
    expect(staging.insertMany).toHaveBeenCalledWith(
      [{ q: 1, r: 1, score: 5 }],
      { ordered: false }
    )
    expect(staging.insertMany).toHaveBeenCalledWith(
      [{ q: 2, r: 2, score: 9 }],
      { ordered: false }
    )
    expect(staging.createIndex).toHaveBeenCalledWith(
      { q: 1, r: 1 },
      { unique: true }
    )
    expect(staging.rename).toHaveBeenCalledWith('hexagons', {
      dropTarget: true
    })
    expect(lock.free).toHaveBeenCalled()
  })

  it('should drop leftovers and build the index before inserting, and swap only after all inserts', async () => {
    files({ 'a.json': json([{ q: 1, r: 1, score: 5 }]) })

    await insertDataIntoHexagonsCollection(server)

    const order = (fn) => fn.mock.invocationCallOrder[0]
    expect(order(staging.drop)).toBeLessThan(order(staging.createIndex))
    expect(order(staging.createIndex)).toBeLessThan(order(staging.insertMany))
    expect(order(staging.insertMany)).toBeLessThan(order(staging.rename))
  })

  it('should leave existing hexagons alone when there are no data files', async () => {
    files({ 'notes.txt': Buffer.from('ignored') })

    await insertDataIntoHexagonsCollection(server)

    expect(staging.drop).not.toHaveBeenCalled()
    expect(staging.rename).not.toHaveBeenCalled()
    expect(server.logger.warn).toHaveBeenCalled()
    expect(lock.free).toHaveBeenCalled()
  })

  it.each([
    ['empty', json([])],
    ['not an array', json({ not: 'an array' })]
  ])('should abort without swapping when a file is %s', async (_n, bad) => {
    files({ 'a.json': json([{ q: 1, r: 1, score: 5 }]), 'b.json': bad })

    await insertDataIntoHexagonsCollection(server)

    expect(staging.rename).not.toHaveBeenCalled()
    expect(server.logger.error).toHaveBeenCalled()
    expect(staging.drop).toHaveBeenCalledTimes(2) // before and cleanup after
    expect(lock.free).toHaveBeenCalled()
  })

  it('should abort without swapping when an insert fails', async () => {
    files({ 'a.json': json([{ q: 1, r: 1, score: 5 }]) })
    const error = new Error('boom')
    staging.insertMany.mockRejectedValue(error)

    await insertDataIntoHexagonsCollection(server)

    expect(server.logger.error).toHaveBeenCalledWith(
      error,
      'Failed to import hexagons, existing hexagons left as is'
    )
    expect(staging.rename).not.toHaveBeenCalled()
    expect(lock.free).toHaveBeenCalled()
  })

  it('should skip quietly when the data directory does not exist', async () => {
    fs.readdir.mockRejectedValue(
      Object.assign(new Error('missing'), { code: 'ENOENT' })
    )

    await insertDataIntoHexagonsCollection(server)

    expect(server.logger.error).not.toHaveBeenCalled()
    expect(staging.drop).not.toHaveBeenCalled()
    expect(lock.free).toHaveBeenCalled()
  })

  it('should log a failure to release the lock', async () => {
    files({ 'a.json': json([{ q: 1, r: 1, score: 5 }]) })
    const error = new Error('release failed')
    lock.free.mockRejectedValue(error)

    await insertDataIntoHexagonsCollection(server)

    expect(server.logger.error).toHaveBeenCalledWith(
      error,
      'Failed to release lock'
    )
  })
})
