import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { createLogger, createServer } from 'vite'
import { installGlobalErrorLogging, loggedAction, logger } from '../src/lib/logger.ts'

afterEach(() => mock.restoreAll())

function capture() {
  const records = []
  for (const level of ['info', 'warn', 'error']) {
    mock.method(console, level, message => records.push({ level, message }))
  }
  return records
}

test('sync actions produce readable steps without arguments or results', () => {
  const records = capture()
  const value = { secret: 'private-value' }
  assert.equal(loggedAction('teams.refresh', input => input)(value), value)
  assert.match(records[0].message, /START - Load Teams directory/)
  assert.match(records[1].message, /DONE - Load Teams directory/)
  assert.match(records[1].message, /durationMs:/)
  const id = records[0].message.match(/actionId: ([^)|]+)/)[1]
  assert.ok(records[1].message.includes(id))
  assert.ok(!JSON.stringify(records).includes('private-value'))
})

test('sync errors preserve the original error and show its message and exact location', () => {
  const records = capture()
  const error = new Error('HTTP 403: Insufficient privileges')
  error.stack = 'Error: HTTP 403: Insufficient privileges\n    at action (https://example.test/app.js?token=private-value:1:2)'
  assert.throws(loggedAction('test.failure', () => { throw error }), caught => caught === error)
  const text = records.at(-1).message
  assert.match(text, /FAILED - test failure/)
  assert.match(text, /Error: HTTP 403: Insufficient privileges/)
  assert.match(text, /at action/)
  assert.ok(!text.includes('private-value'))
})

test('async actions finish only after resolution', async () => {
  const records = capture()
  let resolve
  const promise = new Promise(done => { resolve = done })
  const pending = loggedAction('test.async', () => promise)()
  assert.equal(records.length, 1)
  resolve(42)
  assert.equal(await pending, 42)
  assert.match(records[1].message, /DONE - test async/)
})

test('async failures reject with the same error and do not claim success', async () => {
  const records = capture()
  const error = new Error('Could not load Teams from Microsoft Graph')
  await assert.rejects(loggedAction('test.rejected', async () => { throw error })(), caught => caught === error)
  assert.match(records.at(-1).message, /FAILED/)
  assert.match(records.at(-1).message, /Could not load Teams from Microsoft Graph/)
  assert.ok(!records.some(r => r.message.includes('DONE')))
})

test('warnings, HTTP status and backend correlation are readable', () => {
  const records = capture()
  logger.warn('test.skipped', { reason: 'validation_failed', count: 2 })
  logger.info('teams.response', { status: 502, requestId: 'backend-request' })
  logger.error('test.failed', new Error('Connection refused; password=private-value'))
  assert.equal(records[0].level, 'warn')
  assert.match(records[1].message, /status: 502/)
  assert.match(records[1].message, /backend request: backend-request/)
  assert.match(records[2].message, /Connection refused/)
  assert.ok(!JSON.stringify(records).includes('private-value'))
})

test('browser hooks log exact errors and clean up', () => {
  const records = capture()
  const oldWindow = globalThis.window
  const oldErrorEvent = globalThis.ErrorEvent
  class BrowserErrorEvent extends Event {
    constructor(error) {
      super('error')
      this.error = error
    }
  }
  globalThis.window = new EventTarget()
  globalThis.ErrorEvent = BrowserErrorEvent
  const cleanup = installGlobalErrorLogging()
  try {
    window.dispatchEvent(new BrowserErrorEvent(new Error('Cannot read missing property')))
    const rejection = new Event('unhandledrejection')
    rejection.reason = new Error('Network request failed')
    window.dispatchEvent(rejection)
    window.dispatchEvent(new Event('error'))
    assert.equal(records.length, 3)
    assert.match(records[0].message, /Cannot read missing property/)
    assert.match(records[1].message, /Network request failed/)
    assert.match(records[2].message, /browser resource failed/)
    cleanup()
    window.dispatchEvent(new Event('error'))
    assert.equal(records.length, 3)
  } finally {
    cleanup()
    if (oldWindow === undefined) delete globalThis.window
    else globalThis.window = oldWindow
    if (oldErrorEvent === undefined) delete globalThis.ErrorEvent
    else globalThis.ErrorEvent = oldErrorEvent
  }
})

test('Vite forwards browser steps and errors over its real development WebSocket', { timeout: 15_000 }, async () => {
  const output = []
  let received
  const pending = new Promise(resolve => { received = resolve })
  const terminal = createLogger()
  for (const level of ['info', 'warn', 'error']) {
    terminal[level] = message => {
      if (!message.includes('[OpsPilot]')) return
      output.push({ level, message })
      if (output.length === 2) received()
    }
  }
  const server = await createServer({
    customLogger: terminal,
    server: { host: '127.0.0.1', port: 0, open: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  let socket
  let timer
  try {
    await server.listen()
    const port = server.httpServer.address().port
    assert.equal((await fetch(`http://127.0.0.1:${port}`)).status, 200)
    assert.equal(server.config.server.forwardConsole.enabled, true)
    assert.deepEqual(server.config.server.forwardConsole.logLevels, ['info', 'warn', 'error'])
    socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${server.config.webSocketToken}`, 'vite-hmr')
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', reject, { once: true })
    })
    for (const [level, message] of [
      ['info', '[OpsPilot] START - Load Teams directory'],
      ['error', '[OpsPilot] FAILED - Load Teams directory\nError: HTTP 502'],
    ]) {
      socket.send(JSON.stringify({
        type: 'custom', event: 'vite:forward-console', data: { type: 'console', data: { level, message } },
      }))
    }
    await Promise.race([pending, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Browser logs did not reach the Vite terminal')), 5000)
    })])
    assert.match(output[0].message, /START - Load Teams directory/)
    assert.equal(output[1].level, 'error')
    assert.match(output[1].message, /Error: HTTP 502/)
  } finally {
    clearTimeout(timer)
    socket?.close()
    await server.close()
  }
})
