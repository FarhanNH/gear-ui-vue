const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

test('failed Turnstile script is removed so a later visit can retry', async () => {
  const source = fs.readFileSync('src/views/Login.vue', 'utf8')
  const loader = source.match(/function loadTurnstileScript\(\): Promise<TurnstileApi> \{[\s\S]*?\n\}\n\nonMounted/)[0].replace(/\n\nonMounted$/, '')
  let currentScript = null
  const scripts = []
  const document = {
    querySelector: () => currentScript,
    createElement: () => {
      const listeners = {}
      return {
        addEventListener: (event, callback) => { (listeners[event] ??= []).push(callback) },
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
