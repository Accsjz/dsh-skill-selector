import {empty,validName,modes,ID} from './shared.mjs'

export function permits(state,name){
  return !state || state.mode==='auto' || (state.mode!=='off' && state.names.includes(name))
}
export class Policies {
  states=new Map()
  pending=new Map()
  get(id){return this.states.get(id)??empty()}
  save(id,input){
    const old=this.get(id)
    if(old.revision!==input.revision) throw new Error('其他窗口已调整技能，请重新打开面板')
    if(!Object.hasOwn(modes,input.mode)||!Array.isArray(input.names)||!input.names.every(validName))
      throw new Error('无效的技能配置')
    const names=['auto','off'].includes(input.mode)?[]:[...new Set(input.names)]
    const next={mode:input.mode,names,revision:old.revision+1}
    this.states.set(id,next)
    if(names.length) this.pending.set(id,next)
    else this.pending.delete(id)
    return next
  }
}

// Read the real winners in the same layer order as DSH 0.2.2. Exclude this
// provider while enumerating, so a hidden item can be re-enabled without
// invalidating another session or walking unrelated agents' layers.
export async function winners(registry,options){
  const layers=registry.layers
  if(!layers?.chainLayers || !registry.collectLayer) throw new Error('DSH 技能注册表版本不兼容')
  const result=new Map()
  for(const layer of [layers.global,...layers.chainLayers(options.scope)]){
    const providers=new Map([...layer.providers.values()].filter(e=>e.provider.name!==ID).map(e=>[e.provider.name,e]))
    const {entries}=await registry.collectLayer({runtime:layer.runtime,providers},options)
    for(const {candidate} of entries) result.set(candidate.name,candidate)
  }
  return [...result.values()]
}
export function provider(registry,read){
  return {name:ID,async list(options){
    const state=read()
    if(!state||state.mode==='auto')return []
    const real=await winners(registry,options)
    return real.filter(s=>!permits(state,s.name)).map(s=>({
      name:s.name,description:s.description,source:ID,provider:ID,rank:-1000,
      invocation:{modelInvocable:false,userInvocable:false}
    }))
  },async get(){return undefined}}
}
