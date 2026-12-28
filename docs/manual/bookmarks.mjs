// Freeze the numeric links in the two published editions. Index 0 is #step-1.
// The first target is where the module edition landed. Older links can share
// that number. In this case offer the old destination only on numeric visits.
const bookmarks={
  home:[
    ['workspace','examples-guide','想先做哪件事？'],
    ['build','tour','认识工作台'],
    ['administration','tour#sources','资料该放在哪里？'],
    ['start','start','第一次体验']
  ],
  tour:[
    ['modules','#navigation','左边找入口，中间做事'],
    ['navigation','#sources','三个资料入口'],
    ['sources','#reuse','重复做的事交给谁？'],
    ['automation','#admin','管理菜单在哪里？'],
    ['reuse'],['admin']
  ],
  history:[['global'],['within'],['organize','#missing','找不到昨天的记录'],['missing']],
  files:[['find'],['preview'],['analyze'],['filters','#missing','列表里没有文件'],['missing']],
  library:[
    ['choose'],
    ['create','#originals','找到要读的原件'],
    ['originals','#versions','看清原文和版本'],
    ['versions','#evidence','回答没有依据怎么办？'],
    ['retrieval'],['evidence']
  ],
  wiki:[
    ['read'],
    ['space','#write','建一个好维护的页面'],
    ['write','#revisions','和同事一起修订'],
    ['revisions']
  ],
  setup:[['create'],['instructions'],['audience','#verify','上线前试三个问题'],['verify']],
  schedule:[
    ['settings','#trial','先做一次手动试跑'],
    ['trial','#delivery','检查结果和送达情况'],
    ['delivery','#daily','在正式工作区安排日报'],
    ['daily','#missing','同事没收到怎么办？'],
    ['missing']
  ],
  toolbox:[
    ['modules','#choose','我应该打开哪一项？'],
    ['choose','#example','用报销助手举例'],
    ['example','#scope','使用前先确认范围'],
    ['scope']
  ],
  usage:[
    ['balance','#trial','体验还剩几次？'],
    ['allowance'],
    ['model','dashboard','团队使用情况在哪里？'],
    ['trial','audit','一次任务有疑问怎么查？']
  ]
}

export function sectionLink(page, raw, position){
  const parts=/^(.+) \{#([a-z][a-z-]*)\}$/.exec(raw)
  const entries=bookmarks[page]
  if(!entries&&!parts)return {text:raw,id:'step-'+position}
  if(!parts)throw Error('Expected a named heading in '+page+': '+raw)
  const [,text,id]=parts
  const i=entries?.findIndex(([key])=>key===id)??-1
  if(i<0)return {text,id}
  const [,target,label]=entries[i]
  return {text,id,alias:'step-'+(i+1),target,label}
}
