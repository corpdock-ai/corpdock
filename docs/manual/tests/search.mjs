// Match common workplace questions, including paraphrases and unrelated queries.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const root=join(process.argv[2],'assets')
const files=readdirSync(root)
const load=re=>readFileSync(join(root,files.find(file=>re.test(file))),'utf8')
const sandbox={window:{}}
runInNewContext(load(/^index-.*\.js$/),sandbox,{timeout:1000})
const source=readFileSync(new URL('../assets/search.js',import.meta.url),'utf8')
assert(load(/^manual-.*\.js$/).startsWith(source))
runInNewContext(source,sandbox,{timeout:1000})
const pages=sandbox.window.manualPages
const query=sandbox.manualSearch(pages)

test('Every chapter can be found by its exact title',()=>{
  for(const page of pages)assert.equal(query(page.title)[0].page.id,page.id,page.title)
})
test('Typing and clearing a query restores the tips',()=>{
  assert.equal(query('  ')[0].page.id,'start')
  assert.equal(query('xxxyyyzzz').length,0)
  assert.equal(query('')[0].page.id,'start')
})
test('Every section result maps to a real section',()=>{
  for(const page of pages){
    for(const [title] of page.parts.slice(1)){
      const matches=query(title)
      assert(matches.some(r=>r.page.id===page.id),title)
      for(const match of matches)assert(match.page.parts[match.step])
    }
  }
})
const cases=[
  ['北京住酒店','expenses'],['换行','shortcuts'],['上传失败','upload'],
  ['工作总结','commands'],['销售增长','sales'],['AI 用量','usage'],
  ['同事打不开知识库','access'],['怎么给助手指定文件','ask'],
  ['海棠会议室','practice'],['申请更多次数','trial'],['谁组织评审','meeting'],
  ['存团队文档','save'],['历史对话','history'],['常用指令','commands'],
  ['任务没有收到','schedule'],['怎么打印对话','share'],['会议室能坐几个人','practice'],
  ['哪里看我的积分','usage'],['回答没有依据','library'],['外部连接','connectors'],
  ['创建助手','setup'],['怎么和同事一起编辑','wiki'],['下载手册','home'],
  ['全局搜索','history'],['ｗＩＫＩ','wiki'],
  ['工作台顶部公告','general'],['默认首页','general'],['审批收件箱','approvals'],
  ['部门策略','models'],['扫描件','parser'],['表白名单','datasources'],
  ['会议纪要','meeting'],['网页嵌入','channels'],['批量调额','usage'],
  ['档案存储位置','storage'],['后台任务','notifications'],['管理后台','admin'],['APPlicationzzz',null],
  ['露营地点推荐',null],['量子物理入门考试',null]
]
for(const [term,id] of cases) test('Search '+term,()=>assert.equal(query(term)[0]?.page.id||null,id))
