import Hapi from '@hapi/hapi'
import { StatusCodes } from 'http-status-codes'
import { ready } from './ready.js'

describe('Ready Route', () => {
  let server
  const command = vi.fn()

  beforeAll(async () => {
    server = Hapi.server()
    server.decorate('server', 'db', { command })
    server.decorate('request', 'logger', { error: vi.fn() })
    server.route(ready)
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop()
  })

  it('should return 200 when the database responds to ping', async () => {
    command.mockResolvedValue({ ok: 1 })

    const res = await server.inject({ method: 'GET', url: '/ready' })

    expect(res.statusCode).toBe(StatusCodes.OK)
    expect(res.result).toEqual({ message: 'success' })
    expect(command).toHaveBeenCalledWith({ ping: 1 })
  })

  it('should return 503 when the database ping fails', async () => {
    command.mockRejectedValue(new Error('connection refused'))

    const res = await server.inject({ method: 'GET', url: '/ready' })

    expect(res.statusCode).toBe(StatusCodes.SERVICE_UNAVAILABLE)
    expect(res.result).toEqual({ message: 'database unavailable' })
  })
})
