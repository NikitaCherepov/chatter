import * as fs from 'node:fs';
import * as path from 'node:path';

function findPiperModelInFolder(folderPath: string) {
  if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) return null;

  const files = fs.readdirSync(folderPath).filter((file) => file.endsWith('.onnx'));
  for (const file of files) {
    const modelFile = path.join(folderPath, file);
    const configFile = `${modelFile}.json`;
    if (!fs.existsSync(configFile)) {
      console.error('[tts:piper] config not found for model:', modelFile);
      continue;
    }
    if (fs.statSync(configFile).size === 0) {
      console.error('[tts:piper] config is empty for model:', modelFile);
      continue;
    }
    return modelFile;
  }

  return null;
}

export function resolvePiperModel(voicesDir: string, voiceId?: string) {
  if (voiceId && /^[a-z0-9_-]+$/i.test(voiceId)) {
    const selected = findPiperModelInFolder(path.join(voicesDir, voiceId));
    if (selected) return selected;

    console.warn('[tts:piper] selected voice is unavailable; falling back:', voiceId);
  }

  const defaultModel = findPiperModelInFolder(path.join(voicesDir, 'ruslan'));
  if (defaultModel) return defaultModel;

  const voiceFolders = fs.readdirSync(voicesDir).sort();
  for (const folder of voiceFolders) {
    const modelFile = findPiperModelInFolder(path.join(voicesDir, folder));
    if (modelFile) return modelFile;
  }

  return null;
}

export function listPiperVoices(voicesDir: string) {
  if (!fs.existsSync(voicesDir)) return [];

  return fs.readdirSync(voicesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-z0-9_-]+$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const modelFile = findPiperModelInFolder(path.join(voicesDir, entry.name));
      if (!modelFile) return [];

      try {
        const config = JSON.parse(fs.readFileSync(`${modelFile}.json`, 'utf8')) as {
          dataset?: string;
          language?: { code?: string; name_english?: string };
        };
        const dataset = `${config.dataset || entry.name}`.trim();
        const name = dataset
          .split(/[_-]+/)
          .filter(Boolean)
          .map((part) => part.toLowerCase() === 'hfc'
            ? 'HFC'
            : part.charAt(0).toUpperCase() + part.slice(1))
          .join(' ') || entry.name;
        return [{
          id: entry.name,
          name,
          lang: `${config.language?.code || 'und'}`.replace(/_/g, '-'),
        }];
      } catch (error) {
        console.error('[tts:piper] failed to read voice config:', modelFile, error);
        return [];
      }
    });
}
