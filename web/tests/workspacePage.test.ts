import test from 'node:test'
import assert from 'node:assert/strict'
import { restorePage } from '../src/lib/workspacePage.ts'
import { DEFAULT_WORKSPACE_PREFS } from '../src/lib/workspacePrefs.ts'

const prefs = { ...DEFAULT_WORKSPACE_PREFS, defaultHome: 'knowledge' as const }
const user = { user_id: 'a', role: 'super_admin' }
const page = { userId: 'a', nav: 'portal', section: 'models' } as const

test('reload restores selected module and settings despite knowledge home', () => {
  assert.deepEqual(restorePage('reload', page, user, prefs), page)
  const chat = { userId: 'a', nav: 'chat', sessionId: '123' } as const
  assert.deepEqual(restorePage('reload', chat, user, prefs), chat)
})

test('fresh visits and account changes use the configured home', () => {
  assert.equal(restorePage('navigate', page, user, prefs), undefined)
  assert.equal(restorePage('reload', page, {...user, user_id:'b'}, prefs), undefined)
})

test('hidden and restricted modules are not restored', () => {
  assert.equal(restorePage('reload', page, user, {...prefs, showPortal:false}), undefined)
  assert.equal(restorePage('reload', {...page, nav:'agents'}, {...user, role:'member'}, prefs), undefined)
})
