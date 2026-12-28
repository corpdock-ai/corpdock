// Run after building. Works on both web and offline outputs.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import { pages, lessons } from '../guide.mjs'

const root=resolve(process.argv[2])
const offline=process.argv.includes('--offline')
const files=readdirSync(root,{recursive:true}).filter(f=>statSync(join(root,f)).isFile())
const read=file=>readFileSync(join(root,file),'utf8')
const htmls=files.filter(f=>f.endsWith('.html'))
const indexScript=files.find(f=>/^assets\/index-[a-f0-9]+\.js$/.test(f))
const sandbox={window:{}}
runInNewContext(read(indexScript),sandbox,{timeout:500})
const index=sandbox.window.manualPages
const linked=new Set()
const base='https://manual.example/docs/'

test('Full table of contents and search index',()=>{
  assert.equal(htmls.length,pages.length)
  assert.deepEqual(Array.from(index,p=>p.id),pages.map(p=>p.id))
  assert.equal(index.filter(p=>lessons.includes(p.id)).length,4)
  assert.match(read('examples/meeting-room.txt'),/海棠会议室在二楼，可容纳 12 人/)
  for(const {id,title,href} of index){
    const path=href.replace(/^\.\//,'')+(offline?'':'index.html')
    assert(htmls.includes(path),id)
    assert(read(path).includes('<h1>'+title+'</h1>'))
  }
})
for(const file of htmls){
  const html=read(file)
  test('Anchors, links and media in '+file,()=>{
    assert.equal((html.match(/<h1>/g)||[]).length,1)
    assert.equal((html.match(/aria-current="page"/g)||[]).length,1)
    assert.equal((html.match(/<h2 id=/g)||[]).length,(html.match(/class="permalink"/g)||[]).length)
    assert(!html.includes('{{'))
    if(offline){
      assert(!html.includes(' download'))
      if(file==='practice/index.html'){
        assert(html.includes('target="_blank" rel="noopener" href="../examples/meeting-room.txt"'))
        assert(html.includes('无需再次下载'))
      }
    }else if(file==='practice/index.html'){
      assert(html.includes('download href="../examples/meeting-room.txt"'))
    }
    const idList=Array.from(html.matchAll(/\bid="([^"]+)"/g),m=>m[1])
    assert.equal(idList.length,new Set(idList).size)
    const id=file.split('/')[0]==='index.html'?'home':file.split('/')[0]
    const entry=index.find(p=>p.id===id)
    assert.equal(entry.parts.length-1,(html.match(/<h2 id=/g)||[]).length)
    assert.deepEqual(Array.from(entry.anchors),Array.from(html.matchAll(/href="#([^"]+)" aria-label="定位到/g),m=>m[1]))
    assert(!html.includes('{#'))
    assert.equal(html.includes('class="quiz"'),lessons.includes(id))
    for(const [,url] of html.matchAll(/(?:href|src)="([^"]+)"/g)){
      const dest=new URL(url,base+file)
      if(dest.origin!=='https://manual.example'){
        assert(['https://github.com/corpdock-ai/corpdock','https://corpdock.43-153-62-27.sslip.io:80/'].includes(url),url)
        continue
      }
      assert(dest.href.startsWith(base))
      let local=dest.pathname.slice('/docs/'.length)
      if(offline)assert(!local.endsWith('/'))
      if(local.endsWith('/')||!local)local+='index.html'
      assert(files.includes(local),local)
      linked.add(local)
      if(dest.hash)assert(read(local).includes('id="'+decodeURIComponent(dest.hash.slice(1))+'"'),dest.hash)
    }
    for(const [,tag] of html.matchAll(/(<img [^>]*>)/g)){
      assert(/width="\d+"/.test(tag)&&/height="\d+"/.test(tag))
      if(tag.includes('/shots/'))assert(/alt=".{3,}"/.test(tag))
    }
  })
}
test('Every published file has a reader',()=>{
  const css=read(files.find(f=>f.endsWith('.css')))
  for(const [,asset] of css.matchAll(/url\(([^)]+)\)/g))linked.add('assets/'+asset)
  assert.deepEqual(files.filter(f=>!linked.has(f)),[])
  for(const file of files){
    assert.equal(relative(root,resolve(root,file)),file)
    assert(/\.(html|js|css|svg|jpg|txt|pdf|zip)$/.test(file),file)
    assert(statSync(join(root,file)).size>0)
  }
})
