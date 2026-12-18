import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { DirectToolImage } from '../src/services/tools/image-input.js';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-describe-image-'));
process.env.API_DB_PATH = path.join(tempDir, 'test.db');
process.env.UPLOADS_DIR = path.join(tempDir, 'uploads');
process.env.ENCRYPTION_KEY = 'describe-image-test-key';

const { imageToolSchema } = await import('../src/services/tools/images/tool-schema.js');
const { buildDescribeImageTool, describeImageTool } = await import('../src/services/tools/images/describe-image.js');
const { getModularTool } = await import('../src/services/tools/registry.js');
const { db } = await import('../src/db.js');
const { normalizeTokenUsage, runTool, refreshConfiguredModels, sendMessageThroughAi } = await import('../src/services/ai.js');
const { importModelKey, updateModelSettings } = await import('../src/services/model-settings.js');

const { initSubagentRunner, runSubagent } = await import('../src/services/subagents/runner.js');
const originalFetch = globalThis.fetch;

try {
  const definition = buildDescribeImageTool();
  assert.deepEqual(definition.function.parameters.required, ['question']);
  const vision = imageToolSchema(definition, true);
  const helperSchema = imageToolSchema(vision, false);
  assert.deepEqual(Object.keys(helperSchema.function.parameters.properties).sort(), ['file_path', 'image_mode', 'image_url', 'question']);
  assert.doesNotMatch(helperSchema.function.description, /zoom|crop|coordinates|width|height/i);
  assert.deepEqual(Object.keys(vision.function.parameters.properties).sort(), ['file_path', 'height', 'image_url', 'width', 'x', 'y']);
  assert.match(vision.function.description, /To zoom/);
  assert.deepEqual(imageToolSchema(helperSchema, true), vision);
  assert.equal(getModularTool('describe_image'), describeImageTool);

  db.prepare("INSERT INTO users (id, name, status, plan, is_admin) VALUES (1, 'Owner', 'approved', 'free', 1)").run();
  const { updateMemoryPreferences } = await import('../src/services/memory-preferences.js');
  updateMemoryPreferences(1, { automatic_memory: false });
  const imageUrl = 'https://192.0.2.1/photo.png';
  const png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: 'red' },
  }).png().toBuffer();
  let downloads = 0;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), imageUrl);
    downloads++;
    return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
  };

  const context = { userId: 1, timezoneOffset: 0 };
  const args = { question: 'Read the text', image_url: imageUrl };
  const directImageSink = { items: [] as DirectToolImage[] };

  const visionContext = { ...context, currentModelSupportsVision: true, directImageSink };
  const result = JSON.parse(await describeImageTool.handler(args, visionContext));
  assert.equal(result.status, 'loaded_for_direct_view', result.message);
  assert.equal(result.images_loaded, 1);
  assert.equal(result.crop_url, undefined);
  assert.match(result.image_url, /^\/api\/v1\/images\//);
  assert.equal(downloads, 1);
  assert.deepEqual(directImageSink.items, [{
    base64: png.toString('base64'),
    mimeType: 'image/png',
    question: 'Image',
    localUrl: result.image_url,
  }]);

  const oldArgs = { question: 'Inspect the stored photo', image_url: result.image_url, mode: 'description' };
  const stored = JSON.parse(await describeImageTool.handler(oldArgs, visionContext));
  assert.equal(stored.status, 'loaded_for_direct_view', stored.message);
  assert.equal(directImageSink.items[1].question, 'Image');
  assert.equal(downloads, 1, 'a stored image URL should not trigger a network request');

  for (const invalidArgs of [{}, { question: 'Read the text' }]) {
    assert.equal(JSON.parse(await describeImageTool.handler(invalidArgs, visionContext)).status, 'error');
  }
  assert.equal(JSON.parse(await describeImageTool.handler(args, {
    ...visionContext, directImageSink: undefined,
  })).status, 'error');

  // A small mark at the far edge must survive the 2048px delivery limit.
  const { saveImageAsset } = await import('../src/services/media-assets.js');
  const crop = { x: 2997, y: 1, width: 3, height: 2 };
  const wide = await sharp({ create: { width: 3000, height: 8, channels: 3, background: 'black' } })
    .composite([{ input: png, left: 2997, top: 1 }]).png().toBuffer();
  const saved = await saveImageAsset({ userId: 1, data: wide, kind: 'generated' });
  const region = { ...crop, image_url: saved.url };
  let preview: any;
  const zoom = JSON.parse(await describeImageTool.handler(region, { ...visionContext, onImageViews: views => { preview = views; } }));
  assert.deepEqual(zoom.original, { width: 3000, height: 8 });
  assert.deepEqual(preview[0].crop, crop);
  assert.equal(preview[0].url, saved.url);
  assert.equal(zoom.image_url, saved.url);
  assert.match(zoom.crop_url, /^\/api\/v1\/images\//);
  assert.equal(zoom.crop_url, preview[0].detail_url);
  assert.ok(zoom.crop_expires_at > Date.now() / 1000);
  const { materializeAssetInput } = await import('../src/services/response-attachments.js');
  const fragment = await materializeAssetInput(1, { url: zoom.crop_url });
  assert.equal(fragment.buffer.toString('base64'), directImageSink.items.at(-1)!.base64);
  await assert.rejects(materializeAssetInput(2, { url: zoom.crop_url }), /not_owned/);
  assert.equal(JSON.stringify(preview).includes('base64'), false);
  const bytes = directImageSink.items.at(-1)!.base64;
  const { data, info } = await sharp(Buffer.from(bytes, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [3, 2]);
  assert.deepEqual([...data.slice(0, 9)], [255, 0, 0, 255, 0, 0, 0, 0, 0]);
  const helper = JSON.parse(await describeImageTool.handler({ ...region, question: 'Color?' }, {
    ...context, runVisionCompletion: async (request: any) => {
      assert.equal(request.messages[1].content[1].image_url.url, 'data:image/png;base64,' + bytes);
      return { response: { choices: [{ message: { content: 'Red' } }] } };
    },
  }));
  assert.equal(helper.vision_result, 'Red');
  const before = directImageSink.items.length;
  for (const invalid of [{ x: -1 }, { y: 1.5 }, { width: 4 }, { height: 0 }, { x: undefined }]) {
    assert.equal(JSON.parse(await describeImageTool.handler({ ...region, ...invalid }, visionContext)).status, 'error');
  }
  assert.equal(JSON.parse(await describeImageTool.handler(region, { ...visionContext, userId: 2 })).status, 'error');
  let localReads = 0;
  const legacy = { ...visionContext, readLocalImage: async () => {
    localReads++;
    return { image_base64: png.toString('base64'), mime_type: 'image/png' };
  } };
  assert.match(JSON.parse(await describeImageTool.handler({ file_path: saved.url }, legacy)).message, /image_url/);
  assert.equal(localReads, 0);
  assert.match(JSON.parse(await describeImageTool.handler({ file_path: 'C:/image.png', ...crop }, legacy)).message, /desktop_image_crop_unavailable/);
  assert.equal(directImageSink.items.length, before);

  const turned = await sharp(wide).withMetadata({ orientation: 6 }).png().toBuffer();
  const upright = JSON.parse(await describeImageTool.handler({ x: 5, y: 2997, width: 2, height: 3 }, {
    ...visionContext, userImages: [{ base64: turned.toString('base64'), mimeType: 'image/png' }],
  }));
  assert.ok(upright.crop_url, 'crop can be shared without the work log');
  assert.deepEqual(upright.original, { width: 8, height: 3000 });
  const rotated = await sharp(Buffer.from(directImageSink.items.at(-1)!.base64, 'base64')).removeAlpha().raw().toBuffer();
  assert.deepEqual([...rotated.slice(0, 3)], [255, 0, 0]);

  // The model sees a 2048px preview, but crops and downloads use the stored 4K source.
  const { saveChatPhotos } = await import('../src/services/media-assets.js');
  const { prepareChatVision } = await import('../src/services/tools/images/inspect-images.js');
  const photo = await sharp({ create: { width: 4096, height: 128, channels: 3, background: 'black' } })
    .composite([{ input: png, left: 4094, top: 126 }]).png().toBuffer();
  const photos = await saveChatPhotos(1, [{ base64: photo.toString('base64'), mimeType: 'image/png' }]);
  const photoUrl = photos.userImages![0].url;
  assert.ok((await materializeAssetInput(1, { url: photoUrl })).buffer.equals(photo));
  const block = { type: 'image_url', image_url: { url: 'data:image/png;base64,' + photos.images![0].base64 } };
  await prepareChatVision([{ role: 'user', content: [block] }]);
  const delivered = await sharp(Buffer.from(block.image_url.url.split(',')[1], 'base64')).metadata();
  assert.deepEqual([delivered.width, delivered.height], [2048, 64]);
  const selection = { x: 2047, y: 63, width: 1, height: 1 };
  const picked = JSON.parse(await describeImageTool.handler({ image_url: photoUrl, ...selection }, {
    ...visionContext, onImageViews: views => { preview = views; },
  }));
  assert.deepEqual(picked.preview, { width: 2048, height: 64 });
  assert.deepEqual(preview[0].crop, { x: 4094, y: 126, width: 2, height: 2 });
  const exact = (await materializeAssetInput(1, { url: picked.crop_url })).buffer;
  assert.ok((await sharp(exact).removeAlpha().raw().toBuffer()).equals(await sharp(png).raw().toBuffer()));

  const baseUrl = 'https://image-provider.test/v1';
  const apiKeyId = importModelKey('Fake provider', 'image-test-key');
  const model = {
    id: 'image-model',
    uniqueId: 'image-model',
    model: 'image-test-upstream',
    baseUrl,
    apiKeyId,
    accessMode: 'all',
    supportsTools: true,
  } as const;
  const helperModel = {
    ...model,
    id: 'helper-model',
    uniqueId: 'helper-model',
    model: 'image-helper-upstream',
    supportsVision: true,
  };
  updateModelSettings({ visionModel: helperModel });
  refreshConfiguredModels();

  const imagePart = {
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${png.toString('base64')}` },
  };
  const description = 'The image is red.';
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
  let helperCalls = 0;
  const describeImage = (payload: Record<string, any>) => {
    assert.equal(payload.model, helperModel.model);
    assert.deepEqual(payload.messages.at(-1).content, [
      { type: 'text', text: oldArgs.question },
      imagePart,
    ]);
    helperCalls++;
    return Response.json({ choices: [{ message: { role: 'assistant', content: description } }], usage });
  };
  const assertDescription = (message: { role: string; content: string }) => {
    assert.equal(message.role, 'tool');
    assert.deepEqual(JSON.parse(message.content), {
      status: 'success', images_analyzed: 1, vision_result: description, image_url: result.image_url, original: { width: 2, height: 2 },
    });
  };
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), `${baseUrl}/chat/completions`);
    return describeImage(JSON.parse(String(init?.body)));
  };

  for (const supportsVision of [false, true]) {
    const previousHelperCalls = helperCalls;
    const callArgs = { ...oldArgs, mode: supportsVision ? 'description' : 'direct' };
    let completions = 0;
    initSubagentRunner({
      runCompletion: async (_mode, payload) => {
        completions++;
        if (completions === 1) {
          assert.deepEqual(payload.tools, [imageToolSchema(definition, supportsVision)]);
          return { response: { choices: [{ message: {
            content: null,
            tool_calls: ['first', 'second'].map(id => ({
              id,
              type: 'function',
              function: { name: 'describe_image', arguments: JSON.stringify(callArgs) },
            })),
          } }] } };
        }
        assert.equal(completions, 2);
        const messages = payload.messages as Array<{ role: string; content: string }>;
        if (supportsVision) {
          assert.deepEqual(messages.slice(-3).map(message => message.role), ['tool', 'tool', 'user']);
          assert.deepEqual(messages.at(-1)?.content, [
            { type: 'text', text: 'Image 1: Image\nImage 2: Image' },
            imagePart,
            imagePart,
          ]);
        } else {
          messages.slice(-2).forEach(assertDescription);
        }
        return { response: { choices: [{ message: { content: 'Image inspected' } }] } };
      },
      runTool,
      throwIfAborted: (signal) => signal?.throwIfAborted(),
      withAbort: async (promise) => promise,
      toolDefinitions: [definition],
      modelSupportsVision: () => supportsVision,
      normalizeTokenUsage,
    });
    const response = await runSubagent({
      agent: {
        name: 'image_test',
        description: 'Inspect an image',
        systemPrompt: 'Inspect an image',
        sharedTools: ['describe_image'],
        maxLoops: 4,
      },
      task: 'Inspect the stored photo',
      ctx: { ...context, isDesktop: false, runtimeToolDefs: [imageToolSchema(definition, !supportsVision)] },
    });
    assert.equal(response.answer, 'Image inspected');
    assert.equal(response.toolCallsHistory.length, 2);
    assert.equal(helperCalls - previousHelperCalls, supportsVision ? 0 : 2);
  }

  for (const supportsVision of [false, true]) {
    const previousHelperCalls = helperCalls;
    const callArgs = { ...oldArgs, mode: supportsVision ? 'description' : 'direct' };
    updateModelSettings({ manualModels: [{ ...model, supportsVision }] });
    refreshConfiguredModels();
    const requests: Array<Record<string, any>> = [];
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), `${baseUrl}/chat/completions`);
      const payload = JSON.parse(String(init?.body));
      if (payload.model === helperModel.model) return describeImage(payload);
      assert.equal(payload.model, model.model);
      requests.push(payload);
      const toolCall = requests.length === 1 ? {
        id: 'describe-photo',
        type: 'function',
        function: { name: 'describe_image', arguments: JSON.stringify(callArgs) },
      } : undefined;
      const message = toolCall
        ? { role: 'assistant', content: null, tool_calls: [toolCall] }
        : { role: 'assistant', content: 'Finished' };
      const finishReason = toolCall ? 'tool_calls' : 'stop';
      if (!payload.stream) {
        return Response.json({ choices: [{ message, finish_reason: finishReason }], usage });
      }
      const delta = toolCall ? { ...message, tool_calls: [{ index: 0, ...toolCall }] } : message;
      const chunk = { id: 'image-test', object: 'chat.completion.chunk', created: 1, model: payload.model };
      const events = [
        { ...chunk, choices: [{ index: 0, delta, finish_reason: null }] },
        { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] },
        { ...chunk, choices: [], usage },
      ];
      const stream = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
      return new Response(stream + 'data: [DONE]\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    await sendMessageThroughAi(1, 'Inspect the stored photo', undefined, {
      preferredModel: model.uniqueId,
      forcePro: true,
      skipHistory: true,
      countAsUserMessage: false,
      allowedTools: ['describe_image'],
    });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0].tools, [imageToolSchema(definition, supportsVision)]);
    assert.equal(helperCalls - previousHelperCalls, supportsVision ? 0 : 1);
    const input = requests[1].messages.at(-1);
    if (supportsVision) {
      assert.equal(input.role, 'user');
      assert.deepEqual(input.content, [
        { type: 'text', text: 'Image 1: Image' },
        imagePart,
      ]);
    } else {
      assertDescription(input);
    }
  }

  console.log('describe-image tests passed');
} finally {
  globalThis.fetch = originalFetch;
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
