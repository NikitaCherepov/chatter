import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';
const require=createRequire(new URL('../../desktop-app/package.json',import.meta.url)),ts=require('typescript');
const source=fs.readFileSync(new URL('../src/server.ts',import.meta.url),'utf8'),tree=ts.createSourceFile('server.ts',source,ts.ScriptTarget.Latest,true);
let activations=0;
const shared:any={exports:{},accountIdFromRequest:()=>7,ensureActiveChat:()=>{activations++;return 99;},listUserChats:()=>[],countUserChats:()=>0,listChatFolders:()=>({folders:[],unfiled_count:0,total_count:0}),getUnfiledActivityCounts:()=>({}),listUserChatPreviews:()=>[],getUserChatListItem:(_user:number,id:number)=>id===2?{id:2,title:'Desktop'}:null,listTaskTargetChats:()=>[],getTaskAllowedToolNames:()=>[]};
function handler(route:string,method='get'){
 const statement=tree.statements.find((node:any)=>ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(tree)==='app.'+method&&node.expression.arguments[0]?.text===route);
 assert(statement,route);
 const callback=statement.expression.arguments.at(-1),exports:any={};
 vm.runInNewContext(ts.transpileModule('exports.handler='+callback.getText(tree),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{...shared,exports});return exports.handler;
}
function response(){return {code:200,value:null as any,status(code:number){this.code=code;return this;},json(value:any){this.value=value;return this;},set(){return this;}};}
for(const route of ['/api/v1/chats','/api/v1/chat-folders','/api/v1/tasks/options']){
 const res=response();handler(route)({query:{client:'desktop'}},res);assert.equal(res.code,200);assert.equal(res.value.active_chat_id,null);assert.equal(activations,0,'desktop list reads never activate/create a Telegram chat');
}
let res=response();handler('/api/v1/chat-folders')({query:{client:'desktop',chat_id:'2'}},res);assert.equal(res.value.active_chat.id,2);assert.equal(activations,0);
res=response();handler('/api/v1/chat-folders')({query:{client:'desktop',chat_id:'3'}},res);assert.equal(res.value.active_chat,null,'selected metadata still respects account access');
res=response();handler('/api/v1/chat-folders')({query:{client:'desktop',chat_id:'bad'}},res);assert.equal(res.code,400);
res=response();handler('/api/v1/chats')({query:{}},res);assert.equal(res.value.active_chat_id,99,'legacy/Telegram API still owns its selection');assert.equal(activations,1);
res=response();await handler('/api/v1/chat/send','post')({body:{text:'Hi',is_desktop:true}},res);assert.equal(res.code,400);assert.equal(res.value.error,'chat_id_required');assert.equal(activations,1);
const websocket=tree.statements.find((node:any)=>ts.isFunctionDeclaration(node)&&node.name?.text==='handleWsChatSend');assert(websocket);
const exports:any={};vm.runInNewContext(ts.transpileModule(websocket.getText(tree)+';exports.send=handleWsChatSend;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{exports});
let sent:any;await exports.send({ws:{send:(value:string)=>{sent=JSON.parse(value);}}},{text:'Hi'});assert.equal(sent.error,'chat_id_required');
console.log('PASS: desktop list/folder/task reads do not create or select Telegram chats; HTTP/WS sends require explicit targets; legacy selection remains');
