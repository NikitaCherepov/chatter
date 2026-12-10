import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';
import sharp from 'sharp';
const require=createRequire(new URL('../../desktop-app/package.json',import.meta.url)),ts=require('typescript');
const source=fs.readFileSync(new URL('../src/services/ai.ts',import.meta.url),'utf8');
const start=source.indexOf("  if (toolName === 'capture_screen') {");
const end=source.indexOf('// ── Visual Control: capture webcam',start);
const code=ts.transpileModule('async function capture(){'+source.slice(start,end)+'} exports.capture=capture;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
const png=await sharp({create:{width:4,height:3,channels:3,background:'#abcdef'}}).png().toBuffer();
let visionCalls=0, captureCalls=0, denied=false, delivered=0;
const pending=new Map();
const outputs:any[]=[];
const context:any={exports:{},console,Buffer,toolName:'capture_screen',parsed:{purpose:'Find the button'},user:{id:1},signal:undefined,
 desktopReady:async()=>true,
 SCREENSHOT_MAX_WIDTH:1920,SCREENSHOT_MAX_HEIGHT:1080,SCREENSHOT_QUALITY:80,
 throwIfAborted:()=>{},isDesktopOnline:()=>true,autoRejectHitl:false,withAbort:async(p:any)=>p,withRejectionComment:(value:any)=>value,
 sendToDesktop:(_user:any,packet:any)=>{assert.equal(packet.action,'screen_capture_confirmation');delivered++;return true;},
 waitForHitlConfirmation:async(_user:any,promise:any)=>{const entry=pending.get('fixture-confirmation');if(denied)entry.reject(Error('rejected_by_user'));else entry.resolve(await context.sendIpcToDesktop());return promise;},
 sendIpcToDesktop:async()=>{assert(delivered>captureCalls,'confirmation must precede every capture');captureCalls++;return {displays:['left','right'].map(id=>({display_id:id,name:id,bounds:{width:4,height:3},screenshot_base64:png.toString('base64')}))};},
 generatedImages:outputs,
 runTrackedVisionCompletion:async()=>{visionCalls++;return {response:{choices:[{message:{content:'Button at (0.5,0.5)'}}]}};},
 require:(name:string)=>{if(name==='node:crypto')return {randomUUID:()=> 'fixture-confirmation'};if(name==='./pc-command-confirmations.js')return {registerPendingPcConfirmation:(id:string,value:any)=>pending.set(id,value),deletePendingPcConfirmation:(id:string)=>pending.delete(id)};if(name==='sharp')return sharp;if(name==='./media-assets.js')return {saveImageAsset:async()=>({url:'/api/v1/images/screen.jpg'})};throw Error(name);}
};
vm.runInNewContext(code,context);
context.subagentExtra={currentModelSupportsVision:true,directImageSink:{items:[]}};
let reply=JSON.parse(await context.exports.capture());
assert.equal(reply.status,'loaded_for_direct_view');assert.equal(reply.images_loaded,2);assert.equal(visionCalls,0);
assert.equal(outputs.length,2,'existing chat screenshot attachments preserved');
const images=context.subagentExtra.directImageSink.items;
assert.equal(images.length,2);assert(images[0].question.includes('display_id: left'));assert(images[1].question.includes('display_id: right'));
assert.equal((await sharp(Buffer.from(images[0].base64,'base64')).metadata()).format,'jpeg');
assert.equal(reply.vision_results,undefined);assert(!JSON.stringify(reply).includes(images[0].base64));
assert.equal(captureCalls,1,'approval result is reused, never capture twice');assert.equal(pending.size,0);
context.parsed.display_id='right';context.subagentExtra.directImageSink.items=[];
reply=JSON.parse(await context.exports.capture());assert.equal(reply.images_loaded,1);assert.equal(reply.displays[0].display_id,'right');
context.subagentExtra={currentModelSupportsVision:false,directImageSink:{items:[]}};
reply=JSON.parse(await context.exports.capture());assert.equal(reply.status,'success');assert.equal(visionCalls,1);
assert.equal(reply.vision_results[0].result,'Button at (0.5,0.5)');assert.equal(context.subagentExtra.directImageSink.items.length,0);
context.subagentExtra={currentModelSupportsVision:true};
reply=JSON.parse(await context.exports.capture());assert.equal(reply.status,'error');assert.equal(visionCalls,1,'vision-capable runs never silently use textual fallback');
context.parsed.display_id='missing';
reply=JSON.parse(await context.exports.capture());assert.equal(reply.status,'error');
console.log('PASS: screenshot direct image injection, labeled multi-monitor selection, JPEG processing, chat attachments, text-only fallback and missing-sink errors');

denied=true;const before=captureCalls;reply=JSON.parse(await context.exports.capture());assert.equal(reply.status,'rejected');assert.equal(captureCalls,before);assert.equal(pending.size,0);context.autoRejectHitl=true;reply=JSON.parse(await context.exports.capture());assert.equal(reply.status,'rejected');assert.equal(captureCalls,before);

context.autoRejectHitl=false;denied=false;context.parsed.display_id='right';
context.waitForHitlConfirmation=async(_user:any,promise:any)=>promise;
const beforeApproval=captureCalls;
context.subagentExtra={currentModelSupportsVision:true,directImageSink:{items:[]}};
const waiting=context.exports.capture();
for(let i=0;i<20 && pending.size===0;i++) await new Promise(resolve=>setImmediate(resolve));
assert.equal(pending.size,1);assert.equal(captureCalls,beforeApproval,'no screenshot while the card awaits approval');
const approval=pending.get('fixture-confirmation');
assert.equal(approval.kind,'screen_capture');assert.equal(approval.payload.ipcType,'capture_screen');
approval.resolve(await context.sendIpcToDesktop());
reply=JSON.parse(await waiting);assert.equal(reply.status,'loaded_for_direct_view');
assert.equal(captureCalls,beforeApproval+1);assert.equal(pending.size,0);
console.log('PASS: screenshot confirmation waits before capture, rejects safely and captures exactly once after approval');
