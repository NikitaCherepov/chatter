import {useEffect,useRef} from 'react';
export type ThemeTool = {
 name:string; description:string; parameters:{type:'object';properties:Record<string,unknown>;required?:string[];additionalProperties?:boolean};
 execute:(args:Record<string,unknown>,context:{chatId:number;signal:AbortSignal})=>unknown|Promise<unknown>;
};
/** Register once in a persistent root; handlers always read the latest render's values. */
export function useThemeTools(tools:ThemeTool[]) {
 const latest=useRef(tools);latest.current=tools;
 const manifest=JSON.stringify(tools.map(({name,description,parameters})=>({name,description,parameters})));
 useEffect(()=>{
  const bridge=(window as any).chatter;
  if(!bridge?.registerTools)return;
  const calls=new Map<string,AbortController>();
  const unregister=bridge.registerTools(JSON.parse(manifest),async(name:string,args:Record<string,unknown>,context:{chatId:number;id:string;cancelled?:boolean})=>{
   if(context.cancelled){calls.get(context.id)?.abort();calls.delete(context.id);return;}
   const controller=new AbortController();calls.set(context.id,controller);
   const tool=latest.current.find(tool=>tool.name===name);
   if(!tool)throw Error('theme_tool_unavailable');
   try{return await tool.execute(args,{chatId:context.chatId,signal:controller.signal});}finally{calls.delete(context.id);}
  });
  return ()=>{for(const call of calls.values())call.abort();calls.clear();unregister();};
 },[manifest]);
}
