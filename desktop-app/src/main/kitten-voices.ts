export const KITTEN_MODEL_IDS = ['kitten', 'kitten-nano', 'kitten-pico'] as const;
export type KittenModelId = typeof KITTEN_MODEL_IDS[number];

export function isKittenModelId(id: unknown): id is KittenModelId {
  return KITTEN_MODEL_IDS.some(model => model === id);
}

const englishVoices = [
  { id: 'en:eleanor', name: 'Eleanor', lang: 'en', gender: 'feminine', description: 'Somber historian' },
  { id: 'en:martha', name: 'Martha', lang: 'en', gender: 'feminine', description: 'Weathered radio journalist' },
  { id: 'en:serena', name: 'Serena', lang: 'en', gender: 'feminine', description: 'Gentle yoga instructor' },
  { id: 'en:iris', name: 'Iris', lang: 'en', gender: 'feminine', description: 'Hushed museum guide' },
  { id: 'en:grace', name: 'Grace', lang: 'en', gender: 'feminine', description: 'Soothing nurse' },
  { id: 'en:edith', name: 'Edith', lang: 'en', gender: 'feminine', description: 'Soft-spoken grandmother' },
  { id: 'en:diana', name: 'Diana', lang: 'en', gender: 'feminine', description: 'Stern military officer' },
  { id: 'en:otis', name: 'Otis', lang: 'en', gender: 'masculine', description: 'Rumbling blues musician' },
  { id: 'en:vincent', name: 'Vincent', lang: 'en', gender: 'masculine', description: 'Hushed museum guide' },
  { id: 'en:max', name: 'Max', lang: 'en', gender: 'masculine', description: 'Energetic sports announcer' },
  { id: 'en:danny', name: 'Danny', lang: 'en', gender: 'masculine', description: 'Cheerful podcast host' },
] as const;

const russianSmallVoices = [
  { id: 'ru:olga', name: 'Olga', lang: 'ru', gender: 'feminine', description: 'Female 1' },
  { id: 'ru:tatiana', name: 'Tatiana', lang: 'ru', gender: 'feminine', description: 'Female 2' },
  { id: 'ru:sergei', name: 'Sergei', lang: 'ru', gender: 'masculine', description: 'Male 1' },
  { id: 'ru:alexei', name: 'Alexei', lang: 'ru', gender: 'masculine', description: 'Male 2' },
] as const;

export const KITTEN_MODEL_VOICES = {
  kitten: [
    { id: 'ru:anastasia', name: 'Anastasia', lang: 'ru', gender: 'feminine', description: 'Female 1' },
    { id: 'ru:natasha', name: 'Natasha', lang: 'ru', gender: 'feminine', description: 'Female 2' },
    { id: 'ru:dmitri', name: 'Dmitri', lang: 'ru', gender: 'masculine', description: 'Male 1' },
    { id: 'ru:ivan', name: 'Ivan', lang: 'ru', gender: 'masculine', description: 'Male 2' },
    ...englishVoices,
  ],
  'kitten-nano': [
    ...russianSmallVoices,
    ...englishVoices.filter(voice => voice.id !== 'en:diana'),
  ],
  'kitten-pico': [
    ...russianSmallVoices,
    ...englishVoices.filter(voice => ['en:eleanor', 'en:edith', 'en:otis'].includes(voice.id)),
    { id: 'en:frank', name: 'Frank', lang: 'en', gender: 'masculine', description: 'Grizzled war veteran' },
  ],
} as const;
