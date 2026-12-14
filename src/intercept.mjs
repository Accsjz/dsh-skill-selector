// Enter, pointer Send and inputActions.submit all route through this per-session facade.
export function intercept(shell,review){
  const original=shell.submit
  if(typeof original!=='function'||!shell.state?.getSnapshot)throw new Error('当前 DSH 的输入框接口不兼容')
  const descriptor=Object.getOwnPropertyDescriptor(shell,'submit')
  let alive=true
  function guarded(...args){
    if(!alive)return original.apply(this,args)
    const s=shell.state.getSnapshot()
    if(s.phase!=='plain'||(!s.draft.trim()&&!s.attachmentIds?.length))return original.apply(this,args)
    const stamp=state=>JSON.stringify([state.draftRev,state.draft,state.phase,state.attachmentIds])
    const expected=stamp(s)
    let sent=false
    function check(){
      if(!alive||sent||stamp(shell.state.getSnapshot())!==expected)throw new Error('草稿或会话已变化，请关闭面板后重新发送')
    }
    const send=()=>{check();sent=true;original.apply(shell,args)}
    review({text:s.draft,check,send})
  }
  shell.submit=guarded
  return ()=>{
    alive=false
    if(shell.submit!==guarded)return
    if(descriptor)Object.defineProperty(shell,'submit',descriptor)
    else delete shell.submit
  }
}
