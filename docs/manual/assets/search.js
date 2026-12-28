// Search the local manual only. Rarer pairs distinguish related Chinese topics.
// The same code runs in the offline bundle, where no index requests are available.
function manualSearch(pages) {
  const lower = text => text.normalize('NFKC').toLowerCase()
  const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'word'}):null
  const defaults = ['start','tour','library','setup','admin','faq']
  const entries = pages.map(page => {
    const fields = [page.title, page.terms, page.description, page.id].map(lower)
    const parts = page.parts.map(pair => pair.map(lower))
    return {page, fields, parts, corpus: [...fields,...parts.flat()].join(' ')}
  })
  function keywords(term) {
    const clean=term.replace(/请问|怎么办|怎么|如何|怎样|为什么|能不能|可不可以|有没有|哪里|什么|我的|我想|一个|刚才|可以|是不是|应该|一直|还是|时候|需要|能否|不到|不了/g,' ')
    const words=new Set()
    for(const run of clean.match(/[\p{Script=Han}]+|[a-z0-9]+/gu)||[]){
      if(/^[a-z0-9]/.test(run)){
        if(run.length>1)words.add(run)
        continue
      }
      for(let i=0;i+1<run.length;i++){
        const pair=run.slice(i,i+2)
        if(!/[的了个把我在这那有]/.test(pair))words.add(pair)
      }
    }
    return [...words].map(word=>{
      const count=entries.filter(e=>e.corpus.includes(word)).length
      return {word, count, weight:Math.log(1+entries.length/Math.max(count,1))}
    })
  }

  return function search(value) {
    const term=lower(value).trim().slice(0,100)
    if(!term) return defaults.map(id=>({page:pages.find(p=>p.id===id),step:0}))
    const words=keywords(term)
    function rank(text,exact,partial) {
      let result=text.includes(term)?exact:0
      for(const {word,weight} of words){
        if(text.includes(word)) result+=weight*partial
      }
      return result
    }
    // Do not suggest an unrelated chapter for an isolated generic phrase.
    let specific=[]
    if(words.length>=4 && segmenter && words.some(w=>!w.count)){
      const segments=Array.from(segmenter.segment(term),s=>s.segment).filter(s=>s.length>1)
      specific=segments.filter(s=>!/^(推荐|入门|说明|常用|操作|使用|问题|功能|人员|帮助|介绍|需要|查看|为什么|怎么|如何)$/.test(s))
    }
    const hits=[]
    for(const {page,fields:[title,terms,summary,id],parts,corpus} of entries){
      if(specific.length>=2&&!specific.some(s=>corpus.includes(s))&&!corpus.includes(term))continue
      const primary=rank(title,60,6)+rank(terms,32,5)+rank(summary,14,2)+(id===term?130:0)
      let step=0,best=0
      parts.forEach(([heading,body],i)=>{
        const score=rank(heading,28,4)+rank(body,9,1.4)
        if(score>best){best=score;step=i}
      })
      const score=primary+best
      if(score>=6)hits.push({page,score,step:primary>=60||!best?0:step})
    }
    hits.sort((a,b)=>b.score-a.score)
    return hits.filter(r=>r.score>=Math.min(hits[0].score*.18,8))
  }
}
