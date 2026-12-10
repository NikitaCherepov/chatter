import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ChimeraSpeech } from './chimera-speech';
import { KittenSpeech } from './kitten-speech';
import { PiperSpeech } from './piper-speech';
import { listPiperVoices, resolvePiperModel } from './piper-voices';
import { LOCAL_SPEECH_MODELS, type LocalSpeechDefinition, type LocalSpeechModelInfo, type LocalSpeechVoice } from './local-speech-catalog';
import type { LocalSpeech } from './local-speech';
import type { SpeechModels } from './speech-models';

interface LocalSpeechDriver {
  engine: LocalSpeech;
  // null means the runtime is unavailable; an empty list means no voices are installed.
  listVoices(): readonly LocalSpeechVoice[] | null;
}

function createDriver(model: LocalSpeechDefinition, bundledDir: string, packages: SpeechModels): LocalSpeechDriver {
  switch (model.driver) {
    case 'piper': {
      const executable = join(bundledDir, 'piper', 'piper.exe');
      const voices = join(bundledDir, 'piper-voices');
      return {
        engine: new PiperSpeech(executable, voice => resolvePiperModel(voices, voice)),
        listVoices: () => existsSync(executable) ? listPiperVoices(voices) : null,
      };
    }
    case 'chimera': {
      const executable = join(bundledDir, 'chimera', 'chimera.exe');
      return {
        engine: new ChimeraSpeech(executable),
        listVoices: () => process.platform === 'win32' && existsSync(executable) ? model.voices : null,
      };
    }
    case 'kitten': return {
      engine: new KittenSpeech(packages.directory(model.packageId), () => packages.retain(model.packageId), model.id),
      listVoices: () => model.voices,
    };
  }
}

export function createLocalSpeechEngines(bundledDir: string, packages: SpeechModels,
  onProcessChange: (model: LocalSpeechDefinition, engine: LocalSpeech) => void) {
  const engines = new Map<string, LocalSpeech>();
  const drivers = LOCAL_SPEECH_MODELS.map(model => {
    const driver = createDriver(model, bundledDir, packages);
    const engine = driver.engine;
    engine.onProcessChange = () => onProcessChange(model, engine);
    engines.set(model.id, engine);
    return { id: model.id, driver };
  });

  function listModels(): LocalSpeechModelInfo[] {
    return drivers.flatMap(({ id, driver }) => {
      try {
        const voices = driver.listVoices();
        return voices === null ? [] : [{ id, voices: [...voices] }];
      } catch (error) {
        console.warn('[tts] failed to enumerate voices for', id, error);
        return [];
      }
    });
  }

  return { engines, listModels };
}
