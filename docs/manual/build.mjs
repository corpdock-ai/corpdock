// Build with the locked dependencies in web/. Readers need no runtime or account.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { sections, pages, lessons, adminGroups } from './guide.mjs'
import { sectionLink } from './bookmarks.mjs'

const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { marked, Renderer } = require('marked')
const react = require('react')
const icons = require('lucide-react')
const { renderToStaticMarkup } = require('react-dom/server')
const root = dirname(fileURLToPath(import.meta.url))
const read = path => readFileSync(join(root, path))
const source = path => read(path).toString('utf8')
const target = process.argv[2] && resolve(process.argv[2])
assert(target && !existsSync(target), 'Please pass a new output directory')
const offline = process.argv.includes('--offline')
const option = key => process.argv.find(s=>s.startsWith('--'+key+'='))?.split('=').slice(1).join('=')
const pdf = option('pdf')
const zip = option('zip')
const trial = 'https://corpdock.43-153-62-27.sslip.io:80/'
const github = 'https://github.com/corpdock-ai/corpdock'
const hash = data => createHash('sha256').update(data).digest('hex').slice(0,12)
const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon = (name,size=17) => {
  assert(icons[name],name)
  return renderToStaticMarkup(react.createElement(icons[name], {size,strokeWidth:1.8,'aria-hidden':true}))
}
const outputs = new Map()
function add(path, data) {
  assert(/^[a-z0-9./-]+$/.test(path) && !path.includes('..'))
  assert(!outputs.has(path),path)
  outputs.set(path, data)
}
function asset(path, data=read('assets/'+path)) {
  const dest='assets/'+path.replace(/(\.[a-z]+)$/, '-'+hash(data)+'$1')
  if(!outputs.has(dest)) add(dest,data)
  return dest
}
const brand = asset('mark.svg')
const css = asset('manual.css',source('assets/manual.css').replace('harbor.svg',asset('harbor.svg').slice(7)))
const js = asset('manual.js',source('assets/search.js')+'\n;'+source('assets/manual.js'))
const example = 'examples/meeting-room.txt'
add(example,read(example))
for(const [path,filename,signature] of [[pdf,'quick.pdf','%PDF-'],[zip,'manual.zip','PK']]){
  if(!path)continue
  const bytes=readFileSync(path)
  assert(bytes.subarray(0,signature.length).toString()===signature,'Invalid '+filename)
  add(filename,bytes)
}
function fileAction(name){
  if(offline)return 'target="_blank" rel="noopener"'
  return name?'download="'+name+'"':'download'
}
function downloads(base,inline=false){
  if(!pdf&&!zip)return ''
  const docs=pdf?`<a href="${base}quick.pdf" ${fileAction("CorpDock-功能与设置速查册.pdf")}>${icon('FileDown',16)}速查册 PDF</a>`:''
  const bundle=zip?`<a href="${base}manual.zip" download="CorpDock-离线手册.zip">${icon('FolderDown',16)}离线包 ZIP</a>`:''
  return inline?`<div class="downloads"><div>${docs}${bundle}</div><p>${zip?'打印时可用 8 页速查册。需要断网阅读，下载离线包并解压，再打开其中的 index.html。':'需要打印或转给同事时，可以使用 8 页速查册。'}</p></div>`:docs+bundle
}
const byId=new Map(pages.map(p=>[p.id,p]))
assert.equal(pages.length,byId.size)
function href(id) {
  assert(byId.has(id),'Unknown chapter '+id)
  return (id==='home'?'':id+'/')+(offline?'index.html':id==='home'?'./':'')
}
const lessonMeta=[['Plane','查制度','3 分钟'],['ChartColumn','看数据','4 分钟'],['ListChecks','跟进度','3 分钟'],['FileUp','传资料','5 分钟']]
function lessonGrid(base){
  return '<div class="lessons">'+lessons.map((id,i)=>{
    const [image,,time]=lessonMeta[i]
    const {title,description}=byId.get(id)
    return `<a href="${base+href(id)}" class="lesson lesson-${i}"><span class="symbol">${icon(image,21)}</span><span><b>${title}</b><span class="lesson-summary">${description}</span><span class="duration">${icon('Clock',13)}约 ${time}</span></span>${icon('ArrowUpRight',16)}</a>`
  }).join('')+'</div>'
}
function moduleGrid(base,group){
  const entries=pages.filter(page=>page.group===group && page.role)
  assert(entries.length,group)
  return '<div class="modules">'+entries.map(p=>
    `<a class="module" href="${base+href(p.id)}"><span>${icon(p.icon,18)}<b>${p.title}</b>${icon('ArrowUpRight',14)}</span><small>${p.description}</small>${p.settings?'<em>'+p.role+'</em>':''}</a>`
  ).join('')+'</div>'
}
function settingsList(base){
  return '<div class="settings-list">'+adminGroups.map(group=>{
    const links=pages.filter(p=>p.group===group).map(p=>
      `<a class="setting" href="${base+href(p.id)}">${p.title}</a>`
    ).join('')
    return `<div><b>${group}</b><span>${links}</span></div>`
  }).join('')+'</div>'
}
function location(page,link){
  if(!page.role)return ''
  const {settings,group,id,title,role}=page
  const trail=settings?['管理后台',group]:['工作台']
  if(['工具箱','构建与自动化'].includes(group))trail.push(group)
  const target={helper:'左下角「企坞小助手」',history:'最近对话 / 全局搜索',notifications:'顶部铃铛',approvals:'右上角「待审批」'}[id]||title
  const path=[...trail,target].join(' › ')
  const parent=settings?'admin':group==='工具箱'?'toolbox':'tour'
  return `<div class="location"><a href="${link(parent)}">${icon('MapPin',15)}${path}</a><span>${icon('UserRound',15)}${role}</span></div>`
}
function sizeOfJPEG(buf){
  assert.equal(buf.readUInt16BE(0),0xffd8)
  for(let i=2;i<buf.length-9;i+=2+buf.readUInt16BE(i+2)){
    assert.equal(buf[i],0xff)
    if([0xc0,0xc1,0xc2].includes(buf[i+1])) return [buf.readUInt16BE(i+7),buf.readUInt16BE(i+5)]
  }
  throw new Error('Cannot read screenshot dimensions')
}
const articles = pages.map(page=>{
  const base=page.id==='home'?'':'../'
  const headings=[]
  const renderer=new Renderer()
  renderer.html=()=>{throw new Error('Raw HTML is not allowed')}
  renderer.heading=({depth,text:raw})=>{
    assert.equal(depth,2)
    const {text,id,alias,target,label}=sectionLink(page.id,raw,headings.length+1)
    headings.push({id,text})
    const name=alias?`<span id="${id}">${escape(text)}</span>`:escape(text)
    const heading=`<h2 id="${alias||id}">${name}<a href="#${id}" aria-label="定位到${escape(text)}" class="permalink">${icon('Link',16)}</a></h2>`
    if(!target)return heading
    const [dest,anchor]=target.split('#')
    const url=(dest?base+href(dest):'')+(anchor?'#'+anchor:'')
    return heading+`<div class="older">使用了旧版书签？<a href="${url}">${escape(label)}</a></div>`
  }
  renderer.link=({href:id,text})=>id==='trial-site'?
    `<a href="${trial}" target="_blank" rel="noopener noreferrer">${escape(text)}${icon('ArrowUpRight',14)}</a>`:
    `<a href="${base+href(id)}">${escape(text)}</a>`
  renderer.image=({href:id,text})=>{
    assert(/^[a-z-]+$/.test(id))
    const path='shots/'+id+'.jpg'
    const [w,h]=sizeOfJPEG(read('assets/'+path))
    const src=base+asset(path)
    return `<figure><a href="${src}" data-zoom aria-label="放大查看，${escape(text)}"><img width="${w}" height="${h}" loading="lazy" decoding="async" src="${src}" alt="${escape(text)}"><span>${icon('ZoomIn',16)}</span></a><figcaption>${escape(text)}</figcaption></figure>`
  }
  const paragraph=renderer.paragraph
  renderer.paragraph=function(token){
    if(token.tokens.length===1&&token.tokens[0].type==='image')return renderer.image(token.tokens[0])
    const marker=/^\{\{(\w+)(?::(.+))?\}\}$/.exec(token.text)
    if(!marker)return paragraph.call(this,token)
    const [,type,value]=marker
    if(type==='modules')return moduleGrid(base,value)
    if(type==='settings')return settingsList(base)
    if(type==='lessons')return lessonGrid(base)
    if(type==='downloads')return downloads(base,true)
    if(type==='sample')return `<a ${fileAction()} href="${base+example}" class="sample">${icon('FileText',24)}<span><b>会议室使用说明</b><small>${offline?'examples/meeting-room.txt':'meeting-room.txt · 纯文本'}</small></span>${icon(offline?'ExternalLink':'Download',19)}${offline?'打开':'下载'}</a>${offline?'<p>文件已随手册一起解压。选文件时直接打开手册目录下的 <code>examples</code> 文件夹，无需再次下载。</p>':''}`
    if(type==='prompt')return `<div class="prompt"><div><span>${icon('MessageSquareText',16)}试试这样问</span><button type="button" data-copy>${icon('Copy',15)}复制</button></div><p>${escape(value)}</p></div>`
    if(type==='quiz'){
      const parts=value.split('|').map(escape)
      const [q,...options]=parts
      const detail=options.pop(),correct=Number(options.pop())-1
      assert(options[correct]&&options.length===3)
      return `<div class="quiz" data-answer="${correct}"><h3>${q}</h3><div class="choices">${options.map((choice,i)=>`<button type="button"><span>${'ABC'[i]}</span>${choice}</button>`).join('')}</div><div role="status"></div><details><summary>查看解析</summary><p>${'ABC'[correct]} · ${detail}</p></details></div>`
    }
    throw Error(type)
  }
  const article=marked.parse(source('chapters/'+page.id+'.md'),{renderer})
  assert(headings.length&&!article.includes('{{'),page.id)
  return {...page,article,headings,base}
})
const index=articles.map(({article,headings,base,icon,...data})=>({
  ...data,href:href(data.id),
  anchors:headings.map(h=>h.id),
  parts:article.replace(/<div class="older">.*?<\/div>/g,'').split(/<h2 id="[^"]+">/).map((part,i)=>[headings[i-1]?.text||'',part.replace(/<svg[\s\S]*?<\/svg>/g,'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()])
}))
const search=asset('index.js','window.manualPages='+JSON.stringify(index).replaceAll('<','\\u003c')+';')

