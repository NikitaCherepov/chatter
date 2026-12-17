import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const express=require('express');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'chatter-model-api-'));
process.env.API_DB_PATH=path.join(directory,'test.sqlite');process.env.ENCRYPTION_KEY='test-only-not-secret';
for(const key of ['TIMEWEB_API_KEY','TIMEWEB_LITE_API_KEY','TIMEWEB_VISION_API_KEY','TIMEWEB_LITE_VISION_API_KEY','TIMEWEB_PRO_ENDPOINTS','TIMEWEB_LITE_ENDPOINTS','MODELS_MANUAL'])process.env[key]='';
const received:any[]=[];let cancelled=0;
const upstream=http.createServer(async(req,res)=>{
  let data='';for await(const chunk of req)data+=chunk;const body=JSON.parse(data);received.push(body);
  const mode=body.messages.at(-1)?.content;
  if(mode==='fail'){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'upstream-secret-do-not-leak',type:'bad_request'}}));return;}
  const usage={prompt_tokens:10,completion_tokens:5,total_tokens:15,prompt_tokens_details:{cached_tokens:2},cost:.00321};
  if(mode==='estimated')delete (usage as any).cost;
  if(body.stream){
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const chunk=(delta:any,finish_reason:any=null,index=0)=>({id:'upstream-id',object:'chat.completion.chunk',created:123,model:body.model,choices:[{index,delta,finish_reason}]});
    if (mode === 'reasoning') {
      const field = body.model.startsWith('celeris-') ? 'reasoning' : 'reasoning_content';
      res.write('data: '+JSON.stringify(chunk({[field]:'Thinking'}))+'\n\n');
    }
    res.write('data: '+JSON.stringify(chunk({role:'assistant',content:'Hello'}))+'\n\n');
    if(mode==='wait') {req.on('close',()=>{cancelled++;});res.on('close',()=>{cancelled++;});return;}
    res.write('data: '+JSON.stringify(chunk({tool_calls:[{index:0,id:'call-1',type:'function',function:{name:'read',arguments:'{"a":'}}]}))+'\n\n');
    res.write('data: '+JSON.stringify(chunk({tool_calls:[{index:0,function:{arguments:'1}'},extra_content:{google:{thought_signature:'signed'}}}]}))+'\n\n');
    res.write('data: '+JSON.stringify(chunk({},'tool_calls'))+'\n\n');
    res.end('data: '+JSON.stringify({id:'upstream-id',object:'chat.completion.chunk',model:body.model,choices:[],usage})+'\n\ndata: [DONE]\n\n');
  }else{
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:'upstream-id',object:'chat.completion',created:123,model:body.model,choices:Array.from({length:body.n||1},(_,index)=>({index,message:{role:'assistant',content:'Hello'},finish_reason:'stop'})),...(mode==='unknown'?{}:{usage})}));
  }
});
await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve));
const baseUrl='http://127.0.0.1:'+(upstream.address() as any).port+'/v1';
const {db}=await import('../src/db.js');
const settings=await import('../src/services/model-settings.js');
const intervals:any[]=[];const originalInterval=globalThis.setInterval;
globalThis.setInterval=((...args:any[])=>{const timer=(originalInterval as any)(...args);intervals.push(timer);return timer;}) as any;
const ai=await import('../src/services/ai.js');globalThis.setInterval=originalInterval;
const keys=await import('../src/services/model-api-keys.js');
const {createModelApiRouter,abortModelApiKeyRequests}=await import('../src/model-api.js');
const {setModelProvider}=await import('../src/services/token-quota.js');
const app=express();app.use('/v1',createModelApiRouter());const server=http.createServer(app);
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+(server.address() as any).port+'/v1';
try{
  db.prepare("INSERT INTO users(id,name,status,is_admin)VALUES(1,'Admin','approved',1),(2,'Other','approved',1)").run();
  const upstreamKey=settings.importModelKey('Test upstream','fake-provider-key');
  const model={id:'card-public',uniqueId:'public-id',model:'upstream-model',baseUrl,apiKeyId:upstreamKey,accessMode:'all',supportsTools:true};
  const restricted={...model,id:'card-private',uniqueId:'private-id',model:'private-upstream',accessMode:'selected',allowedUserIds:[1]};
  settings.updateModelSettings({proModels:[model],liteModels:[],manualModels:[model,restricted],visionModel:{id:'vision',uniqueId:'vision',model:'',baseUrl:'',apiKeyId:null}});ai.refreshConfiguredModels();
  setModelProvider('public-id',{pricingMode:'manual',inputPricePerMillion:1,outputPricePerMillion:2,coefficient:1});
  const created=keys.createModelApiKey({name:'Client',owner_user_id:1,models:['public-id']});
  const stored=db.prepare('SELECT * FROM model_api_keys WHERE id=?').get(created.id) as any;
  assert.ok(!JSON.stringify(stored).includes(created.key));assert.equal(stored.key_hash.length,64);
  assert.throws(()=>keys.createModelApiKey({name:'Bad',owner_user_id:2,models:['private-id']}));
  assert.throws(()=>keys.createModelApiKey({name:'Bad',owner_user_id:1,models:[]}));
  const headers={Authorization:'Bearer '+created.key,'Content-Type':'application/json'};
  const post=(body:any,key=created.key)=>fetch(base+'/chat/completions',{method:'POST',headers:{...headers,Authorization:'Bearer '+key},body:JSON.stringify(body)});
  assert.equal((await fetch(base+'/models')).status,401);
  assert.equal((await fetch(base+'/models?api_key='+created.key)).status,401);
  assert.equal((await fetch(base+'/models',{headers:{Authorization:'Bearer chatter_sk_invalid'}})).status,401);
  const listed=await(await fetch(base+'/models',{headers})).json() as any;assert.deepEqual(listed.data.map((m:any)=>m.id),['public-id']);
  const input={model:'public-id',messages:[{role:'system',content:'Only caller context'},{role:'user',content:'Hello'}],tools:[{type:'function',function:{name:'read',parameters:{type:'object',properties:{a:{type:'number'}}}}}],temperature:.2,n:2,response_format:{type:'json_object'}};
  let response=await post(input);assert.equal(response.status,200);let result=await response.json() as any;assert.equal(result.model,'public-id');assert.equal(result.choices.length,2);
  assert.deepEqual(received.at(-1).messages,input.messages);assert.deepEqual(received.at(-1).tools,input.tools);assert.equal(received.at(-1).temperature,.2);assert.equal(received.at(-1).model,'upstream-model');
  const usageRow=db.prepare('SELECT * FROM user_token_usage WHERE model_api_key_id=?').get(created.id) as any;assert.equal(usageRow.total_tokens,15);assert.equal(usageRow.actual_cost_usd,.00321);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n,0,'API calls must not create chat history');
  const before=received.length;assert.equal((await post({...input,model:'private-id'})).status,404);assert.equal(received.length,before);
  assert.equal((await post({...input,stream:'yes'})).status,400);assert.equal((await post({...input,messages:[]})).status,400);
  response=await fetch(base+'/chat/completions',{method:'POST',headers,body:'{bad'});assert.equal(response.status,400);assert.ok((await response.json() as any).error.code);
  const streaming={...input,stream:true,stream_options:{include_usage:true}};
  response=await post(streaming);const stream=await response.text();assert.match(response.headers.get('content-type')||'',/event-stream/);assert.ok(stream.endsWith('data: [DONE]\n\n'));
  const chunks=stream.split('\n\n').filter(s=>s.startsWith('data: {')).map(s=>JSON.parse(s.slice(6)));
  assert.ok(chunks.some(c=>c.choices?.[0]?.delta?.tool_calls?.[0]?.extra_content?.google?.thought_signature==='signed'));
  assert.ok(chunks.every(c=>c.model==='public-id'));assert.equal(chunks.at(-1).usage.total_tokens,15);
  response=await post({...streaming,stream_options:{include_usage:false}});assert.ok(!(await response.text()).includes('"usage"'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_token_usage WHERE model_api_key_id=?').get(created.id).n,3,'one charge per request, not per chunk');
  await(await post({...input,messages:[{role:'user',content:'unknown'}]})).text();
  response=await post({...input,messages:[{role:'user',content:'fail'}]});assert.equal(response.status,400);assert.ok(!(await response.text()).includes('upstream-secret'));
  const rows=keys.listModelApiKeys() as any[];assert.equal(rows[0].request_count,5);assert.equal(rows[0].unknown_cost_count,2);assert.ok(Math.abs(rows[0].cost_usd-.00321*3)<1e-10);assert.ok(!JSON.stringify(rows).includes('key_hash'));
  await(await post({...input,messages:[{role:'user',content:'estimated'}]})).text();
  const estimated=db.prepare('SELECT * FROM user_token_usage WHERE model_api_key_id=? ORDER BY id DESC LIMIT 1').get(created.id) as any;
  assert.equal(estimated.actual_cost_usd,null);assert.ok(estimated.estimated_cost_usd>0);
  const oldRequest=db.prepare('SELECT id FROM model_api_requests WHERE key_id=? ORDER BY rowid LIMIT 1').get(created.id) as any;
  db.prepare('UPDATE model_api_requests SET created_at=0 WHERE id=?').run(oldRequest.id);
  const totals=(keys.listModelApiKeys() as any[]).find(row=>row.id===created.id);assert.ok(totals.cost_usd>totals.month_cost_usd,'UTC monthly cost must exclude older requests');
  const editable=keys.createModelApiKey({name:'Editable',owner_user_id:1,models:['public-id']});
  const original=db.prepare('SELECT key_hash,key_prefix,created_at FROM model_api_keys WHERE id=?').get(editable.id);
  assert.deepEqual(keys.updateModelApiKeyModels(editable.id,{models:['public-id','private-id','private-id']}).models,['public-id','private-id']);
  const editableHeaders={...headers,Authorization:'Bearer '+editable.key};
  assert.equal((await(await fetch(base+'/models',{headers:editableHeaders})).json() as any).data.length,2);
  keys.updateModelApiKeyModels(editable.id,{models:['private-id']});
  assert.equal((await post(input,editable.key)).status,404);
  assert.equal((await post({...input,model:'private-id'},editable.key)).status,200);
  const usageBefore=db.prepare('SELECT COUNT(*) AS n FROM user_token_usage WHERE model_api_key_id=?').get(editable.id).n;
  keys.updateModelApiKeyModels(editable.id,{models:[]});
  assert.equal(keys.validateModelApiKey(editable.key)?.models.length,0);
  assert.equal((await(await fetch(base+'/models',{headers:editableHeaders})).json() as any).data.length,0);
  assert.equal((await post({...input,model:'private-id'},editable.key)).status,404);
  keys.updateModelApiKeyModels(editable.id,{models:['public-id','private-id']});
  assert.throws(()=>keys.updateModelApiKeyModels(editable.id,{models:['missing-model']}),/model_not_available/);
  assert.throws(()=>keys.updateModelApiKeyModels(editable.id,{models:['public-id'],owner_user_id:2}),/invalid_models/);
  assert.throws(()=>keys.updateModelApiKeyModels(999999,{models:[]}),/key_not_found/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_token_usage WHERE model_api_key_id=?').get(editable.id).n,usageBefore);
  assert.deepEqual(db.prepare('SELECT key_hash,key_prefix,created_at FROM model_api_keys WHERE id=?').get(editable.id),original,'editing must not rotate the secret or creation date');
  const publicWait=await post({...input,messages:[{role:'user',content:'wait'}],stream:true},editable.key);
  const privateWait=await post({...input,model:'private-id',messages:[{role:'user',content:'wait'}],stream:true},editable.key);
  const publicReader=publicWait.body!.getReader();await publicReader.read();
  const privateReader=privateWait.body!.getReader();await privateReader.read();
  const updated=keys.updateModelApiKeyModels(editable.id,{models:['private-id']});abortModelApiKeyRequests(editable.id,updated.models);
  for(;;){if((await publicReader.read()).done)break;}
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM model_api_requests WHERE key_id=? AND model_id='private-id' AND status='running'").get(editable.id).n,1,'allowed models must keep streaming');
  await privateReader.cancel();
  keys.revokeModelApiKey(editable.id);assert.throws(()=>keys.updateModelApiKeyModels(editable.id,{models:['public-id']}),/key_revoked/);
  const otherKey=keys.createModelApiKey({name:'Other client',owner_user_id:2,models:['public-id']});
  settings.updateModelSettings({ manualModels: [{ ...model, paused: true }, restricted] }); ai.refreshConfiguredModels();
  assert.equal((await post(input, otherKey.key)).status,404);
  assert.deepEqual(keys.validateModelApiKey(otherKey.key)?.models,['public-id']);
  assert.deepEqual(keys.updateModelApiKeyModels(otherKey.id,{models:['public-id']}).models,['public-id']);
  assert.throws(()=>keys.createModelApiKey({name:'Paused',owner_user_id:2,models:['public-id']}),/model_not_available/);
  settings.updateModelSettings({ manualModels: [{ ...model, paused: false }, restricted] }); ai.refreshConfiguredModels();
  response=await post({...input,messages:[{role:'user',content:'wait'}],stream:true});const reader=response.body!.getReader();await reader.read();
  keys.revokeModelApiKey(created.id);abortModelApiKeyRequests(created.id);
  for(;;){const chunk=await reader.read();if(chunk.done)break;}
  assert.equal((await post(input)).status,401);assert.equal((await post(input,otherKey.key)).status,200);
  const last=db.prepare('SELECT * FROM model_api_requests WHERE key_id=? ORDER BY rowid DESC LIMIT 1').get(created.id) as any;assert.equal(last.status,'aborted');assert.equal(last.usage_received,0);
  const waitBody={...input,messages:[{role:'user',content:'wait'}],stream:true};
  const concurrent=await Promise.all(Array.from({length:8},()=>post(waitBody,otherKey.key)));
  assert.ok(concurrent.every(reply=>reply.status===200));assert.equal((await post(waitBody,otherKey.key)).status,429);
  await Promise.all(concurrent.map(reply=>reply.body!.cancel()));
  for(let attempt=0;attempt<30;attempt++){
    if(!(db.prepare("SELECT 1 FROM model_api_requests WHERE key_id=? AND status='running'").get(otherKey.id)))break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM model_api_requests WHERE key_id=? AND status='running'").get(otherKey.id).n,0,'client disconnect must abort and clean up requests');
  db.prepare("UPDATE users SET status='banned' WHERE id=2").run();assert.equal((await post(input,otherKey.key)).status,401);
  console.log('PASS: real HTTP gateway/SDK adapter, hashed keys, model ACLs, normal+stream/tool metadata, usage/cost accounting, unknown cost, no chat context, malformed requests, revocation+abort and owner ban');

  const celeris = 'https://inference.celeris.ai';
  const refuseless = 'https://api.refuseless.com/v1';
  const synthetic = 'https://api.synthetic.new/openai/v1';
  const reasoningModels = [
    { uniqueId: 'celeris', model: 'celeris-1', baseUrl: celeris + '/celeris-1/v1', levels: ['none', 'low'] },
    { uniqueId: 'magnus', model: 'celeris-1-magnus', baseUrl: celeris + '/celeris-1-magnus/v1', levels: ['none', 'low', 'medium', 'xhigh'] },
    { uniqueId: 'refuseless-deepseek', model: 'deepseek-v4.1-flash-abliterated', baseUrl: refuseless, levels: ['none', 'low', 'high', 'xhigh'] },
    { uniqueId: 'refuseless-glm', model: 'glm-5.3-abliterated', baseUrl: refuseless, levels: ['low', 'high', 'xhigh'] },
    { uniqueId: 'synthetic-deepseek', model: 'syn:large:text', baseUrl: synthetic, levels: ['none', 'low', 'high', 'xhigh'] },
    { uniqueId: 'synthetic-glm', model: 'hf:zai-org/GLM-5.3-Flash', baseUrl: synthetic, levels: ['low', 'high', 'xhigh'] },
    { uniqueId: 'synthetic-qwen', model: 'hf:Qwen/Qwen3.8-27B', baseUrl: synthetic, levels: ['low', 'medium', 'xhigh'] },
    { uniqueId: 'synthetic-oss', model: 'hf:openai/gpt-oss-120b', baseUrl: synthetic, levels: ['none', 'low', 'medium', 'high'] },
  ];
  settings.updateModelSettings({ manualModels: reasoningModels.map(({ levels, ...entry }) => ({ ...model, ...entry, id: entry.uniqueId })) });
  ai.refreshConfiguredModels();
  const catalog = ai.getModelsCatalog(true, 1);
  for (const entry of reasoningModels) {
    assert.deepEqual(catalog.find(item => item.id === entry.uniqueId)?.reasoning_levels, entry.levels);
    // Keep real provider metadata for adaptation, but send via the local HTTP fixture.
    ai.resolveManualModel(entry.uniqueId, true, 1)!.client.baseURL = baseUrl;
  }
  assert.equal(ai.getReasoningLevelsForBaseURL(celeris + '/celeris-1-decision/v1', 'celeris-1.1-decision'), null);
  assert.equal(ai.getReasoningLevelsForBaseURL(refuseless, 'unlisted-model'), null);
  assert.equal(ai.getReasoningLevelsForBaseURL(synthetic, 'unlisted-model'), null);

  type ReasoningLevel = import('../src/services/ai.js').ReasoningLevel;
  const cases: Array<[string, ReasoningLevel | null, boolean | undefined, string | undefined]> = [
    ['celeris', null, undefined, undefined],
    ['celeris', 'none', false, undefined],
    ['celeris', 'low', true, undefined],
    ['magnus', 'auto', undefined, undefined],
    ['magnus', 'none', false, undefined],
    ['magnus', 'low', true, 'low'],
    ['magnus', 'medium', true, 'medium'],
    ['magnus', 'xhigh', true, 'xhigh'],
    ['refuseless-deepseek', null, undefined, undefined],
    ['refuseless-deepseek', 'none', undefined, 'off'],
    ['refuseless-deepseek', 'high', undefined, 'high'],
    ['refuseless-deepseek', 'xhigh', undefined, 'max'],
    ['refuseless-glm', 'none', undefined, 'low'],
    ['refuseless-glm', 'medium', undefined, 'low'],
    ['synthetic-deepseek', null, undefined, undefined],
    ['synthetic-deepseek', 'none', undefined, 'none'],
    ['synthetic-deepseek', 'xhigh', undefined, 'xhigh'],
    ['synthetic-glm', 'none', undefined, 'low'],
    ['synthetic-glm', 'xhigh', undefined, 'max'],
    ['synthetic-qwen', 'medium', undefined, 'medium'],
    ['synthetic-qwen', 'high', undefined, 'xhigh'],
    ['synthetic-oss', 'xhigh', undefined, 'high'],
  ];
  const { withModelActor } = await import('../src/services/model-access.js');
  for (const [id, level, enabled, effort] of cases) {
    const manual = ai.resolveManualModel(id, true, 1)!;
    let reasoning = '';
    const result = await withModelActor({ userId: 1, isAdmin: true }, () => ai.runCompletion('pro', {
      messages: [{ role: 'user', content: 'reasoning' }],
      thinking: { type: 'enabled' }, clear_thinking: false,
    }, manual, undefined, level, null, { onReasoningToken: text => { reasoning += text; } }));
    assert.equal(result.usedUniqueId, id);
    const sent = received.at(-1);
    assert.equal(sent.chat_template_kwargs?.enable_thinking, enabled, `${id} ${level} thinking`);
    assert.equal(sent.reasoning_effort, effort, `${id} ${level} effort`);
    assert.ok(!('thinking' in sent) && !('clear_thinking' in sent) && !('reasoning' in sent));
    assert.equal(reasoning, 'Thinking');
  }

  const reasoningKey = keys.createModelApiKey({ name: 'Reasoning client', owner_user_id: 1, models: ['magnus', 'refuseless-deepseek', 'synthetic-glm'] });
  const gatewayPayload = { messages: [{ role: 'user', content: 'Hello' }] };
  response = await post({ ...gatewayPayload, model: 'magnus', reasoning: { effort: 'medium' }, chat_template_kwargs: { reasoning_effort: 'low' } }, reasoningKey.key);
  assert.equal(response.status, 200);
  await response.text();
  assert.deepEqual(received.at(-1).chat_template_kwargs, { enable_thinking: true });
  assert.equal(received.at(-1).reasoning_effort, 'medium');
  response = await post({ ...gatewayPayload, model: 'refuseless-deepseek', reasoning_effort: 'xhigh', effort: 'low' }, reasoningKey.key);
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(received.at(-1).reasoning_effort, 'max');
  assert.ok(!('effort' in received.at(-1)));
  response = await post({ ...gatewayPayload, model: 'synthetic-glm', reasoning: { effort: 'xhigh' } }, reasoningKey.key);
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(received.at(-1).reasoning_effort, 'max');
  assert.ok(!('reasoning' in received.at(-1)));
  console.log('PASS: Celeris, Refuseless and Synthetic catalog, chat streaming and Model API request formats');
}finally{
  for(const timer of intervals)clearInterval(timer);
  server.closeAllConnections();upstream.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await new Promise<void>(resolve=>upstream.close(()=>resolve()));
  db.close();fs.rmSync(directory,{recursive:true,force:true});
}
