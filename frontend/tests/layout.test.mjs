import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const css = readFileSync(new URL('../src/studio.css', import.meta.url), 'utf8')
const view = readFileSync(new URL('../src/views/StudioView.vue', import.meta.url), 'utf8')
test('arena grid has a row per child incl. pitch field', () => {
  // cred-badge, cred-meta, phasebar, field, sharp-review, tools = 6 rows
  assert.match(css, /\.arena\{grid-template-rows:auto auto 54px minmax\(380px,1fr\) auto auto/)
  assert.match(css, /minmax\(520px,auto\)/)
  assert.match(css, /\.field\{min-height:520px\}/)
})
test('mobile bottom bar does not cover content', () => {
  assert.match(css, /body\{padding-bottom:calc\(58px \+ env\(safe-area-inset-bottom\)\)\}/)
  assert.match(css, /\.studio\{padding-bottom:calc\(66px/)
})
test('pitch tab shows arena on mobile', () => {
  assert.match(css, /\.show-pitch \.arena/)
  assert.match(view, /pitch:'球场'/)
})
