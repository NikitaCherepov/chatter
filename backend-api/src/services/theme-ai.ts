import {runDecision} from './decision-runner.js';
import type express from 'express';
import fs from 'node:fs';
import sharp from 'sharp';
import { runAgent, type RunAgentParams, type RunAgentResult } from './agent-runner.js';
import { runImageGeneration } from './image-generation.js';
import { getUserById } from './chats.js';
import { registerSessionRoutes, validSession, runSession } from './theme-agent-sessions.js';
import { resolveManualModel, modelContextBudget } from './ai.js';
import { getMediaAssetByUrl, saveImageAsset } from './media-assets.js';
import { resolveImageFile } from './image-storage.js';
type AgentInput = {
  input: string;
  sessionScope?: string;
  sessionId?: string;
  requestId?: string;
  systemPrompt?: string;
  name?: string;
  modelId?: string | null;
  reasoningLevel?: RunAgentParams['reasoningLevel'];
  maxTokens?: number;
  tools?: never[];
};
type Event = { type: 'text' | 'reasoning' | 'status'; text: string };
export function parseThemeAgentInput(raw: unknown): AgentInput {
  const p = raw as AgentInput;
  if (
    !p ||
    typeof p !== 'object' ||
    Array.isArray(p) ||
    typeof p.input !== 'string' ||
    !p.input.trim() ||
    p.input.length > 1024 * 1024 ||
    (p.systemPrompt !== undefined &&
      (typeof p.systemPrompt !== 'string' || p.systemPrompt.length > 1024 * 1024)) ||
    (p.name !== undefined &&
      (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 80)) ||
    (p.modelId !== undefined &&
      p.modelId !== null &&
      (typeof p.modelId !== 'string' || !p.modelId.trim() || p.modelId.length > 200)) ||
    (p.reasoningLevel !== undefined &&
      p.reasoningLevel !== null &&
      !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'auto'].includes(p.reasoningLevel)) ||
    (p.maxTokens !== undefined &&
      (!Number.isInteger(p.maxTokens) || p.maxTokens < 256 || p.maxTokens > 65536))
  )
    throw new Error('ai_invalid_request');
  if (p.tools !== undefined && (!Array.isArray(p.tools) || p.tools.length))
    throw new Error('ai_tools_unavailable');
  if ((p.sessionId !== undefined || p.requestId !== undefined || p.sessionScope !== undefined) && !validSession(p)) throw Error('ai_invalid_request');
  return p;
}
function approved(userId: number) {
  const user = getUserById(userId);
  if (!user || (user.status !== 'approved' && user.is_admin !== 1))
    throw new Error('user_not_approved');
  return user;
}
export async function runThemeAgent(
  userId: number,
  raw: unknown,
  onEvent: (event: Event) => void,
  signal: AbortSignal,
  runner: (params: RunAgentParams) => Promise<RunAgentResult> = runAgent,
) {
  const p = parseThemeAgentInput(raw),
    user = approved(userId);
  if (
    p.modelId &&
    !resolveManualModel(p.modelId, user.is_admin === 1 || user.role === 'admin', userId)
  )
    throw new Error('ai_model_unavailable');
  const params: RunAgentParams = {
    userId,
    name: p.name ?? 'theme-agent',
    systemPrompt: p.systemPrompt ?? 'Respond to the user request.',
    input: p.input,
    preferredModel: p.modelId,
    reasoningLevel: p.reasoningLevel,
    maxTokens: p.maxTokens,
    maxLoops: 1,
    tools: [],
    signal,
    onStreamToken: (text) => onEvent({ type: 'text', text }),
    onReasoningStream: (text) => onEvent({ type: 'reasoning', text }),
    onToolStatus: (text) => onEvent({ type: 'status', text }),
  };
  if(validSession(p))return runSession(p,params,modelContextBudget(user,p.modelId === undefined ? user.preferred_model : p.modelId),runner);
  const result = await runner(params);
  signal.throwIfAborted();
  return { text: result.finalText, aborted: result.aborted, usage: result.usage };
}
export async function generateThemeImage(
  userId: number,
  raw: unknown,
  signal: AbortSignal,
  generator = runImageGeneration,
) {
  approved(userId);
  const p = raw as { prompt: string; aspectRatio?: string; references?: string[] };
  if (
    !p ||
    typeof p.prompt !== 'string' ||
    !p.prompt.trim() ||
    p.prompt.length > 20000 ||
    (p.aspectRatio !== undefined &&
      (typeof p.aspectRatio !== 'string' || p.aspectRatio.length > 32)) ||
    (p.references !== undefined &&
      (!Array.isArray(p.references) ||
        p.references.length > 4 ||
        p.references.some(
          (url) =>
            typeof url !== 'string' || !/^\/(?:api\/v1\/images|uploads)\/[^/?#\\]+$/.test(url),
        )))
  )
    throw new Error('ai_invalid_request');
  const references = p.references?.map((url) => {
    const asset = getMediaAssetByUrl(url);
    if (
      !asset ||
      asset.user_id !== userId ||
      !asset.mime_type.startsWith('image/') ||
      asset.size_bytes > 10 * 1024 * 1024
    )
      throw new Error('ai_image_unavailable');
    const file = resolveImageFile(asset.storage_filename);
    if (!file) throw new Error('ai_image_unavailable');
    return { base64: fs.readFileSync(file).toString('base64'), mimeType: asset.mime_type };
  });
  const result = await generator(userId, p.prompt, references, p.aspectRatio, signal);
  if (!result.ok) throw new Error((result as { error: string }).error);
  signal.throwIfAborted();
  const bytes = Buffer.from(result.image_base64, 'base64');
  const preview = await sharp(bytes)
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  signal.throwIfAborted();
  const saved = await saveImageAsset({
    userId,
    data: bytes,
    retention: 'temporary',
    kind: 'generated',
  });
  const base64 = preview.data.toString('base64');
  return {
    assetId: saved.id,
    url: saved.url,
    mimeType: saved.mime_type,
    width: saved.width,
    height: saved.height,
    promptUsed: result.prompt_used,
    preview: {
      source: 'data:image/webp;base64,' + base64,
      base64,
      mimeType: 'image/webp' as const,
      width: preview.info.width,
      height: preview.info.height,
    },
  };
}
export function registerThemeAiRoutes(
  app: ReturnType<typeof express>,
  accountId: (req: any) => number,
  deps: { agent?: typeof runThemeAgent; image?: typeof generateThemeImage;decision?: typeof runDecision } = {},
) {
  registerSessionRoutes(app,accountId);
  app.post('/api/v1/ai/decision',async(req,res)=>{
    const controller=new AbortController(),close=()=>controller.abort();
    res.once('close',close);
    try{
      const body=req.body;
      if(!body||body.input===undefined||!Array.isArray(body.questions)||body.questions.some((q:any)=>!q||typeof q.id!=='string'||typeof q.question!=='string'))throw Error('decision_invalid_questions');
      const result=await(deps.decision??runDecision)({userId:accountId(req),purpose:'theme',input:body.input,questions:body.questions,signal:controller.signal});
      if(!res.destroyed)res.json(result);
    }catch(error:any){if(!res.destroyed)res.status(422).json({error:controller.signal.aborted?'ai_canceled':error?.message??'decision_failed'});}
    finally{res.removeListener('close',close);}
  });
  app.post('/api/v1/ai/run-agent', async (req, res) => {
    res.setTimeout(600000);
    let input: AgentInput;
    try {
      input = parseThemeAgentInput(req.body);
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }
    const controller = new AbortController();
    const signal = controller.signal;
    const deadline = setTimeout(() => controller.abort(), 600000);
    const close = () => controller.abort();
    res.once('close', close);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const send = (event: { type: string; text?: string; [key: string]: unknown }) => {
      if (event.type === 'status' && (event.text === 'context.compacting' || event.text === 'context.compacted'))
        deadline.refresh();
      if (!res.destroyed && !res.writableEnded)
        res.write('data: ' + JSON.stringify(event) + '\n\n');
    };
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
    }, 15000);
    try {
      send({ type: 'status', text: 'running' });
      const result = await (deps.agent ?? runThemeAgent)(accountId(req), input, send, signal);
      send({ type: 'done', result });
    } catch (error: any) {
      send({
        type: 'error',
        error: signal.aborted ? 'ai_canceled' : (error?.message ?? 'ai_failed'),
      });
    } finally {
      clearTimeout(deadline);
      clearInterval(heartbeat);
      res.removeListener('close', close);
      res.end();
    }
  });
  app.post('/api/v1/ai/generate-image', async (req, res) => {
    res.setTimeout(600000);
    const controller = new AbortController(),
      close = () => controller.abort(),
      signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]);
    res.once('close', close);
    try {
      const result = await (deps.image ?? generateThemeImage)(accountId(req), req.body, signal);
      if (!res.destroyed) res.json(result);
    } catch (error: any) {
      if (!res.destroyed)
        res
          .status(error?.message === 'ai_invalid_request' ? 400 : 422)
          .json({ error: signal.aborted ? 'ai_canceled' : (error?.message ?? 'ai_image_failed') });
    } finally {
      res.removeListener('close', close);
    }
  });
}
