import { getSpeechRecognitionSource } from './speechRecognition';

// Feed ordered pieces of the same MediaRecorder file. Only its first piece contains the WebM header.
export function startStreamingDictation(language: string, show: (text: string) => void) {
  const api = window.electronAPI;
  const source = getSpeechRecognitionSource();
  if (source === 'server' || !api?.streamWhisper) return;
  const id = crypto.randomUUID();
  let active = true;
  let previous = '';
  let queue = api.streamWhisper(id, 'start', language, undefined, source).then(result => { if (result === null) active = false; })
    .catch(() => { active = false; });
  const cancel = () => {
    if (!active) return;
    active = false;
    void api.streamWhisper(id, 'cancel').catch(() => {});
  };
  return {
    source,
    language,
    cancel,
    push(blob: Blob) {
      queue = queue.then(async () => {
        if (!active) return;
        const data = await blob.arrayBuffer();
        if (!active) return;
        const text = await api.streamWhisper(id, 'chunk', undefined, data);
        if (text === null) cancel();
        else if (active && text && text !== previous) { previous = text; show(text); }
      }).catch(cancel);
    },
    async finish() {
      await queue;
      if (!active) return null;
      try { return await api.streamWhisper(id, 'finish'); }
      catch { return null; }
      finally { cancel(); }
    },
  };
}
