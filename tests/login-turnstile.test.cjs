const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

test('failed Turnstile script is removed so a later visit can retry', async () => {
  const source = fs.readFileSync(process.env.LOGIN_VUE || 'src/views/Login.vue', 'utf8')
  const loader = source.match(/function loadTurnstileScript\(\): Promise<TurnstileApi> \{[\s\S]*?\n\}\n\nonMounted/)[0].replace(/\n\nonMounted$/, '')
  let currentScript = null
  const scripts = []
  const document = {
    querySelector: () => currentScript,
    createElement: () => {
      const listeners = {}
      return {
        addEventListener: (event, callback) => { (listeners[event] ??= []).push(callback) },
        removeEventListener: (event, callback) => { listeners[event] = (listeners[event] ?? []).filter(l => l !== callback) },
        remove: () => { currentScript = null },
        emit: function (event) {
          this[`on${event}`]?.()
          for (const callback of listeners[event] ?? []) callback()
        },
      }
    },
    head: { appendChild: script => { currentScript = script; scripts.push(script) } },
  }
  const window = {}
  const js = ts.transpileModule(loader, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
  const load = vm.runInNewContext(`${js}; loadTurnstileScript`, {
    document, window, TURNSTILE_SCRIPT_URL: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  })

  const first = load()
  const concurrent = load()
  const failures = Promise.all([assert.rejects(first, /Failed to load Turnstile script/), assert.rejects(concurrent, /Failed to load Turnstile script/)])
  scripts[0].emit('error')
  await failures
  assert.equal(currentScript, null)

  const retry = load()
  assert.equal(scripts.length, 2)
  window.turnstile = { render() {} }
  scripts[1].emit('load')
  assert.equal(await retry, window.turnstile)
})

function setupExisting() {
  const source = fs.readFileSync(process.env.LOGIN_VUE || 'src/views/Login.vue', 'utf8')
  const loader = source.match(/function loadTurnstileScript\(\): Promise<TurnstileApi> \{[\s\S]*?\n\}\n\nonMounted/)[0].replace(/\n\nonMounted$/, '')
  const listeners = { load: new Set(), error: new Set() }
  const created = []
  let removed = 0
  let current
  const existing = {
    addEventListener: (event, callback, options) => {
      const l = options?.once ? Object.assign(() => { listeners[event].delete(l); callback() }, { orig: callback }) : callback
      listeners[event].add(l)
    },
    removeEventListener: (event, callback) => { for (const l of listeners[event]) if (l === callback || l.orig === callback) listeners[event].delete(l) },
    remove: () => { removed++; current = null },
    emit: event => { for (const callback of [...listeners[event]]) callback() },
  }
  current = existing
  const window = {}
  const document = {
    querySelector: () => current,
    createElement: () => ({ addEventListener() {}, remove() {} }),
    head: { appendChild: script => { current = script; created.push(script) } },
  }
  const js = ts.transpileModule(loader, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
  const load = vm.runInNewContext(`${js}; loadTurnstileScript`, {
    document, window, TURNSTILE_SCRIPT_URL: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
  })
  return { load, existing, listeners, created, window, removed: () => removed }
}

test('existing script that errors is removed and a later call creates a fresh resolvable script', async () => {
  const t = setupExisting()
  const pending = t.load()
  t.existing.emit('error')
  await assert.rejects(pending, /Failed to load Turnstile script/)
  assert.equal(t.removed(), 1)

  const retry = t.load()
  assert.equal(t.created.length, 1)
  t.window.turnstile = { render() {} }
  t.created[0].onload()
  assert.equal(await retry, t.window.turnstile)
})

test('existing script leaves no listeners after load', async () => {
  const t = setupExisting()
  const pending = t.load()
  t.window.turnstile = { render() {} }
  t.existing.emit('load')
  assert.equal(await pending, t.window.turnstile)
  assert.equal(t.listeners.load.size + t.listeners.error.size, 0)
})

test('existing script load without window.turnstile rejects and leaves no listeners', async () => {
  const t = setupExisting()
  const pending = t.load()
  t.existing.emit('load')
  await assert.rejects(pending, /Turnstile API unavailable/)
  assert.equal(t.listeners.load.size + t.listeners.error.size, 0)
})

test('existing script leaves no listeners after error', async () => {
  const t = setupExisting()
  const pending = t.load()
  t.existing.emit('error')
  await assert.rejects(pending, /Failed to load Turnstile script/)
  assert.equal(t.listeners.load.size + t.listeners.error.size, 0)
})
