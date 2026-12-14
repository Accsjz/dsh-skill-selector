import test from 'node:test'
import assert from 'node:assert/strict'
import {Policies,permits,provider,winners} from '../src/policy.mjs'
import {filtered,recommend,explicitNames,ID} from '../src/shared.mjs'
import {intercept} from '../src/intercept.mjs'
import {contribution} from '../src/rpc.mjs'
import Service from '../lib/index.js'

const skills=[{name:'data-analysis',description:'分析实验结果'},{name:'presentations',description:'演示文稿'},
  {name:'rdma-bandwidth',description:'检查网络带宽',source:'project'}]
test('中英文混合检索，推荐最多六项，普通问候不猜测',()=>{
  assert.deepEqual(filtered(skills,'带宽 RDMA project'),[skills[2]])
  assert.deepEqual(recommend('你好',skills),[])
  assert.deepEqual(recommend('分析实验数据并做PPT',skills).map(x=>x.name),['data-analysis','presentations'])
  assert.equal(recommend('PPT',Array.from({length:250},(_,i)=>({name:'ppt-'+i,description:'PPT'}))).length,6)
})
test('仅识别 DSH 原生的显式技能手势，不把路径当技能',()=>{
  assert.deepEqual(explicitNames('/one /two-x /one x/a /path/foo'),['one','two-x'])
  assert.equal(recommend('/presentations',skills)[0].reason,'已在草稿中指定')
})
test('空列表关闭全部，白名单以会话隔离，自动模式恢复',()=>{
  const p=new Policies()
  assert.ok(permits(undefined,'anything'))
  for(const mode of ['review','manual','off']){
    assert.equal(permits(p.save(mode,{revision:0,mode,names:[]}),'x'),false)
  }
  const current=p.save('a',{mode:'manual',names:['x','x'],revision:0})
  assert.deepEqual(current.names,['x'])
  assert.ok(permits(current,'x'))
  assert.ok(!permits(current,'y'))
  assert.ok(!permits(p.get('review'),'x'))
  assert.ok(permits(p.save('a',{mode:'auto',names:['x'],revision:1}),'y'))
  assert.equal(p.pending.size,0)
})
test('旧窗口的保存和不合法名称不能覆盖新配置',()=>{
  const p=new Policies()
  p.save('a',{revision:0,mode:'off',names:[]})
  assert.throws(()=>p.save('a',{revision:0,mode:'auto',names:[]}),/其他窗口/)
  assert.throws(()=>p.save('a',{revision:1,mode:'manual',names:['../x']}))
  assert.equal(p.get('a').mode,'off')
})
test('只枚举当前作用域，保留重名优先级且不会递归进入自己',async()=>{
  const layer=(items)=>({runtime:new Map(items.map(s=>[s.name,s])),providers:new Map([[ID,{provider:{name:ID}}]])})
  const registry={layers:{global:layer(skills),chainLayers:scope=>[layer([{...skills[0],source:scope}])]},
    async collectLayer(l){assert.equal(l.providers.size,0);return {entries:[...l.runtime.values()].map(candidate=>({candidate}))}}}
  assert.equal((await winners(registry,{scope:'B'}))[0].source,'B')
  const p=provider(registry,()=>({mode:'review',names:['data-analysis']}))
  const hidden=await p.list({scope:'A'})
  assert.equal(hidden.length,2)
  for(const skill of hidden)assert.deepEqual(skill.invocation,{userInvocable:false,modelInvocable:false})
  assert.equal(await p.get(),undefined)
})
function fixture(){
  const s={phase:'plain',draft:'你好',draftRev:1,attachmentIds:['a']}
  const submitted=[],attempts=[]
  const host={state:{getSnapshot:()=>s},submit(...args){assert.equal(this,host);submitted.push(args)}}
  const original=host.submit
  const dispose=intercept(host,a=>attempts.push(a))
  return {s,submitted,attempts,host,original,dispose}
}
test('回车与点击都先确认，保留投递方式、草稿和附件，不能重放',()=>{
  const {host,submitted,attempts,s}=fixture()
  host.submit('queue','enter');host.submit('steer','click')
  assert.deepEqual(submitted,[])
  attempts[1].send()
  assert.deepEqual(submitted,[['steer','click']])
  assert.throws(()=>attempts[1].send())
  assert.deepEqual(s.attachmentIds,['a'])
})
test('草稿更新、附件变化和切换会话后，旧确认失效',()=>{
  for(const mutate of [f=>f.s.draftRev++,f=>f.s.attachmentIds.push('b'),f=>f.dispose()]){
    const f=fixture();f.host.submit();mutate(f)
    assert.throws(()=>f.attempts[0].send())
    assert.equal(f.submitted.length,0)
  }
})
test('原生已认领命令直接提交，卸载后恢复宿主方法',()=>{
  const f=fixture();f.s.phase='claimed';f.host.submit()
  assert.equal(f.submitted.length,1)
  f.dispose();assert.equal(f.host.submit,f.original)
})
test('RPC 声明包含真实的传输校验器',()=>{
  for(const d of contribution.descriptors){
    assert.equal(typeof Service.prototype[d.method],'function')
    assert.ok(d.parameters[0].codec.create().safeParse('session-a').success)
    assert.ok(!d.parameters[0].codec.create().safeParse('').success)
  }
  assert.ok(!contribution.descriptors.find(d=>d.method==='choose').parameters[1].codec.create().safeParse({mode:'all'}).success)
})
