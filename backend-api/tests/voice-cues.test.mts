import assert from 'node:assert/strict';
import { test } from 'node:test';
const { VoiceCueStream, voiceDelivery, withoutVoiceCues } = await import('../src/services/voice-cues.js');

test('a split delivery cue never appears in the transcript or creates a speech-only delta', () => {
  const raw = '[[tts:whisper]] Это [[tts:laugh]] секрет. `[[tts:sigh]]` и [laughs].\n```\n[[tts:happy]]\n```';
  const expected = 'Это секрет. `[[tts:sigh]]` и [laughs].\n```\n[[tts:happy]]\n```';
  const parser = new VoiceCueStream();
  let text = '', speech = '';
  for (const token of [...raw, '']) {
    const delta = parser.push(token, !token);
    if (!delta.text) assert.equal(delta.speech, '');
    text += delta.text;
    speech += delta.speech;
    assert.ok(expected.startsWith(text));
  }
  assert.equal(text, expected);
  assert.equal(withoutVoiceCues(speech), expected);
  assert.deepEqual(new VoiceCueStream().push(raw, true), { text, speech });
  assert.equal(new VoiceCueStream().push('Ответ. [[tts:whis', true).text.trim(), 'Ответ.');
});

test('delivery stays specific to the selected voice model', () => {
  const { speech, text } = new VoiceCueStream().push('Вот [[tts:sigh]] так.', true);
  assert.equal(voiceDelivery('elevenlabs:eleven_v3', speech).text, 'Вот [sighs] так.');
  assert.equal(voiceDelivery('openrouter:elevenlabs/eleven-v4-turbo', speech).text, 'Вот [sighs] так.');
  assert.equal(voiceDelivery('openrouter:google/gemini-3.8-flash-tts', speech).text, 'Вот <sigh> так.');
  assert.equal(voiceDelivery('openrouter:x-ai/grok-voice-tts-1.0', speech).text, 'Вот [sigh] так.');
  assert.deepEqual(voiceDelivery('elevenlabs:eleven_multilingual_v2', speech), { text });
  assert.deepEqual(voiceDelivery('openrouter:test/voice', speech), { text });
  assert.deepEqual(voiceDelivery('openrouter:test/voice', speech, true), { text, instructions: 'Vocal delivery: sighs.' });
});
