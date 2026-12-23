import test from 'node:test'
import assert from 'node:assert/strict'
import { restorePage, visibleKnowledgeLocation, visibleToolboxTab } from '../src/lib/workspacePage.ts'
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

test('reload restores a visible knowledge base and tab, but never a removed library', () => {
  const knowledge = { id: 'kb-a', tab: 'graph' } as const
  const saved = { userId: 'a', nav: 'knowledge', knowledge } as const
  const restored = restorePage('reload', saved, user, prefs)
  assert.deepEqual(visibleKnowledgeLocation(restored?.knowledge, [{id:'kb-a'}]), knowledge)
  assert.equal(visibleKnowledgeLocation(restored?.knowledge, [{id:'kb-b'}]), undefined)
  assert.equal(restorePage('reload', saved, {...user, user_id:'b'}, prefs), undefined)
  assert.deepEqual(visibleKnowledgeLocation({...knowledge, tab:'removed'} as never, [knowledge]), {id:'kb-a',tab:'docs'})
})

test('team document location follows the user and visible module on reload', () => {
  const wiki = { spaceId: 'space-a', pageId: 'document-b' }
  const saved = { userId: user.user_id, nav: 'wiki', wiki } as const
  assert.deepEqual(restorePage('reload', saved, user, prefs)?.wiki, wiki)
  assert.equal(restorePage('reload', saved, user, { ...prefs, showWiki: false }), undefined)
  assert.equal(restorePage('reload', saved, { ...user, user_id: 'b' }, prefs), undefined)
})

test('toolbox reload keeps available tabs and falls back for removed or unavailable tabs', () => {
  const saved = { userId: user.user_id, nav: 'toolbox', toolboxTab: 'connectors' } as const
  assert.equal(visibleToolboxTab(restorePage('reload', saved, user, prefs)?.toolboxTab, 'member'), 'connectors')
  assert.equal(visibleToolboxTab('evals', 'member'), 'skills')
  assert.equal(visibleToolboxTab('evals', 'dept_admin'), 'evals')
  assert.equal(visibleToolboxTab('removed', 'super_admin'), 'skills')
  assert.equal(restorePage('reload', saved, user, { ...prefs, showToolbox: false }), undefined)
})

test('library reload keeps a valid page and rejects stale page sizes', () => {
  const kb = { id: 'kb-a', tab: 'docs' } as const
  const saved = { ...kb, pagination: { page: 2, pageSize: 15 } }
  for (const pageSize of [15, 30, 60]) {
    const location = { ...saved, pagination: { page: 2, pageSize } }
    assert.deepEqual(visibleKnowledgeLocation(location, [kb]), location)
  }
  for (const pagination of [{ page: -1, pageSize: 15 }, { page: 2, pageSize: 0 }, { page: 2.5, pageSize: 30 }, { page: 2, pageSize: 20 }]) {
    assert.deepEqual(visibleKnowledgeLocation({ ...kb, pagination }, [kb]), kb)
  }
})
