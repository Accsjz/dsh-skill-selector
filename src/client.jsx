import React,{useState,useRef,useMemo,useLayoutEffect} from 'react'
import {createPortal} from 'react-dom'
import {contribution,unwrap} from './rpc.mjs'
import {ID,modes,empty,explicitNames,recommend,filtered,validName} from './shared.mjs'
import {intercept} from './intercept.mjs'

const hints={
  review:'每次发送前确认，仅加载并允许本次勾选的技能。上轮已加载的正文仍在历史中。',
  manual:'下次发送时加载所选技能，后续消息沿用此范围。',
  auto:'由 DSH 自行判断并调用技能，不再弹出确认。',
  off:'关闭本会话的技能目录与技能调用，保留已经发送的历史。'
}
const groupsKey=ID+'.groups.v1'
function readGroups(){
  try{
    const data=JSON.parse(localStorage.getItem(groupsKey)||'[]')
    return data.filter(g=>typeof g.label==='string'&&Array.isArray(g.names)&&g.names.every(validName))
  }catch{return []}
}
function Icon(){
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M4 7h3m5 0h8M4 17h8m5 0h3"/><circle cx="9.5" cy="7" r="2.5"/><circle cx="14.5" cy="17" r="2.5"/>
  </svg>
}
function Panel({data,close,save}){
  const {policy,items,text,send}=data
  const [mode,setMode]=useState(policy.mode)
  const catalog=useMemo(()=>new Set(items.map(s=>s.name)),[items])
  const carry=send&&policy.mode==='review'&&!data.pending?[]:policy.names
  const [names,setNames]=useState(()=>new Set([...carry,...explicitNames(text)].filter(n=>catalog.has(n))))
  const [query,setQuery]=useState('')
  const [view,setView]=useState('all')
  const [groups,setGroups]=useState(readGroups)
  const [label,setLabel]=useState(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const dialog=useRef(null)
  const saving=useRef(false)
  useLayoutEffect(()=>{
    const el=dialog.current
    el.showModal()
    el.querySelector('input[type=search]')?.focus()
    return ()=>el.close()
  },[])
  const ranked=useMemo(()=>{
    const blocked=items.filter(s=>data.blocked.includes(s.name)).map(s=>({...s,reason:'上次请求被拦截'}))
    return [...blocked,...recommend(text,items).filter(s=>!data.blocked.includes(s.name))]
  },[text,items,data.blocked])
  const matches=useMemo(()=>new Map(ranked.map(x=>[x.name,x.reason])),[ranked])
  const active=!data.queued&&(mode==='review'||mode==='manual')
  const visible=useMemo(()=>{
    const sorted=view==='selected'?items.filter(x=>names.has(x.name)):view==='suggested'?ranked:
      [...ranked,...items.filter(x=>!matches.has(x.name))]
    return filtered(sorted,query)
  },[items,ranked,matches,names,view,query])
  function toggle(n){
    const next=new Set(names)
    if(!next.delete(n))next.add(n)
    setNames(next)
  }
  function writeGroups(next){
    try{localStorage.setItem(groupsKey,JSON.stringify(next));setGroups(next);setLabel(null);setError('')}
    catch{setError('浏览器无法保存分组，请检查本地存储权限')}
  }
  function addGroup(){
    const value=label.trim()
    if(!value||!names.size)return
    if(groups.some(g=>g.label===value)){setError('组名已存在，请换一个名称');return}
    writeGroups([...groups,{label:value,names:[...names]}])
  }
  async function confirm(){
    if(saving.current)return
    saving.current=true;setBusy(true);setError('')
    try{await save({mode,names:active?[...names]:[],revision:policy.revision})}
    catch(e){setError(e.message);saving.current=false;setBusy(false)}
  }
  return createPortal(<dialog className="dss-dialog" ref={dialog} aria-labelledby="dss-title"
      onCancel={e=>{e.preventDefault();if(!busy)close()}} onClick={e=>{if(e.target===dialog.current&&!busy)close()}}>
    <section className="dss-surface">
      <header><span className="dss-icon"><Icon/></span><h2 id="dss-title">{data.queued?'沿用当前任务的技能？':send?'发送前选择技能':'会话技能'}</h2>
        <button aria-label="关闭" disabled={busy} onClick={close}>✕</button></header>
      {data.queued?<p className="dss-note">任务正在执行。现在发送将沿用{policy.revision===0?' DSH 的自动模式':policy.names.length?'以下技能：'+policy.names.join('、'):'空选择'}。要更换技能，请取消并等本轮结束。</p>:<>
        <div className="dss-tabs">{Object.entries(modes).map(([k,v])=><button key={k} aria-pressed={mode===k} onClick={()=>setMode(k)}>{v}</button>)}</div>
        <p className="dss-note">{hints[mode]}</p>
      </>}
      {active&&<>
        <div className="dss-search"><input aria-label="搜索技能" type="search" placeholder={'搜索 '+items.length+' 个技能的名称、说明或来源'} value={query} onChange={e=>setQuery(e.target.value)}/>
          <button disabled={!names.size} onClick={()=>setNames(new Set())}>清空选择</button></div>
        <div className="dss-groups">
          {groups.map((g,i)=><span key={g.label} className="dss-tag"><button title="将这一组加入选择" onClick={()=>setNames(new Set([...names,...g.names.filter(n=>catalog.has(n))]))}>＋ {g.label} · {g.names.filter(n=>catalog.has(n)).length}</button>
            <button aria-label={'移除分组 '+g.label} onClick={()=>writeGroups(groups.filter((_,j)=>i!==j))}>×</button></span>)}
          {label===null?<button className="dss-link" disabled={!names.size} onClick={()=>setLabel('')}>＋ 存为分组</button>:
            <form onSubmit={e=>{e.preventDefault();addGroup()}}><input autoFocus aria-label="组名" placeholder="输入组名" maxLength={24} value={label} onChange={e=>setLabel(e.target.value)}/><button>保存组</button><button type="button" onClick={()=>setLabel(null)}>取消</button></form>}
        </div>
        <nav>{[['all','全部',items.length],['suggested','推荐',ranked.length],['selected','已选',names.size]].map(([k,v,count])=>
          <button key={k} aria-pressed={view===k} onClick={()=>setView(k)}>{v} {count}</button>)}
          <button className="dss-link" disabled={!visible.length} onClick={()=>setNames(new Set([...names,...visible.map(s=>s.name)]))}>选中当前列表</button>
        </nav>
        <div className="dss-list" key={view+query}>
          {visible.map(s=><label key={s.name} className={'dss-row'+(names.has(s.name)?' chosen':'')}>
            <input type="checkbox" checked={names.has(s.name)} onChange={()=>toggle(s.name)}/>
            <span><strong>{s.name}</strong>{matches.has(s.name)&&<em>{data.blocked.includes(s.name)?'上次请求被拦截':'推荐 · '+matches.get(s.name)}</em>}
              <small title={[s.description,s.whenToUse,s.source].filter(Boolean).join('\n')}>{s.description}</small></span>
          </label>)}
          {!visible.length&&<div className="dss-empty">{query?'没有符合条件的技能':view==='selected'?'还没有勾选技能':view==='suggested'?'没有明确匹配，可以从全部技能中选择':'当前会话没有可手动调用的技能'}</div>}
        </div>
      </>}
      {active&&names.size>8&&<div role="alert">所有勾选技能的正文都会加入上下文，建议先核对已选列表。</div>}
      {error&&<div role="alert">{error}</div>}
      <footer><span>{active?(names.size?'已选 '+names.size+' 个技能':'未选择，将不使用技能'):modes[mode]}</span>
        <button onClick={close} disabled={busy}>取消</button>
        <button className="dss-primary" onClick={confirm} disabled={busy}>{busy?'正在应用…':send?(active&&!names.size?'不使用技能并发送':'确认并发送'):'应用到会话'}</button></footer>
    </section>
  </dialog>,document.body)
}

function Launcher({ctx,id,api}){
  const [state,setState]=useState(empty)
  const [panel,setPanel]=useState(null)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const entering=useRef(false)
  const alive=useRef(true)
  const shell=useRef()
  const running=()=>ctx.sessions.binding(id)?.session.getSnapshot().running
  const current=()=>unwrap(api.current(id))
  async function open(attempt){
    if(entering.current)return
    entering.current=true;setLoading(true);setError('')
    try{
      if(attempt){
        const policy=await current()
        if(!alive.current)return
        setState(policy)
        if(policy.mode!=='review'){attempt.send();entering.current=false;return}
        if(running()){
          setPanel({...attempt,policy,items:[],blocked:[],queued:true})
          return
        }
      }
      const data=await unwrap(api.inspect(id))
      if(!alive.current)return
      setState(data.policy)
      if(running())throw new Error('请在当前任务完成后调整技能')
      setPanel({...data,text:shell.current.state.getSnapshot().draft,...attempt})
    }catch(e){setError(e.message);entering.current=false;shell.current?.notify?.('error',e.message)}
    finally{if(alive.current)setLoading(false)}
  }
  useLayoutEffect(()=>{
    alive.current=true
    let dispose
    try{
      const actx=ctx.sessions.scope(id)
      const input=ctx.conversation.input.for(actx)
      shell.current=input
      dispose=intercept(input,attempt=>{void open(attempt)})
      current().then(r=>{if(alive.current&&!entering.current)setState(r)}).catch(()=>{})
    }catch(e){setError(e.message)}
    return ()=>{alive.current=false;dispose?.()}
  },[ctx,id])
  function close(){entering.current=false;setPanel(null)}
  async function save(policy){
    panel.check?.()
    if(panel.queued){
      const now=await current()
      if(!running()||now.revision!==policy.revision)throw new Error('当前任务已变更，请取消后重新发送')
      panel.send()
      close()
      return
    }
    if(running())throw new Error('请等待当前任务结束')
    const applied=await unwrap(api.choose(id,policy))
    if(!alive.current)return
    setState(applied)
    panel.send?.()
    close()
  }
  return <>
    <button type="button" className="dss-launch" aria-label="选择技能" title={error||('会话技能 · '+modes[state.mode])} onClick={()=>open()} disabled={loading}>
      <Icon/> {error?'技能异常':loading?'读取中…':'技能'} <span>{state.mode==='auto'?'自动':state.mode==='off'?'关闭':state.mode==='manual'?'固定 '+state.names.length:'确认'}</span>
    </button>
    {panel&&<Panel data={panel} close={close} save={save}/>}
  </>
}
export const inject=['slots','remote','conversation','sessions']
export async function apply(ctx){
  const unmount=await ctx.remote.$mount(contribution)
  const api=ctx.get('remote.skillSelector')
  if(!api){await unmount();throw new Error('技能选择器服务未就绪')}
  ctx.effect(()=>{
    const el=document.createElement('style')
    el.textContent=SELECTOR_STYLES
    document.head.append(el)
    return ()=>el.remove()
  })
  ctx.slots.inject('conversation.input.left',()=>ctx.slots.register({name:'conversation.input.left',id:ID,order:18},
    ({sessionId})=>sessionId&&!ctx.sessions.subagentAddress?.(sessionId)?<Launcher key={sessionId} id={sessionId} ctx={ctx} api={api}/>:null))
  return unmount
}
