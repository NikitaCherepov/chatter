import type { SpeechModelId } from './speech-models';

export interface DictationWarmupSettings {
  engine: SpeechModelId | 'server';
  warmOnStartup: boolean;
}

interface WarmableDictation {
  prepare(persistent: boolean): Promise<void>;
  release(): void;
}

const isLocal = (id: unknown): id is SpeechModelId => id === 'gigaam' || id === 'gigaam-multi' || id === 'local';

/** Manage idle recognizers separately from recording sessions. */
export class DictationWarmup {
  private selected?: DictationWarmupSettings;

  constructor(private readonly engines: Readonly<Record<SpeechModelId, WarmableDictation>>) {}

  async configure(settings: DictationWarmupSettings): Promise<void> {
    if (!settings || (!isLocal(settings.engine) && settings.engine !== 'server')
      || typeof settings.warmOnStartup !== 'boolean') throw Error('invalid_dictation_warmup');
    const previous = this.selected;
    const sameEngine = previous?.engine === settings.engine;
    if (sameEngine && previous.warmOnStartup === settings.warmOnStartup) return;
    this.selected = settings;
    if (previous && isLocal(previous.engine) && (!sameEngine || !settings.warmOnStartup)) {
      this.engines[previous.engine].release();
    }
    if (settings.warmOnStartup && isLocal(settings.engine)) {
      try { await this.engines[settings.engine].prepare(true); }
      catch (error) { if (this.selected === settings) throw error; }
    }
  }

  reset(): void {
    this.selected = undefined;
    for (const engine of Object.values(this.engines)) engine.release();
  }

  async enter(engine: unknown): Promise<void> {
    if (!isLocal(engine) || (this.selected && this.selected.engine !== engine)) return;
    const selected = this.selected;
    try { await this.engines[engine].prepare(selected?.warmOnStartup ?? false); }
    catch (error) { if (this.selected === selected) throw error; }
  }
}
