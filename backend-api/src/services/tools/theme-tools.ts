import {compileMcpInputSchema} from '../mcp/input-schema.js';
import {sendIpcToDesktop} from '../../ws-clients.js';
import type {Tool,ToolContext} from './types.js';
const request=(context:ToolContext,payload:object)=>sendIpcToDesktop(context.userId,'theme_tool',{...payload,chatId:context.chatId},35000,context.signal);
export function themeToolHint(count: unknown): string {
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 64) return '';
  return '\n\n[Desktop context] Available custom theme/shell/widget tools: ' + count +
    '. If relevant to the user request, discover them with list_theme_tools before using call_theme_tool.';
}

const parameters={type:'object' as const,properties:{},additionalProperties:false,required:[]};
export const listThemeTools:Tool={definition:{type:'function',function:{name:'list_theme_tools',description:'Discover custom tools registered by the active desktop theme, shell and visible widgets for this chat. Returns names, descriptions, JSON argument schemas and registrationId. Read before calling call_theme_tool.',parameters}},handler:async(_args,context)=>{
 try{return JSON.stringify(await request(context,{action:'list'}));}catch(error:any){return JSON.stringify({error:error.message});}
}};
export const callThemeTool:Tool={definition:{type:'function',function:{name:'call_theme_tool',description:'Execute a custom tool from list_theme_tools in this chat. Use its current registrationId, exact name and arguments matching its schema. The desktop theme, shell or widget that registered the tool runs its handler. Use the returned handler result to report success or failure.',parameters:{type:'object',properties:{registrationId:{type:'string'},name:{type:'string'},args:{type:'object'}},required:['registrationId','name','args'],additionalProperties:false}}},handler:async(args,context)=>{
 try{
  if(typeof args.name!=='string'||typeof args.registrationId!=='string'||!args.args||typeof args.args!=='object'||Array.isArray(args.args)||JSON.stringify(args).length>64000)throw Error('theme_tool_invalid_arguments');
  const manifest=await request(context,{action:'list'}) as any;
  const tool=manifest.tools?.find((tool:any)=>tool.name===args.name);
  if(!tool||manifest.registrationId!==args.registrationId)throw Error('theme_tool_unavailable');
  const validate=compileMcpInputSchema(tool.parameters);
  if(!validate(args.args))throw Error('theme_tool_invalid_arguments');
  return JSON.stringify(await request(context,{action:'call',registrationId:args.registrationId,name:args.name,args:args.args}));
 }catch(error:any){return JSON.stringify({error:error.message});}
}};
