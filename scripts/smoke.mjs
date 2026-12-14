// Live DSH and Chromium, isolated profile and loopback-only synthetic model.
import fs from 'node:fs/promises'
import path from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import http from 'node:http'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const root=process.cwd()
const scratch=path.join(root,'.tmp')
await fs.mkdir(scratch,{recursive:true})
const home=await fs.mkdtemp(path.join(scratch,'smoke-'))
const profile=path.join(home,'profiles/web')
const cliBin=path.resolve('node_modules/@deepseek-ai/dsh/lib/bin.js')
const env={...process.env,DSH_HOME:home,DSH_AGENTS_HOME:path.join(home,'agents'),DSS_TEST_KEY:'local-only',DSH_TELEMETRY_DISABLED:'1'}
if(process.env.DSS_ARCHIVE){
  const result=spawnSync(process.execPath,[cliBin,'plugin','--profile','web','add',path.resolve(process.env.DSS_ARCHIVE),'--offline','--ignore-scripts'],{env,cwd:home,encoding:'utf8',windowsHide:true})
  assert.equal(result.status,0,result.stderr)
  const profileInfo=JSON.parse(await fs.readFile(path.join(profile,'package.json'),'utf8'))
  assert.ok(profileInfo.dsh.profile.bundles.includes('dsh-skill-selector'))
}else{
  const pkg=path.join(profile,'node_modules/dsh-skill-selector')
  await fs.mkdir(pkg,{recursive:true})
  for(const file of ['lib','package.json','cordis.patch.yml'])await fs.cp(file,path.join(pkg,file),{recursive:true})
}
await fs.mkdir(path.join(home,'skills'))
await fs.mkdir(path.join(home,'agents/skills'),{recursive:true})
const put=(file,text)=>fs.writeFile(path.join(home,file),text)
for(let i=0;i<220;i++){
  const name='office-sample-'+String(i).padStart(3,'0')
  await put('skills/'+name+'.md','---\nname: '+name+'\ndescription: 文档排版示例 '+i+'\n---\nExample')
}
for(const [name,desc,text] of [
  ['demo-data-analysis','分析实验数据，统计不同批次的实验结果','DEMO_ONLY_A'],
  ['demo-slides','根据实验结果制作演示文稿与汇报用幻灯片','DEMO_ONLY_B'],
  ['demo-plot','绘制折线图、柱状图与散点图，比较数据变化','DEMO_ONLY_C']
])await put('skills/'+name+'.md','---\nname: '+name+'\ndescription: '+desc+'\n---\n'+text)
const requests=[]
const fixture=http.createServer(async(req,res)=>{
  let body=''
  for await(const part of req)body+=part
  const obj=JSON.parse(body)
  const text=JSON.stringify(obj.messages)
  const main=obj.tools?.some(t=>t.function.name==='skill')
  if(main)requests.push(obj.messages)
  const forced=main&&text.includes('DEMO_ONLY_A')&&!text.includes('probe-deny')
  const chunks=forced?[[{role:'assistant',tool_calls:[{index:0,id:'probe-deny',type:'function',function:{name:'skill',arguments:JSON.stringify({name:'demo-slides'})}}]},null],[{},'tool_calls']]:[[{role:'assistant',content:'Local success'},null],[{},'stop']]
  res.writeHead(200,{'content-type':'text/event-stream'})
  for(const [delta,finish_reason] of chunks)res.write('data: '+JSON.stringify({id:'local',model:obj.model,object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),choices:[{index:0,delta,finish_reason}]})+'\n\n')
  res.end('data: [DONE]\n\n')
}).listen(0,'127.0.0.1')
await once(fixture,'listening')
if(!process.env.DSS_ARCHIVE)await put('profiles/web/package.json',JSON.stringify({name:'dsh-profile-web',private:true,dependencies:{'dsh-skill-selector':'0.1.0'},dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','dsh-skill-selector']}}}))
await put('profiles/web/cordis.yml','[]\n')
await put('profiles/web/cordis.patch.yml',`- id: llm-pi-ai
  config:
    providers:
      local-fixture:
        displayName: Local Fixture
        apiKeyEnv: DSS_TEST_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${fixture.address().port}/v1
        models:
          - id: selector-test
            name: Selector test
            contextWindow: 128000
- id: agent-default-model
  config:
    provider: local-fixture
    model: selector-test
`)
const cli=spawn(process.execPath,[cliBin,'web','--host','127.0.0.1','--port','0','--no-open'],{
  cwd:home,windowsHide:true,env
})
let logs='',browser,page
for(const stream of [cli.stdout,cli.stderr])stream.on('data',c=>logs+=c)
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
try{
  for(let i=0;i<200&&!logs.includes('?token=')&&cli.exitCode===null;i++)await wait(120)
  const url=logs.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/)?.[0]
  assert.ok(url,'Web host did not start')
  browser=await chromium.launch({executablePath:process.env.DSS_CHROMIUM||undefined})
  page=await browser.newPage({locale:'zh-CN',viewport:{width:1220,height:850}})
  page.setDefaultTimeout(7500)
  page.on('pageerror',err=>console.error(err.message))
  await page.goto(url)
  const click=t=>page.getByText(t,{exact:true}).last().click()
  await click('继续')
  const input=page.locator('[contenteditable=true]').last()
  await page.locator('.dss-launch').waitFor()
  if(await page.getByText('请选择模型',{exact:true}).count()){await click('请选择模型');await click('Selector test')}
  const text='分析实验数据，绘制折线图并制作汇报材料'
  await input.fill(text)
  await input.press('Enter')
  await page.locator('.dss-dialog').waitFor()
  assert.equal(requests.length,0)
  assert.ok(await page.locator('.dss-row').count()>=223)
  await page.getByLabel('搜索技能').fill('sample-197')
  assert.equal(await page.locator('.dss-row').count(),1)
  await click('取消')
  assert.equal(await input.innerText(),text)
  await page.getByRole('button',{name:'发送消息',exact:true}).click()
  await click('demo-data-analysis')
  await click('demo-plot')
  await click('＋ 存为分组')
  await page.getByLabel('组名').fill('实验分析')
  await click('保存组')
  await click('清空选择')
  await click('＋ 实验分析 · 2')
  assert.equal(await page.locator('.dss-row input:checked').count(),2)
  await page.screenshot({path:path.join(scratch,'preview.png')})
  await click('demo-plot')
  assert.equal(requests.length,0)
  await click('确认并发送')
  await page.getByText('Local success',{exact:true}).last().waitFor()
  await wait(800)
  assert.match(JSON.stringify(requests[0]),/DEMO_ONLY_A/)
  assert.doesNotMatch(JSON.stringify(requests[0]),/demo-slides|DEMO_ONLY_B|DEMO_ONLY_C/)
  assert.match(JSON.stringify(requests[1]),/未授权此技能/)
  assert.doesNotMatch(JSON.stringify(requests[1]),/DEMO_ONLY_B/)
  console.log('PASS Enter, cancel, draft, Send, groups, explicit load, catalog exclusion and blocked tool request')
  await input.fill('切换为另一项任务')
  await input.press('Enter')
  await page.getByText('上次请求被拦截',{exact:true}).waitFor()
  assert.equal(await page.locator('.dss-row input:checked').count(),0)
  await click('demo-slides')
  await click('确认并发送')
  await wait(1500)
  assert.match(JSON.stringify(requests.at(-1)),/DEMO_ONLY_B/)
  console.log('PASS live session re-selection and denied-request hint')
  await page.keyboard.press('Control+Alt+n')
  await wait(550)
  await input.fill('空选择测试')
  await input.press('Enter')
  await click('不使用技能并发送')
  await wait(1600)
  const last=JSON.stringify(requests.at(-1))
  assert.match(last,/空选择测试/)
  assert.doesNotMatch(last,/DEMO_ONLY|demo-slides|demo-data-analysis|demo-plot/)
  console.log('PASS new session isolation and empty whitelist')
  const change=async (mode,name)=>{
    await page.locator('.dss-launch').click()
    await click(mode)
    if(name)await click(name)
    await click('应用到会话')
    await page.locator('.dss-dialog').waitFor({state:'hidden'})
  }
  const submit=async text=>{
    await input.fill(text)
    await input.press('Enter')
    await wait(1500)
    assert.equal(await page.locator('.dss-dialog').count(),0)
    const latest=JSON.stringify(requests.at(-1))
    assert.ok(latest.includes(text))
    return latest
  }
  await change('无技能')
  assert.doesNotMatch(await submit('停用测试'),/demo-plot|DEMO_ONLY/)
  await change('固定所选','demo-plot')
  assert.match(await submit('固定范围测试'),/DEMO_ONLY_C/)
  assert.equal((await submit('继续使用')).split('DEMO_ONLY_C').length,2)
  await change('自动')
  assert.match(await submit('自动模式测试'),/demo-slides/)
  console.log('PASS 220+ items, search, off, fixed, follow-up and restore auto')
} catch(e){
  console.error(logs.replace(/token=\S+/g,'token=***').slice(-1000))
  if(page){console.error((await page.locator('body').innerText()).slice(-550));await page.screenshot({path:path.join(scratch,'failure.png')})}
  throw e
} finally{
  await browser?.close()
  if(cli.exitCode===null){cli.kill();await Promise.race([once(cli,'exit'),wait(2500)])}
  fixture.close()
  fixture.closeAllConnections()
  await fs.rm(home,{force:true,recursive:true,maxRetries:4,retryDelay:300})
}