function render(page,i){
  const {article,base,id,title,group,description,headings}=page
  const link=key=>base+href(key)
  const home=id==='home'
  function section([label,image,items]){
    const open=label===group||label==='产品概览'||
      (label==='工作台'&&page.area!=='admin')||
      (label==='管理后台'&&page.area==='admin')||
      (label==='工具箱'&&id==='toolbox')
    const children=label==='管理后台'?sections.filter(([name])=>adminGroups.includes(name)).map(section).join(''):''
    return `
    <details ${open?'open':''}>
      <summary>${icon(image,16)}${label}${icon('ChevronDown',14)}</summary>
      ${items.map(([key,name])=>`<a href="${link(key)}" ${key===id?'aria-current="page"':''}>${name}</a>`).join('')}
      ${children}
    </details>`
  }
  const nav=sections.filter(([label])=>!adminGroups.includes(label)).map(section).join('')
  const toc=headings.map(h=>`<a href="#${h.id}">${h.text}</a>`).join('')
  const pager=(p,next)=>p?`<a href="${link(p.id)}" class="${next?'next':'prev'}"><span>${next?'下一篇'+icon('ArrowRight',14):icon('ArrowLeft',14)+'上一篇'}</span><b>${p.title}</b></a>`:''
  const lesson=lessons.indexOf(id)
  const active=page.area
  const navLinks=[['home','功能总览'],['tour','工作台'],['admin','管理后台'],['examples-guide','操作示例'],['faq','常见问题']].map(([target,label])=>`<a href="${link(target)}" ${active===target?'class="selected"':''}>${label}</a>`).join('')
  const hero=`<div class="hero"><div class="eyebrow">CorpDock 使用手册</div>
    <h1>${title}</h1><p>企坞是团队的 AI 办公工作台。<br>用助手处理日常工作，用管理后台设置权限和服务。</p>
    <div class="jump"><a href="${link('tour')}">工作台总览${icon('ArrowRight',15)}</a><a href="${link('admin')}">后台设置${icon('ArrowRight',15)}</a></div></div>`
  const subhead=`<div class="crumbs"><a href="${link('home')}">使用手册</a>${icon('ChevronRight',14)}${group}${lesson!==-1?' · '+(lesson+1)+' / 4':''}</div>
    <h1>${title}</h1>${location(page,link)}`
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${escape(description)}">
<meta name="theme-color" content="#0b7a56">
<title>${title} · 企坞 CorpDock 使用手册</title>
<link rel="icon" href="${base+brand}" type="image/svg+xml">
<link rel="stylesheet" href="${base+css}">
<script defer src="${base+search}"></script>
<script defer src="${base+js}"></script>
</head>
<body data-base="${base}" data-page="${id}">
<noscript><style>.search,.menu,.actions button,.prompt button,.quiz .choices{display:none!important}#directory{display:block;position:static;height:auto}#directory details:not([open]) summary{display:flex}</style></noscript>
<a class="skip" href="#main">跳到正文</a>
<header><div class="bar">
  <button class="menu" aria-expanded="false" aria-controls="directory" aria-label="章节目录">${icon('Menu',22)}</button>
  <a class="brand" href="${link('home')}"><img src="${base+brand}" width="31" height="31" alt="">企坞 <span>CorpDock</span></a>
  <nav class="topnav" aria-label="主要入口">${navLinks}</nav>
  <button class="search" aria-label="搜索手册" aria-haspopup="dialog">${icon('Search',17)}<span>搜索手册</span><kbd>Ctrl K</kbd></button>
  <a class="github" href="${github}" aria-label="GitHub 项目" title="GitHub 项目" target="_blank" rel="noreferrer">${icon('Github',19)}</a>
  <a class="trial" target="_blank" rel="noreferrer" href="${trial}">体验企坞${icon('ArrowUpRight',15)}</a>
</div></header>
<div class="layout">
  <nav id="directory" aria-label="章节目录">${nav}</nav>
  <button class="veil" aria-label="收起目录" tabindex="-1"></button>
  <main id="main" tabindex="-1">
    ${home?hero:subhead}
    <article>${article}</article>
    <nav class="pager" aria-label="相邻章节">${pager(pages[i-1],false)}${pager(pages[i+1],true)}</nav>
    <footer>企坞 CorpDock 使用手册<a href="#main">回到顶部${icon('ArrowUp',14)}</a></footer>
  </main>
  <aside><nav aria-label="本页目录"><strong>${icon('List',16)}本页目录</strong>${toc}</nav>
    <div class="actions">
      ${downloads(base)}
      <button type="button" data-link>${icon('Link2',16)}复制本页链接</button>
      <button type="button" data-print>${icon('Printer',16)}打印本页</button>
      <a href="${link('faq')}">${icon('CircleHelp',16)}遇到问题</a>
    </div>
  </aside>
</div>
<dialog class="finder" aria-label="搜索手册">
  <div class="query">${icon('Search',21)}<input type="text" inputmode="search" id="query" maxlength="100" autocomplete="off" placeholder="搜索模块、设置或操作" aria-label="搜索模块、设置或操作" role="combobox" aria-autocomplete="list" aria-controls="results" aria-expanded="true"><button type="button" data-clear hidden>清空</button><button data-close aria-label="关闭搜索">${icon('X',19)}</button></div>
  <div class="resultLabel" role="status"></div>
  <div id="results" role="listbox" aria-label="搜索结果"></div>
  <div class="suggestions" hidden><button>报销</button><button>上传</button><button>会议室</button><button>入门</button></div>
  <div class="hints"><span>↑ ↓ 选择</span><span>Enter 打开</span><span>Esc 关闭</span></div>
</dialog>
<dialog class="viewer" aria-label="查看操作截图">
  <div><strong></strong><button data-size aria-label="切换图片大小">${icon('ZoomIn',20)}</button><button data-close aria-label="关闭大图">${icon('X',21)}</button></div>
  <section></section>
</dialog>
<div class="toast" role="status"></div>
</body>
</html>`
}
articles.forEach((page,i)=>add((page.id==='home'?'':page.id+'/')+'index.html',render(page,i)))
for(const [path,data] of outputs) {
  mkdirSync(dirname(join(target,path)),{recursive:true})
  writeFileSync(join(target,path),data,{flag:'wx'})
}
console.log(articles.length+' chapters, '+outputs.size+' files in '+target)
