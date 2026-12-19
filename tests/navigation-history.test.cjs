const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const vm = require('node:vm')

function setup() {
  const refs = []
  let cursor = 0, path = '/', effects = [], listener
  const storage = new Map()
  const sessionStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
  const history = { state: {}, replaceState(state) { this.state = state } }
  const window = { history, location: { href: 'https://example.com/' }, addEventListener: (_, fn) => { listener = fn }, removeEventListener() {} }
  const react = { useRef: initial => refs[cursor++] ?? (refs[cursor - 1] = { current: initial }), useEffect: fn => effects.push(fn) }
  const navigation = { usePathname: () => path, useSearchParams: () => new URLSearchParams() }
  const js = ts.transpileModule(fs.readFileSync('components/back-handler.tsx', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const exports = {}
  vm.runInNewContext(js, { exports, require: name => name === 'react' ? react : navigation, window, sessionStorage, crypto: { randomUUID: () => 'session' }, URLSearchParams })
  const render = next => { path = next; window.location.href = 'https://example.com' + next; cursor = 0; effects = []; exports.BackHandler(); effects.forEach(fn => fn()) }
  const pop = (next, state) => { history.state = state; listener(); render(next) }
  return { render, pop, history, api: exports }
}

test('in-app navigation uses the previous entry and direct entry uses fallback', () => {
  const t = setup()
  t.render('/profile')
  const initial = t.history.state
  assert.equal(t.api.canGoBackInApp(), false)
  t.render('/gallery')
  assert.equal(t.api.canGoBackInApp(), true)
  let called = ''
  t.api.goBackInApp({ back: () => { called = 'back' }, push: url => { called = url } }, '/')
  assert.equal(called, 'back')
  t.pop('/profile', initial)
  assert.equal(t.api.canGoBackInApp(), false)
  t.api.goBackInApp({ back: () => { called = 'back' }, push: url => { called = url } }, '/profile')
  assert.equal(called, '/profile')
})
