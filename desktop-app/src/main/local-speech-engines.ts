import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ChimeraSpeech } from './chimera-speech';
import { KittenSpeech } from './kitten-speech';
import { PiperSpeech } from './piper-speech';
import { listPiperVoices, resolvePiperModel } from './piper-voices';
import { LOCAL_SPEECH_MODELS, synthesisProcess, type LocalSpeechDefinition, type LocalSpeechId, type LocalSpeechModelInfo, type LocalSpeechVoice } from './local-speech-catalog';
import type { LocalSpeech } from './local-speech';
import type { SpeechModels } from './speech-models';
import { measureSpeechHeadroom } from './speech-capacity';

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
  onProcessChange: (id: string, title: string, engine: LocalSpeech) => void, capacity = measureSpeechHeadroom) {
  const engines = new Map<string, LocalSpeech>();
  const processModels = new Map<string, LocalSpeechId>();
  const drivers = LOCAL_SPEECH_MODELS.map(model => {
    const driver = createDriver(model, bundledDir, packages);
    const engine = driver.engine;
    engine.onProcessChange = () => onProcessChange(model.id, model.name, engine);
    engines.set(model.id, engine);
    processModels.set(model.id, model.id);
    const secondId = synthesisProcess(model.id, 1);
    if (secondId !== model.id) {
      const second = createDriver(model, bundledDir, packages).engine;
      second.onProcessChange = () => onProcessChange(secondId, model.name + ' · 2', second);
      engines.set(secondId, second);
      processModels.set(secondId, model.id);
    }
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

  async function allowParallel(model: LocalSpeechId) {
    const secondary = synthesisProcess(model, 1);
    if (model === secondary) return false;
    const allowed = await capacity();
    if (!allowed) engines.get(secondary)?.closeIfIdle();
    return allowed;
  }

  const lifecycle = new Map(LOCAL_SPEECH_MODELS.map(model => {
    const workers = [...engines].filter(([id]) => processModels.get(id) === model.id).map(([, engine]) => engine);
    let generation = 0;
    return [model.id, {
      async warm(voice: string) {
        const request = ++generation;
        await Promise.all([workers[0].warm(voice), workers[1] && allowParallel(model.id).then(allowed => {
          if (allowed && request === generation) return workers[1].warm(voice);
        })]);
      },
      close() { generation++; for (const engine of workers) engine.close(); },
    }] as const;
  }));
  return { engines, processModels, lifecycle, listModels, allowParallel };
}
