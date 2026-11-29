import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';
import sharp from 'sharp';
const require=createRequire(new URL('../../desktop-app/package.json',import.meta.url)),ts=require('typescript');
const source=fs.readFileSync(new URL('../src/services/ai.ts',import.meta.url),'utf8');
const start=source.indexOf("  if (toolName === 'capture_screen') {");
const end=source.indexOf('// ── Visual Control: capture webcam',start);
const code=ts.transpileModule('async function capture(){'+source.slice(start,end)+'} exports.capture=capture;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
const png=await sharp({create:{width:4,height:3,channels:3,background:'#abcdef'}}).png().toBuffer();
let visionCalls=0;
const outputs:any[]=[];
const context:any={exports:{},console,Buffer,toolName:'capture_screen',parsed:{purpose:'Find the button'},user:{id:1},signal:undefined,
 SCREENSHOT_MAX_WIDTH:1920,SCREENSHOT_MAX_HEIGHT:1080,SCREENSHOT_QUALITY:80,
 throwIfAborted:()=>{},isDesktopOnline:()=>true,
 sendIpcToDesktop:async()=>({displays:['left','right'].map(id=>({display_id:id,name:id,bounds:{width:4,height:3},screenshot_base64:png.toString('base64')}))}),
 generatedImages:outputs,
 runTrackedVisionCompletion:async()=>{visionCalls++;return {response:{choices:[{message:{content:'Button at (0.5,0.5)'}}]}};},
 require:(name:string)=>{if(name==='sharp')return sharp;if(name==='./media-assets.js')return {saveImageAsset:async()=>({url:'/api/v1/images/screen.jpg'})};throw Error(name);}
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
