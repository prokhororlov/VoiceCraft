// node --test scripts/test-server-lifecycle.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const http = require('node:http')
const { EventEmitter } = require('node:events')
require('ts-node').register({ project: path.resolve(__dirname, '../electron/tsconfig.json'), transpileOnly: true })

// Stub even the port probe and script resource. No Python, files or sockets.
require.cache[require.resolve('../electron/services/tts/utils')] = { loaded: true, exports: {
  getResourcesPath: () => 'mock-resources',
  getSileroPythonExecutable: () => 'silero-python',
  getCoquiPythonExecutable: () => 'coqui-python',
  getBarkPythonExecutable: () => 'bark-python',
  getBarkAccelerator: () => 'cpu'
} }
require.cache[require.resolve('../electron/services/setup/utils')] = {
  loaded: true, exports: { getTTSServerScriptContent: () => 'mock-script' }
}

function fixture(t) {
  const children = []
  const killed = []
  const calls = []
  const state = { ready: false, children, killed, calls }
  // server.ts promisifies exec at import time. Never hand a mock PID to the OS.
  const original = cp.exec
  cp.exec = (command, callback) => {
    const match = /^taskkill \/pid (\d+) \/T \/F$/.exec(command)
    assert.ok(match)
    killed.push(Number(match[1]))
    callback(null, '', '')
  }
  t.after(() => { cp.exec = original })
  const serverPath = require.resolve('../electron/services/tts/server')
  delete require.cache[serverPath]
  state.server = require(serverPath)
  t.mock.method(console, 'log', () => {})
  t.mock.method(fs, 'existsSync', () => true)
  t.mock.method(fs, 'mkdirSync', () => {})
  t.mock.method(fs, 'readFileSync', () => 'mock-script')
  t.mock.method(fs, 'writeFileSync', () => assert.fail('Unexpected file write'))
  t.mock.method(global, 'setTimeout', fn => queueMicrotask(fn))
  t.mock.method(net, 'createServer', () => Object.assign(new EventEmitter(), {
    listen: (_port, _host, callback) => callback(),
    address: () => ({ port: 43000 + children.length }),
    close: callback => callback()
  }))
  t.mock.method(cp, 'spawn', (exe, args) => {
    const child = Object.assign(new EventEmitter(), {
      exe, args, pid: 100 + children.length, exitCode: null, signalCode: null,
      kill: () => killed.push(child.pid)
    })
    children.push(child)
    return child
  })
  t.mock.method(http, 'request', (options, callback) => {
    const req = new EventEmitter()
    req.write = () => {}
    req.setTimeout = () => {}
    req.end = () => {
      calls.push([options.port, options.path])
      if (!state.ready) return req.emit('error', Error('connection refused'))
      const res = Object.assign(new EventEmitter(), { statusCode: 200 })
      callback(res)
      res.emit('data', '{"success":true,"memory_gb":1}')
      res.emit('end')
    }
    return req
  })
  return state
}

test('a timed-out launch is reaped before retry, and its late close cannot clear the new child', async t => {
  const f = fixture(t)
  const { startTTSServer, stopTTSServer, getTTSServerStatus } = f.server
  await assert.rejects(startTTSServer('silero'), /failed to start/)
  assert.deepEqual(f.killed, [100])
  assert.equal((await getTTSServerStatus()).running, false)
  f.ready = true
  await startTTSServer('silero')
  f.children[0].emit('close', 1)
  assert.equal((await getTTSServerStatus()).running, true)
  assert.deepEqual(f.calls.at(-1), ['43001', '/status'])
  await stopTTSServer()
  assert.deepEqual(f.killed, [100, 101])
})

test('concurrent starts share Coqui but switch to the Bark runtime before /load', async t => {
  const f = fixture(t)
  f.ready = true
  const { startTTSServer, loadTTSModel, stopTTSServer } = f.server
  const [, , result] = await Promise.all([startTTSServer('coqui'), startTTSServer('coqui'), loadTTSModel('bark')])
  assert.equal(result.success, true)
  assert.deepEqual(f.children.map(c => c.exe), ['coqui-python', 'bark-python'])
  assert.deepEqual(f.children.map(c => c.args[c.args.indexOf('--port') + 1]), ['43000', '43001'])
  assert.deepEqual(f.calls.at(-1), ['43001', '/load'])
  assert.deepEqual(f.killed, [100])
  await stopTTSServer()
})

test('stop during port allocation prevents launching or reviving a queued server', async t => {
  const f = fixture(t)
  const { startTTSServer, stopTTSServer } = f.server
  const starts = Promise.allSettled([startTTSServer('coqui'), startTTSServer('bark')])
  await stopTTSServer()
  assert.deepEqual((await starts).map(r => r.status), ['rejected', 'rejected'])
  assert.equal(f.children.length, 0)
  assert.equal(f.killed.length, 0)
})
