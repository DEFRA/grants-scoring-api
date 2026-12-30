import hapi from '@hapi/hapi'

vi.mock('node:fs/promises', () => ({
  default: {
    readFile: vi.fn().mockResolvedValue('[]'),
    readdir: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('mongodb', () => {
  const mockCollection = {
    countDocuments: vi.fn().mockResolvedValue(0),
    insertMany: vi.fn().mockResolvedValue({ insertedCount: 0 }),
    insertOne: vi.fn().mockResolvedValue({}),
    deleteOne: vi.fn().mockResolvedValue({ deletedCount: 1 }),
    updateOne: vi.fn().mockResolvedValue({ matchedCount: 1 }),
    createIndex: vi.fn().mockResolvedValue({}),
    createIndexes: vi.fn().mockResolvedValue({})
  }
  const mockDb = {
    collection: vi.fn().mockReturnValue(mockCollection)
  }
  const mockClient = {
    db: vi.fn().mockReturnValue(mockDb),
    close: vi.fn().mockResolvedValue({})
  }
  return {
    MongoClient: {
      connect: vi.fn().mockResolvedValue(mockClient)
    }
  }
})

vi.mock('#/common/helpers/insert-hexagons.js', () => ({
  insertDataIntoHexagonsCollection: vi.fn().mockResolvedValue()
}))

describe('#startServer', () => {
  let createServerSpy
  let hapiServerSpy
  let startServerImport
  let createServerImport

  beforeAll(async () => {
    vi.stubEnv('PORT', '3098')

    createServerImport = await import('#/server.js')
    startServerImport = await import('./start-server.js')

    createServerSpy = vi.spyOn(createServerImport, 'createServer')
    hapiServerSpy = vi.spyOn(hapi, 'server')
  })

  afterAll(() => {
    vi.resetAllMocks()
  })

  describe('When server starts', () => {
    test('Should start up server as expected', async () => {
      const server = await startServerImport.startServer()
      await server.stop()

      expect(createServerSpy).toHaveBeenCalled()
      expect(hapiServerSpy).toHaveBeenCalled()
    })
  })

  describe('Hexagon import on start', () => {
    let configImport
    let insertImport

    beforeAll(async () => {
      configImport = await import('#/config.js')
      insertImport = await import('#/common/helpers/insert-hexagons.js')
    })

    afterEach(() => {
      configImport.config.set('seedDb', false)
    })

    test('Should not import hexagons by default', async () => {
      const server = await startServerImport.startServer()
      await server.stop()

      expect(
        insertImport.insertDataIntoHexagonsCollection
      ).not.toHaveBeenCalled()
    })

    test('Should log, not crash, when the import fails', async () => {
      configImport.config.set('seedDb', true)
      const error = new Error('lock failed')
      insertImport.insertDataIntoHexagonsCollection.mockImplementationOnce(
        () => new Promise((_resolve, reject) => setTimeout(reject, 10, error))
      )

      const server = await startServerImport.startServer()
      const logSpy = vi.spyOn(server.logger, 'error')
      await vi.waitFor(() =>
        expect(logSpy).toHaveBeenCalledWith(error, 'Hexagon import failed')
      )
      await server.stop()
    })

    test('Should import hexagons when SEED_DB is enabled', async () => {
      configImport.config.set('seedDb', true)

      const server = await startServerImport.startServer()
      await server.stop()

      expect(
        insertImport.insertDataIntoHexagonsCollection
      ).toHaveBeenCalledWith(server)
    })
  })

  describe('When server start fails', () => {
    test('Should log failed startup message', async () => {
      createServerSpy.mockRejectedValue(new Error('Server failed to start'))

      await expect(startServerImport.startServer()).rejects.toThrow(
        'Server failed to start'
      )
    })
  })
})
