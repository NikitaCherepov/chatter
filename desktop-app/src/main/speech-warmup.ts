export interface SpeechWarmupSettings {
  engine: string;
  voice: string;
  warmOnStartup: boolean;
}

interface WarmableSpeech {
  warm(voice: string): Promise<void>;
  close(): void;
}

// Settings can arrive again after a renderer reload. A duplicate must not
// restart a worker that the user has unloaded in the activity manager.
export class SpeechWarmup {
  private selected?: SpeechWarmupSettings;

  constructor(private readonly engines: ReadonlyMap<string, WarmableSpeech>) {}

  async configure(settings: SpeechWarmupSettings) {
    if (!settings || typeof settings.engine !== 'string' || typeof settings.voice !== 'string'
      || typeof settings.warmOnStartup !== 'boolean') throw Error('invalid_speech_settings');
    const previous = this.selected;
    const sameVoice = previous?.engine === settings.engine && previous.voice === settings.voice;
    if (sameVoice && previous.warmOnStartup === settings.warmOnStartup) return;
    this.selected = settings;
    if (previous && !sameVoice) this.engines.get(previous.engine)?.close();
    if (settings.warmOnStartup && settings.voice) {
      try {
        await this.engines.get(settings.engine)?.warm(settings.voice);
      } catch (error) {
        if (this.selected === settings) throw error;
      }
    }
  }

  shouldRetain(engine: string) {
    return !this.selected || this.selected.engine === engine;
  }
}
