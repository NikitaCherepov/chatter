import assert from 'node:assert/strict';
const previousFetch=globalThis.fetch,previousKey=process.env.CARTESIA_API_KEY;
process.env.CARTESIA_API_KEY='fixture';
const requests:string[]=[];
const ukrainian={id:'uk-voice',name:'Олена',language:'uk',gender:'feminine',tagline:'Warm guide',description:'Soft voice',accents:[{accent:'ukrainian',locale:'uk-UA',is_native:true}]};
const arabic={id:'ar-voice',name:'Amir',language:'ar',gender:'masculine'};
try{
  globalThis.fetch=(async(input:any)=>{requests.push(String(input));return new Response(JSON.stringify(requests.length===1?{data:[ukrainian],has_more:true}:{data:[arabic],has_more:false}),{status:200});}) as typeof fetch;
  const {fetchCartesiaVoices}=await import('../src/services/tts-cartesia.ts');
  const voices=await fetchCartesiaVoices();
  assert.equal(voices.length,2);assert.deepEqual(JSON.parse(JSON.stringify(voices[0])),ukrainian);
  assert.equal(voices[1].language,'ar');assert.equal(requests.length,2);
  assert.equal(new URL(requests[0]).searchParams.has('language'),false);
  assert.equal(new URL(requests[1]).searchParams.get('starting_after'),'uk-voice');
  console.log('PASS: complete provider catalog across pages, Ukrainian/Arabic voices and descriptive metadata retained');
}finally{globalThis.fetch=previousFetch;if(previousKey===undefined)delete process.env.CARTESIA_API_KEY;else process.env.CARTESIA_API_KEY=previousKey;}
