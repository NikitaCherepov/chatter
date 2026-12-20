import { KITTEN_MODEL_IDS, KITTEN_MODEL_VOICES, type KittenModelId } from './kitten-voices';

export interface LocalSpeechVoice {
  id: string;
  name: string;
  lang: string;
  gender?: string;
  description?: string;
  nameKey?: string;
}

const chimeraVoices = ['ru', 'en'].flatMap(lang =>
  ['male', 'female'].map(body => ({
    id: `${lang}-${body}`, lang, name: body === 'male' ? 'Male' : 'Female',
    gender: body === 'male' ? 'masculine' : 'feminine', nameKey: `tts.chimeraVoice.${body}`,
  })),
);

const kittenNames: Record<KittenModelId, string> = {
  kitten: 'Kitten Mini', 'kitten-nano': 'Kitten Nano', 'kitten-pico': 'Kitten Pico',
};

export const LOCAL_SPEECH_MODELS = [
  { id: 'piper', name: 'Piper', labelKey: 'tts.piper', driver: 'piper', packageId: 'piper', voices: [
    { id: 'ruslan', name: 'Ruslan', lang: 'ru-RU' },
    { id: 'irina', name: 'Irina', lang: 'ru-RU' },
    { id: 'hfc_male', name: 'HFC Male', lang: 'en-US' },
    { id: 'hfc_female', name: 'HFC Female', lang: 'en-US' },
  ] },
  { id: 'chimera', name: 'Chimera', labelKey: 'tts.chimera', driver: 'chimera', voices: chimeraVoices },
  ...KITTEN_MODEL_IDS.map(id => {
    const model = {
      name: kittenNames[id], labelKey: `tts.${id}`, driver: 'kitten' as const,
      voices: KITTEN_MODEL_VOICES[id],
    };
    return id === 'kitten-nano' ? { ...model, id } as const : { ...model, id, packageId: id } as const;
  }),
] as const;

export type LocalSpeechDefinition = typeof LOCAL_SPEECH_MODELS[number];
export type LocalSpeechId = LocalSpeechDefinition['id'];
export type LocalSpeechProcessId = LocalSpeechId | 'kitten:2';
export function synthesisProcess(model: LocalSpeechId, part: number): LocalSpeechProcessId {
  return model === 'kitten' && part % 2 === 1 ? 'kitten:2' : model;
}
export const DEFAULT_LOCAL_VOICE = { modelId: 'kitten-nano', voiceId: 'ru:sergei' } as const satisfies { modelId: LocalSpeechId; voiceId: string };
export interface LocalSpeechModelInfo { id: LocalSpeechId; voices: LocalSpeechVoice[] }

const downloadable = LOCAL_SPEECH_MODELS.filter(model => 'packageId' in model);
export type DownloadableSpeechId = typeof downloadable[number]['id'];
export const DOWNLOADABLE_SPEECH_IDS = downloadable.map(model => model.id);

export function isLocalSpeechId(id: unknown): id is LocalSpeechId {
  return LOCAL_SPEECH_MODELS.some(model => model.id === id);
}

export function isDownloadableSpeechId(id: unknown): id is DownloadableSpeechId {
  return downloadable.some(model => model.id === id);
}

export function downloadableSpeechModel(id: unknown) {
  const model = downloadable.find(model => model.id === id);
  if (!model) throw Error('invalid_speech_model');
  return model;
}

