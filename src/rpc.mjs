import { ID } from './shared.mjs'
import { z } from 'zod'
const codec=(name,factory)=>({mode:'strict',typeSymbol:name,create:()=>factory(z)})
const param=(name,create)=>({name,wire:name,source:'json',codec:codec(name,create)})
const sid=param('sessionId',z=>z.string().min(1).max(256))
const settings=z=>z.object({
  mode:z.enum(['review','manual','auto','off']),
  names:z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).max(5000),
  revision:z.number().int().nonnegative()
})
const definitions=[
  ['current',[sid],settings],
  ['inspect',[sid],z=>z.object({policy:settings(z),blocked:z.array(z.string()),pending:z.boolean(),items:z.array(z.object({
    name:z.string(),description:z.string(),whenToUse:z.string(),source:z.string()
  }))})],
  ['choose',[sid,param('policy',settings)],settings]
]
export const contribution={package:ID,descriptors:definitions.map(([method,parameters,result])=>({
  id:ID+'#skillSelector/'+method,service:'skillSelector',namespace:'skillSelector',method,
  invocation:{kind:'direct'},parameters,result:codec(method,result)
}))}
export async function unwrap(promise){
  const reply=await promise
  if(!reply?.ok) throw new Error(reply?.error?.message||'技能服务连接失败')
  return reply.value
}
