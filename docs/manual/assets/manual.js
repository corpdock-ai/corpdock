(() => {
  'use strict'
  const $ = (selector,root=document) => root.querySelector(selector)
  const all = (selector,root=document) => [...root.querySelectorAll(selector)]
  const body = document.body
  const base = body.dataset.base
  const directory = $('#directory')
  const menu = $('.menu')
  const current = $('[aria-current]', directory)
  const drawer = matchMedia('(max-width:940px)')
  const key = 'corpdock:manual:directory'
  function showActive(){
    const {top,bottom}=current.getBoundingClientRect()
    if(top < directory.getBoundingClientRect().top+12 || bottom > innerHeight-18) {
      directory.scrollTop += top - innerHeight*.38
    }
  }
  try {directory.scrollTop=Number(sessionStorage.getItem(key))||0} catch {}
  showActive()
  addEventListener('pagehide',()=>{
    try {sessionStorage.setItem(key,String(directory.scrollTop))} catch {}
  })
  function toggleMenu(open){
    body.classList.toggle('menu-open',open)
    menu.setAttribute('aria-expanded',String(open))
    $('main').inert=open
    if(open){
      showActive()
      current.focus({preventScroll:true})
    }else if(drawer.matches) menu.focus()
  }
  menu.onclick=()=>toggleMenu(!body.classList.contains('menu-open'))
  $('.veil').onclick=()=>toggleMenu(false)
  drawer.addEventListener('change',()=>toggleMenu(false))

  const headings=all('article h2')
  const toc=all('aside nav a')
  const updateToc=()=>{
    let index=0
    headings.forEach((heading,i)=>{if(heading.getBoundingClientRect().top<110)index=i})
    if(scrollY>0 && Math.ceil(scrollY+innerHeight)>=document.documentElement.scrollHeight-1)index=headings.length-1
    toc.forEach((link,i)=>{
      link.classList.toggle('here',i===index)
      if(i===index)link.setAttribute('aria-current','location')
      else link.removeAttribute('aria-current')
    })
  }
  addEventListener('scroll', updateToc, {passive:true})
  addEventListener('resize',updateToc)
  updateToc()

  let timeout
  function notice(msg){
    $('.toast').textContent=msg
    clearTimeout(timeout)
    timeout=setTimeout(()=>$('.toast').textContent='',2400)
  }
  async function copy(value,success){
    try {
      await navigator.clipboard.writeText(value)
      notice(success)
    } catch {
      window.prompt('请选中文字并复制',value)
    }
  }
  all('[data-copy]').forEach(button=>{
    button.onclick=()=>copy($('p',button.closest('.prompt')).textContent,'已复制，可以粘贴到对话里')
  })
  $('[data-link]').onclick=()=>{
    const section=document.getElementById(location.hash.slice(1))
    const hash=section?.querySelector('a.permalink')?.hash||location.hash
    const url=location.protocol==='file:'?'https://corpdock.43-153-62-27.sslip.io:80/docs/'+(body.dataset.page==='home'?'':body.dataset.page+'/')+hash:location.href.split('#')[0]+hash
    copy(url,location.hash?'已复制本节链接':'已复制本页链接')
  }
  $('[data-print]').onclick=()=>window.print()
  all('.quiz').forEach(box=>{
    const choices=all('.choices button',box)
    choices.forEach((button,index)=>button.onclick=()=>{
      const correct=index===Number(box.dataset.answer)
      choices.forEach(el=>el.classList.remove('right','wrong'))
      button.classList.add(correct?'right':'wrong')
      $('[role=status]',box).textContent=correct?'答对了。'+$('details p',box).textContent.slice(4):'再看看上面的原文，或展开解析。'
    })
  })

  // Print the answer even when the reader hasn't opened it. Keep the screen state.
  let restoreClosed=[]
  addEventListener('beforeprint',()=>{
    restoreClosed=all('.quiz details:not([open])')
    restoreClosed.forEach(el=>el.open=true)
    all('figure img').forEach(el=>el.loading='eager')
  })
  addEventListener('afterprint',()=>{
    restoreClosed.forEach(el=>el.open=false)
    restoreClosed=[]
  })

  const viewer=$('.viewer')
  const photo=new Image()
  $('section',viewer).append(photo)
  function enlarge(){
    const large=viewer.classList.toggle('large')
    $('[data-size]').setAttribute('aria-pressed',String(large))
    if(!large)$('section',viewer).scrollTo(0,0)
  }
  photo.onclick=enlarge
  $('[data-size]').onclick=enlarge
  all('[data-zoom]').forEach(a=>a.onclick=e=>{
    if(e.metaKey||e.ctrlKey||e.shiftKey||!viewer.showModal)return
    e.preventDefault()
    photo.src=a.href
    photo.alt=$('img',a).alt
    $('strong',viewer).textContent=photo.alt
    viewer.classList.remove('large')
    $('[data-size]').setAttribute('aria-pressed','false')
    viewer.showModal()
  })
  all('dialog').forEach(dialog=>{
    $('[data-close]',dialog).onclick=()=>dialog.close()
    dialog.addEventListener('click',event=>{
      if(event.target!==dialog)return
      const r=dialog.getBoundingClientRect()
      if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close()
    })
  })

  const input=$('#query')
  const list=$('#results')
  const finder=$('.finder')
  const pages=window.manualPages
  const search=manualSearch(pages)
  let selected=0
  function select(index){
    const rows=all('a',list)
    if(!rows.length)return
    selected=(index+rows.length)%rows.length
    rows.forEach((row,i)=>row.setAttribute('aria-selected',String(i===selected)))
    input.setAttribute('aria-activedescendant',rows[selected].id)
    rows[selected].scrollIntoView({block:'nearest'})
  }
  function label(text,term,tag){
    const el=document.createElement(tag)
    const i=text.toLowerCase().indexOf(term)
    if(!term||i<0)el.textContent=text
    else{
      const mark=document.createElement('mark')
      mark.textContent=text.slice(i,i+term.length)
      el.append(text.slice(0,i),mark,text.slice(i+term.length))
    }
    return el
  }
  function results(){
    const term=input.value.trim().toLowerCase()
    const hits=search(term)
    $('[data-clear]').hidden=!input.value
    $('.resultLabel').textContent=!term?'常用章节':hits.length?'找到 '+hits.length+' 篇相关内容':'没找到相关内容。可以缩短问题，或试试下列关键词。'
    const suggestions=$('.suggestions')
    suggestions.hidden=hits.length>0
    list.replaceChildren()
    input.removeAttribute('aria-activedescendant')
    hits.forEach(({page,step},i)=>{
      const a=document.createElement('a')
      a.id='hit-'+i
      a.role='option'
      a.tabIndex=-1
      a.href=base+page.href+(step?'#'+page.anchors[step-1]:'')
      const title=page.title+(step?' · '+page.parts[step][0]:'')
      const fragment=page.parts[step][1]
      const match=fragment.toLowerCase().indexOf(term)
      let description=page.description
      if(term&&step&&match>=0){
        const from=Math.max(0,match-13)
        const to=match+term.length+24
        description=(from?'…':'')+fragment.slice(from,to)+(to<fragment.length?'…':'')
      }
      a.append(label(title,term,'strong'),label(page.group+' / '+description,term,'small'))
      a.onclick=()=>finder.close()
      list.append(a)
    })
    list.scrollTop=0
    select(0)
  }
  all('.suggestions button').forEach(button=>button.onclick=()=>{
    input.value=button.textContent
    input.focus()
    results()
  })
  $('[data-clear]').onclick=()=>{
    input.value=''
    input.focus()
    results()
  }
  input.addEventListener('input',e=>{if(!e.isComposing)results()})
  input.addEventListener('compositionend',results)
  input.addEventListener('keydown',e=>{
    if(e.isComposing)return
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      select(selected+(e.key==='ArrowDown'?1:-1))
    }
    if(e.key==='Enter' && list.children[selected]){
      e.preventDefault()
      list.children[selected].click()
    }
  })
  function openSearch(){
    if(viewer.open)viewer.close()
    if(body.classList.contains('menu-open'))toggleMenu(false)
    if(!finder.open)finder.showModal()
    input.focus()
    input.select()
    results()
  }
  $('.search').onclick=openSearch
  if(/Mac|iPhone|iPad/.test(navigator.platform))$('kbd').textContent='⌘ K'
  document.addEventListener('keydown',event=>{
    if(event.isComposing)return
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
      event.preventDefault()
      openSearch()
    }
    if(event.key==='Escape'&&body.classList.contains('menu-open'))toggleMenu(false)
  })
})()
