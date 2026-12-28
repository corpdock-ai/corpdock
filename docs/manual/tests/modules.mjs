// Compare documented settings with the product menu and audit direct entry points.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adminGroups, pages } from '../guide.mjs'

const source=readFileSync(new URL('../../../web/src/components/SettingsModal.tsx',import.meta.url),'utf8')
const root=process.argv[2]
const offline=process.argv.includes('--offline')
const article=file=>readFileSync(join(root,file,'index.html'),'utf8').split('<article>')[1].split('</article>')[0]
const roles={member:'成员',dept_admin:'部门管理员及以上',super_admin:'超级管理员'}
const modules=pages.filter(p=>p.role)
const settings=modules.filter(p=>p.settings)

test('The manual mirrors the settings menu and minimum roles',()=>{
  const menu=[]
  let group
  for(const line of source.split('\n')){
    const title=line.match(/title:\s*'([^']+)'/)
    if(title)group=title[1]
    const entry=line.match(/label:\s*'([^']+)'.*minRole:\s*'([^']+)'/)
    if(entry)menu.push([group,entry[1],roles[entry[2]]])
  }
  assert(menu.length,'No settings found. Check the SettingsModal menu structure.')
  assert.deepEqual([...new Set(menu.map(([name])=>name))],adminGroups)
  assert.deepEqual(settings.map(p=>[p.group,p.title,p.role]),menu)
})

test('The overview links directly to every module, and modules include illustrated guidance',()=>{
  const home=article('')
  assert(!home.includes('class="lessons"'))
  const admin=article('admin')
  for(const {id,title,role,settings} of modules){
    const path=id+'/'+(offline?'index.html':'')
    assert(home.includes('href="'+path+'"'),id)
    if(settings)assert(admin.includes('href="../'+path+'"'),id)
    const html=readFileSync(join(root,id,'index.html'),'utf8')
    const meta=html.split('<div class="location">')[1]?.split('</div>')[0]
    assert(meta?.includes(role)&&meta.includes(settings?'管理后台':'工作台'),title)
    const body=article(id)
    assert(body.includes('<figure>')&&body.split('<h2 ').length>=3,title)
  }
})

test('Numeric bookmarks still lead to both editions of the knowledge chapter',()=>{
  const body=article('library')
  assert.match(body,/<h2 id="step-4"><span id="versions">看清原文和版本<\/span>/)
  assert.match(body,/<div class="older">[^<]*<a href="#evidence">回答没有依据怎么办？<\/a>/)
  assert.match(body,/<h2 id="step-6"><span id="evidence">回答没有依据怎么办？<\/span>/)
})
