export type ThemeDecisionOptions={input:unknown;questions:{id:string;question:string}[]};
export type ThemeDecisionResult={model:string;answers:{id:string;probability:number}[];inputTokens:number;outputTokens:number;elapsedMs:number};
export const THEME_AI_TIMEOUT_MS = 600000;
export type ThemeTextAgentOptions = {
  systemPrompt?: string;
  input: string;
  name?: string;
  modelId?: string | null;
  reasoningLevel?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'auto' | null;
  maxTokens?: number;
  tools?: readonly [];
};
export type ThemeAgentOptions = Omit<ThemeTextAgentOptions, 'tools'> & {
  tools?: readonly string[];
  maxLoops?: number;
  scope?: 'account' | 'chat';
};
export type ThemeImageOptions = { prompt: string; aspectRatio?: string; references?: string[] };
export type ThemeAiEvent = { type: 'text' | 'reasoning' | 'status'; text: string };
export type ThemeAgentResult = {
  text: string;
  aborted: boolean;
  usage: unknown | null;
  toolsGranted?: string[];
  toolsRejected?: string[];
};
export type ThemeGeneratedImage = {
  assetId: number;
  url: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  promptUsed: string;
  preview: {
    source: string;
    base64: string;
    mimeType: 'image/webp';
    width: number;
    height: number;
  };
};
export type ThemeAiRequest = {
  method: 'ai';
  requestId: string;
  scopeId: string;
  operation: 'runAgent' | 'generateImage' | 'runDecision';
  params: Record<string, unknown>;
};
export type ThemeRequestContext = {
  signal: AbortSignal;
  onProgress: (event: ThemeAiEvent) => void;
};
const text = (value: unknown, max: number, blank = false) =>
  typeof value === 'string' && value.length <= max && (blank || !!value.trim());
export function parseThemeAiRequest(value: unknown): ThemeAiRequest | null {
  const input = value as ThemeAiRequest;
  if (
    !input ||
    input.method !== 'ai' ||
    !text(input.requestId, 100) ||
    !text(input.scopeId, 2000) ||
    !input.params ||
    typeof input.params !== 'object' ||
    Array.isArray(input.params)
  )
    return null;
  const p = input.params;
  try {
    if (JSON.stringify(p).length > 2 * 1024 * 1024) return null;
  } catch {
    return null;
  }
  if (input.operation === 'runAgent') {
    if (
      !text(p.input, 1024 * 1024) ||
      (p.systemPrompt !== undefined && !text(p.systemPrompt, 1024 * 1024, true)) ||
      (p.name !== undefined && !text(p.name, 80)) ||
      (p.modelId !== undefined && p.modelId !== null && !text(p.modelId, 200)) ||
      (p.reasoningLevel !== undefined &&
        p.reasoningLevel !== null &&
        !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'auto'].includes(
          String(p.reasoningLevel),
        )) ||
      (p.maxTokens !== undefined &&
        (!Number.isInteger(p.maxTokens) ||
          Number(p.maxTokens) < 256 ||
          Number(p.maxTokens) > 65536)) ||
      (p.tools !== undefined && (!Array.isArray(p.tools) || p.tools.length !== 0)) ||
      p.maxLoops !== undefined ||
      p.scope !== undefined
    )
      return null;
  } else if(input.operation === 'runDecision') {
    if(p.input===undefined||JSON.stringify(p.input).length>120000||!Array.isArray(p.questions)||!p.questions.length||p.questions.length>20||new Set(p.questions.map((q:any)=>q?.id)).size!==p.questions.length||p.questions.some((q:any)=>!q||typeof q.id!=='string'||!/^[a-z][a-z0-9_]{0,63}$/.test(q.id)||!text(q.question,1000)))return null;
  } else if (input.operation === 'generateImage') {
    if (
      !text(p.prompt, 20000) ||
      (p.aspectRatio !== undefined && !text(p.aspectRatio, 32)) ||
      (p.references !== undefined &&
        (!Array.isArray(p.references) ||
          p.references.length > 4 ||
          !p.references.every(
            (url) =>
              typeof url === 'string' && /^\/(?:api\/v1\/images|uploads)\/[^/?#\\]+$/.test(url),
          )))
    )
      return null;
  } else return null;
  return input;
}
