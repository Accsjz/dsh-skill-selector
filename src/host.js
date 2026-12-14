import { Remote,TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { renderSkillContent } from '@deepseek-ai/dsh-skill'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { contribution } from './rpc.mjs'
import { Policies,permits,provider,winners } from './policy.mjs'
import { ID } from './shared.mjs'

export default class SkillSelector extends TypertRemoteService {
  static inject=['agents','skills','tools','workingDirectory','sessionSkillCatalog','typert']
  rules=new Policies()
  bindings=new Map()
  blocked=new Map()
  constructor(ctx){
    super(ctx,'skillSelector')
    ctx.typert.register({package:ID,face:'host',schemas:[],model:{services:[],events:[],objects:[]},invocations:contribution.descriptors})
    ctx.on('agent/created',({agent})=>this.attach(agent))
    ctx.effect(()=>()=>{ for(const row of [...this.bindings.values()]) row.dispose() })
    for(const agent of ctx.agents.list()) this.attach(agent)
    ctx.tools.guard(exec=>{
      if(exec.name!=='skill'||!exec.agent) return
      const id=exec.agent.session.id
      const state=this.rules.states.get(id)
      const name=exec.arguments?.name
      if(!permits(state,name)){
        if(typeof name==='string'&&name.length<256){
          const recent=this.blocked.get(id)??[]
          this.blocked.set(id,[name,...recent.filter(n=>n!==name)].slice(0,10))
        }
        return '当前会话未授权此技能。请说明用途并等待用户在「技能」面板选择它。'
      }
    })
    ctx.on('agent/pre-step',(payload,next)=>this.prepare(payload,next),{prepend:true})
  }
  attach(agent){
    if(this.bindings.has(agent)) return
    const registry=agent.ctx.get('skills')
    if(!registry) return
    let handle
    const dispose=registry.registerProvider(control=>{
      handle=control
      control.signal.addEventListener('abort',()=>this.bindings.delete(agent),{once:true})
      return provider(registry,()=>this.rules.states.get(agent.session.id))
    })
    this.bindings.set(agent,{registry,dispose,handle})
  }
  async catalog(id){
    const agent=this.ctx.agents.get(id)
    let entries
    if(agent){
      this.attach(agent)
      const binding=this.bindings.get(agent)
      if(!binding) throw new Error('当前模式未启用技能')
      const cwd=this.ctx.workingDirectory.get(agent.session)
      entries=(await winners(binding.registry,{scope:agent,cwd})).filter(s=>s.invocation?.userInvocable!==false)
    }else{
      // A new desktop conversation may have a standing preset but no agent yet.
      entries=(await this.ctx.sessionSkillCatalog.list({sessionId:id},new AbortController().signal)).skills
    }
    return entries.map(s=>({name:s.name,description:s.description,whenToUse:s.whenToUse??'',source:s.source??''}))
      .sort((a,b)=>a.name.localeCompare(b.name))
  }
  @Remote('current')
  current(sessionId){return this.rules.get(sessionId)}
  @Remote('inspect')
  async inspect(sessionId){
    return {items:await this.catalog(sessionId),policy:this.rules.get(sessionId),
      blocked:this.blocked.get(sessionId)??[],pending:this.rules.pending.has(sessionId)}
  }
  @Remote('choose')
  async choose(sessionId,policy){
    const available=new Set((await this.catalog(sessionId)).map(s=>s.name))
    if(policy.names.some(n=>!available.has(n))) throw new Error('技能目录已变更，请重新选择')
    const agent=this.ctx.agents.get(sessionId)
    if(agent?.status==='running')throw new Error('当前任务正在执行，请结束后再更改技能')
    const value=this.rules.save(sessionId,policy)
    this.blocked.delete(sessionId)
    if(agent) this.bindings.get(agent)?.handle.invalidate()
    return value
  }
  async prepare({agent,messages,signal},next){
    const result=await next()
    if(result.kind==='reject'||!messages.some(m=>m.source?.kind==='user'))return result
    const id=agent.session.id
    const ticket=this.rules.pending.get(id)
    if(!ticket)return result
    const provided=new Set(result.messages.filter(m=>m.source?.kind==='skill-invocation').map(m=>m.source.name))
    const lookup={scope:agent,signal,cwd:await this.ctx.workingDirectory.ensure(agent,signal)}
    const extra=[]
    for(const name of ticket.names){
      if(provided.has(name))continue
      const skill=await this.bindings.get(agent)?.registry.get(name,lookup)
      if(!skill?.invocation?.userInvocable)throw new Error('所选技能无法加载：'+name)
      extra.push(createUserMessage({source:{kind:'skill-invocation',name,form:'instructions'},
        content:[{type:'text',text:renderSkillContent(skill)}]}))
    }
    signal.throwIfAborted()
    if(this.rules.pending.get(id)!==ticket)throw new Error('技能选择已变更，请重新发送')
    this.rules.pending.delete(id)
    return {...result,messages:[...result.messages,...extra]}
  }
}
