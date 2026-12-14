export const ID = 'dsh-skill-selector'
export const modes = { review: '推荐确认', manual: '固定所选', auto: '自动', off: '无技能' }
export const empty = () => ({mode:'review', names:[], revision:0})
export const validName = n => typeof n === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(n)
export function explicitNames(text) {
  return [...new Set([...text.matchAll(/(?:^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g)].map(m=>m[1]))]
}

// A local lexical ranker. Never send a draft or file contents to a recommendation API.
const aliases = [
  ['演示文稿|幻灯片|汇报材料|汇报PPT|pptx?', 'pptx?|presentations?|slides?'],
  ['表格|电子表|工作簿|excel|xlsx?', 'excel|xlsx?|spreadsheets?'],
  ['论文|文献|引用|参考文献','literature|citation|research-writing|paper'],
  ['统计|显著性|回归','statistics?|statistical|statsmodels'],
  ['实验数据|分析数据|数据分析|数据探索','data-analysis|eda'],
  ['绘图|画图|可视化|图表|折线图|柱状图','plot|matplotlib|seaborn|visualization'],
  ['排障|调试|修复故障|排查错误','debugging|triage'],
  ['日志|报错','logs?|triage'], ['带宽|吞吐量','bandwidth|throughput'],
  ['单元测试|测试用例','test|testing'], ['审查代码|代码审查|代码评审','code-audit|code-review'],
  ['润色|改写|文案','copy|rewrite|writing'], ['文档|word|docx','documents?|docx']
]
const normalized = s => s.normalize('NFKC').toLowerCase()
export function recommend(draft, items) {
  const text=normalized(draft.slice(0,12000))
  const explicit=new Set(explicitNames(draft))
  const tokens=new Set(text.match(/[a-z][a-z0-9]+/g) || [])
  const grams=new Set()
  for(const [part] of text.matchAll(/[\p{Script=Han}]+/gu)) {
    for(let i=1;i<part.length;i++) grams.add(part.slice(i-1,i+1))
  }
  const concepts=aliases.flatMap(([pattern,target])=>{
    const hit=text.match(new RegExp(pattern,'i'))
    return hit?[[hit[0],new RegExp('(?:^|-)('+target+')(?:$|-)')]]:[]
  })
  return items.map(item=>{
    const {name}=item
    const reasons=new Set()
    let score=0
    if(explicit.has(name))return {...item,score:1000,reason:'已在草稿中指定'}
    if(name.length>=4 && text.includes(name)){ score+=20; reasons.add(name) }
    const meta=normalized((item.description+' '+(item.whenToUse||'')).slice(0,1400))
    for(const [word,pattern] of concepts) if(pattern.test(name)){score+=9;reasons.add(word)}
    for(const token of name.split('-')) if(tokens.has(token)){score+=6;reasons.add(token)}
    for(const token of tokens) if(token.length>=3 && meta.includes(token)){score+=1;reasons.add(token)}
    let hits=0
    for(const word of grams) if(meta.includes(word) && !/^(可以|使用|需要|任务|一下|帮我|这个|进行|一个|相关|工作|文件|内容|处理|如何|用户|生成)$/.test(word)) {
      hits++
      if(![...reasons].some(r=>r.includes(word)||r.startsWith(word[1])||r.endsWith(word[0])))reasons.add(word)
      if(hits===6) break
    }
    score+=hits*2
    return {...item,score,reason:[...reasons].slice(0,3).join(' · ')}
  }).filter(x=>x.score>=4).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)).slice(0,6)
}
export function filtered(items,query) {
  const words=normalized(query).trim().split(/\s+/)
  return items.filter(s=>{const label=normalized([s.name,s.description,s.whenToUse,s.source].join(' '));return words.every(w=>label.includes(w))})
}
