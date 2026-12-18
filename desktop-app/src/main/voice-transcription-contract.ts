// Same encoded audio limit as the existing transcription endpoint.
export const MAX_INCOMING_VOICE_BYTES = 30 * 1024 * 1024;
export const MAX_INCOMING_VOICE_BASE64 = Math.ceil(MAX_INCOMING_VOICE_BYTES / 3) * 4;

export type AudioFileOptions = {
  engine: import('./speech-models').SpeechModelId | 'server';
  language: string;
};
// Milliseconds on the original timeline, including any silence skipped before this clip.
export type AudioFilePart = { start: number; end: number; processed: number; text?: string; wav?: Uint8Array };

export type TranscriptCue = { start: number; end: number; text: string };
export type TranscriptFormat = 'txt' | 'docx' | 'md' | 'srt' | 'vtt' | 'json';
export type TranscriptData = AudioFileOptions & {
  name: string;
  size: number;
  format: TranscriptFormat;
  timestamps: boolean;
  status: 'done' | 'stopped' | 'failed';
  elapsed: number;
  processed: number;
  cues: TranscriptCue[];
};
export type TranscriptEntry = Omit<TranscriptData, 'cues'> & {
  id: string;
  createdAt: number;
  audioUrl: string | null;
};
// Each language holds a contiguous prefix of the original cues, including for paused translations.
export type TranscriptTranslations = Record<string, string[]>;
export type ExtractedAudio = { name: string; size: number; audioUrl: string };
export type TranscriptionFile = File | ExtractedAudio;
export type TranscriptionStart = AudioFileOptions & { file: TranscriptionFile; offsetMs?: number };
export type TranscriptProgress = Pick<TranscriptData, 'processed' | 'elapsed' | 'status' | 'cues' | 'format' | 'timestamps'>;
export type SavedTranscript = TranscriptEntry & { cues: TranscriptCue[]; translations?: TranscriptTranslations };
export type TranscriptArchive = {
  list(scope: string): Promise<TranscriptEntry[]>;
  open(scope: string, id: string): Promise<SavedTranscript>;
  save(scope: string, data: TranscriptData, file: TranscriptionFile): Promise<TranscriptEntry>;
  append(scope: string, id: string, from: number, progress: TranscriptProgress): Promise<TranscriptEntry>;
  extractMp3(scope: string, id: string, video: File): Promise<ExtractedAudio>;
  releaseMp3(id: string): Promise<void>;
  exportMp3(audioUrl: string, name: string): Promise<{ canceled: boolean }>;
  saveTranslation(scope: string, id: string, language: string, texts: string[]): Promise<void>;
  remove(scope: string, id: string): Promise<void>;
  showFolder(scope: string): Promise<void>;
};
