import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {filterTtsVoices,voiceLanguage,voiceLanguageLabel,voiceGender,voiceTones}=createRequire(import.meta.url)('../src/renderer/lib/tts-voices.ts');
const voices = [
  {id:'uk',name:'Олена',lang:'uk-UA',gender:'female',tagline:'Warm guide',description:'Calm and soft Ukrainian voice'},
  {id:'ar',name:'Amir',lang:'ar',gender:'masculine',description:'Deep, resonant and expressive'},
  {id:'multi',name:'Maya',lang:'',gender:'gender_neutral',accents:[{accent:'general-american',locale:'en_US',is_native:true}]},
  {id:'unknown',name:'Unknown',lang:''},
];
const empty={language:'',gender:'',tone:''};
assert.equal(filterTtsVoices(voices,empty).length,4,'no filter silently discards a voice or unknown metadata');
assert.deepEqual(filterTtsVoices(voices,{...empty,language:'uk'}).map(v=>v.id),['uk']);
assert.deepEqual(filterTtsVoices(voices,{language:'uk',gender:'feminine',tone:'warm'}).map(v=>v.id),['uk']);
assert.equal(filterTtsVoices(voices,{language:'ar',gender:'feminine',tone:''}).length,0);
assert.equal(voiceLanguage(voices[2]),'en');assert.equal(voiceGender(voices[0]),'feminine');
assert(voiceTones(voices[0]).includes('calm'));assert(voiceTones(voices[1]).includes('deep'));
assert.deepEqual(voiceTones(voices[3]),[],'missing descriptions are not classified as an invented tone');
assert.match(voiceLanguageLabel('uk','ru'),/украин/i);
console.log('PASS: unrestricted multilingual catalog, intersecting filters, descriptor-based character and missing metadata');
