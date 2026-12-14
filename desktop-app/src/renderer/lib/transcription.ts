import { transcribeAudioOnServer } from './api';
import { getSpeechRecognitionSource } from './speechRecognition';

export async function transcribeWavOnServer(bytes: Uint8Array, language: string, signal?: AbortSignal, scope?: () => boolean) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return (await transcribeAudioOnServer(btoa(binary), language, signal, scope)).text;
}

export async function transcribeRecordedAudio(
  arrayBuffer: ArrayBuffer,
  language: string,
  source = getSpeechRecognitionSource(),
): Promise<string> {
  if (source !== 'server') {
    return window.electronAPI.transcribeAudio(arrayBuffer, language, source);
  }
  const wav = await window.electronAPI.prepareAudioWav(arrayBuffer);
  return transcribeWavOnServer(new Uint8Array(wav), language);
}
