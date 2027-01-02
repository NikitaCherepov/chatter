import { DEVICE_SCOPE } from './storage-identity';
import { localAvailable, localPilot, restoreLocal, rememberLocal, startLocalBackend, registerLocalShutdown, type LocalServices } from './local-pilot';
import { adminAsset } from './local-admin';
import { desktopDisplays, EffectDesktop, geometryHelper } from './effect-desktop';
import { configureChatWindows, detachedBounds } from './chat-windows';
import { LocalTerminals } from './terminal';
import { encodeDictationWav, StreamingDictation } from './streaming-dictation';
import { audioFileHandler } from './audio-file';
import { TranscriptArchive, transcriptScheme } from './transcript-archive';
import { IncomingVoice, decodeIncomingVoiceWav, MAX_INCOMING_VOICE_PCM } from './incoming-voice';
import { SpeechModels, type OptionalSpeechModel, type SpeechModelAction, type SpeechModelId } from './speech-models';
import { LocalModelPackages, type LocalModelPackageId } from './local-model-packages';
import { LocalModelRuntime } from './local-model-runtime';
import type { ModelPackageAction } from './model-packages';
import { GigaDictationPool } from './gigaam-dictation';
import { LocalWhisper } from './local-whisper';
import { createLocalSpeechEngines } from './local-speech-engines';
import { SpeechWarmup, type SpeechWarmupSettings } from './speech-warmup';
import { DictationWarmup, type DictationWarmupSettings } from './dictation-warmup';
import { speechProcessMemory } from './speech-process-memory';
import { downloadableSpeechModel } from './local-speech-catalog';
import { type DesktopDrop, NativeWidgetWindows, nativeWidgetWindowOptions, taskbarWidgetAppId } from './native-widget-windows';
import { readLocalImage } from './local-image';
import { pathToFileURL } from 'node:url';
import { captureSampleThumbnail } from './preview-capture';
import { inspectTheme } from './theme-inspection';
import { WidgetCaptures, widgetCaptureWindowOptions } from './widget-capture';
import { parseRuntimeResourceEvent } from './runtime-services-types';
import { dispatchCustomTool } from './custom-tool-registration';
import { ExtensionChannels } from './extension-channels';
import { WidgetNativeTools, WIDGET_TOOL_KEY } from './widget-native-tools';
import type { WidgetNativeCommand } from './widget-native-tools-types';
import { EmbeddedWidgets, EMBEDDED_WIDGET_SCHEME, runtimeWidgetProfile, widgetBuildError, widgetCardError } from './embedded-widgets';
import { overlayOnly, widgetEffectProfile } from './widget-effects';
import { checkWidgetTypes } from './widget-typecheck';
import { compileEffect, EFFECT_SCHEME, effectDocument } from './native-effect-frame';
import { WidgetStore, widgetStorageId, type WidgetInstance } from './widgets';
import { createWidgetTrayIcon } from './widget-tray-icon';
import { widgetPlacementOptions } from './widget-placements';
import { WIDGET_PREVIEW_PRESETS, DEFAULT_WIDGET_SIZE, WIDGET_SHAPES, normalizeWidgetShape, widgetPreset, type WidgetShape } from './widget-shape';
import {ThemeToolHosts} from './theme-tool-hosts';
import {TOOL_CATALOG} from './tool-surfaces-types';
import { app, BrowserWindow, MessageChannelMain, clipboard, desktopCapturer, dialog, ipcMain, Menu, Notification, powerMonitor, protocol, screen, session, shell, Tray, type OpenDialogOptions } from 'electron';
import { normalRendererState, RendererRecovery } from './renderer-recovery';
import { desktopUpdateSize } from './desktop-update-size';
import { getAppCacheDir } from 'electron-updater/out/AppAdapter';
import { autoUpdater, type UpdateInfo } from 'electron-updater';
import { ThemeStorage } from './theme-storage';
import {safeStorage} from 'electron';
import {LocalMcpManager} from './local-mcp';
import { registerSkillIpc } from './local-skills';
import { readGithubMcpManifest } from './local-mcp-runtime';
import type { LocalMcpInstallPhase } from './local-mcp-spec';
import dotenv from 'dotenv';
import * as path from 'path';
import * as fs from 'fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as os from 'os';
import { execFile, spawn } from 'child_process';
import { executeForegroundCommand } from './command-output';
import { commandEnvironment } from './command-environment';
import util from 'util';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegStatic from 'ffmpeg-static';
import { WakeWordOnnxService } from './wakeword';
import { ConversationTurnDetector, ConversationTurnModels } from './conversation-turn';
import { connectChatGptOnDesktop } from './chatgpt-auth';
import { getTextMenuItems, type TextMenuAction } from './text-context-menu';
import { editFileLines } from './file-edit';
import { getMessageFilePath } from './message-file-link';
import { isValidZoomLevel, readZoomLevel, saveZoomLevel } from './zoom-settings';
import { BrowserTabs } from './browser-tabs';
import { ChatterBrowser, type BrowserControlPayload, type BrowserSearchPayload, type GoogleAiPayload } from './browser';
import { buildBrowserIdentity } from './browser-identity';
import { BrowserPreviewSession, type BrowserPreviewPayload, type BrowserPreviewSource } from './browser-preview';
import { InteractivePreviews } from './interactive-preview';
import { AppearancePackages } from './appearance-packages';
import { ThemeThumbnailCache, thumbnailIdentity } from './theme-thumbnail-cache';
import { AppearanceDraftReader } from './appearance-draft-reader';
import { thumbnailPreviewInput } from './theme-thumbnail-input';
import { thumbnailDemoState } from './theme-thumbnail-demo';
import { UiInspections, inspectionSize } from './ui-inspection';
import { createHash, randomUUID } from 'node:crypto';
import { AttachmentPicker } from './attachment-picker';
import { INTERACTIVE_SCHEME, validateInteractiveInput } from './interactive-document';
import type { InteractivePlacement } from './interactive-types';
import type { AppearanceShellState } from './appearance-shell-types';
import { LocalAppearanceStore, openAppearanceWorkspace, saveAppearanceLocation, copyAppearanceWorkspace, appearanceImageResponse } from './local-appearance';
import {
  BackgroundActivityRegistry,
  isSpeechProcessActivityId,
  type ActiveBackgroundActivityPreview,
  type BackgroundActivitySnapshot,
} from './background-activity-registry';

// Vite listens on IPv4. Keep the existing localhost origin (including storage)
// even when a preview server starts listening on [::1]:5173 during development.
if (!app.isPackaged) app.commandLine.appendSwitch('host-resolver-rules', 'MAP localhost:5173 127.0.0.1:5173');

const appearancePackages = new AppearancePackages(path.join(app.getPath('userData'), 'appearance-packages'), path.join(app.getPath('userData'), 'mcp'));

let localMcp:LocalMcpManager|undefined;
ipcMain.handle('clipboard:write-text', (event, text: unknown) => {
  assertTrustedIpcSender(event);
  if (typeof text !== 'string') throw new Error('clipboard_invalid_text');
  clipboard.writeText(text);
});
let localAppearanceStore: { store: LocalAppearanceStore; reader: AppearanceDraftReader; close: () => void } | undefined;
function themeStore(owner: Electron.WebContents) {
  if (localAppearanceStore) return localAppearanceStore;
  const store = openAppearanceWorkspace(app.getPath('userData'));
  store.installStarters(path.join(__dirname, '../../starters/themes'));
  const reader = new AppearanceDraftReader(store.directory);
  const stop = store.watch(ids => {
    if (!owner.isDestroyed()) owner.send('themes:changed', ids && store.draftChanges(ids));
  });
  const close = () => { stop(); reader.close(); };
  const entry = { store, reader, close };
  localAppearanceStore = entry;
  owner.once('destroyed', () => { close(); if (localAppearanceStore === entry) localAppearanceStore = undefined; });
  return entry;
}
const widgetRecovery = new WeakMap<Electron.WebContents, RendererRecovery>();
function watchWidgetOwner(owner: Electron.WebContents) {
  // Captures and isolated shells have their own timeouts.
  if (owner !== mainWindow?.webContents && !nativeWidgets.owns(owner)) return;
  let recovery = widgetRecovery.get(owner);
  if (!recovery) {
    recovery = new RendererRecovery(owner, {
      onRecovery: state => {
        console.warn('[widgets] recovering renderer', owner.id, state.reason);
        embeddedWidgets.releaseOwner(owner);
        closeWidgetPreviewStorage(owner);
        interactivePreviews.stopOwner(owner);
      },
    });
    widgetRecovery.set(owner, recovery);
  }
  recovery.watch();
  return recovery.dispose;
}

ipcMain.handle('renderer:recovery-state', event => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents) throw Error('renderer_recovery_unavailable');
  return widgetRecovery.get(event.sender)?.getState() ?? normalRendererState;
});
ipcMain.handle('renderer:recovery-enable', event => {
  if (nativeWidgets.owns(event.sender)) assertNativeWidgetSender(event);
  else {
    assertTrustedIpcSender(event);
    if (event.sender !== mainWindow?.webContents) throw Error('renderer_recovery_unavailable');
  }
  return widgetRecovery.get(event.sender)?.enableCustomUi() ?? normalRendererState;
});
let localWidgets:WidgetStore|undefined;
let nativeWidgetScope: string | null = null;
const effectToolTokens = new Set<string>();
function releaseEffectTools() {
  for (const token of effectToolTokens) widgetNativeTools.release(token);
  effectToolTokens.clear();
}
function widgetStore(owner: Electron.WebContents) {
  if (!localWidgets) {
    const store = new WidgetStore(path.join(app.getPath('userData'), 'widgets'), path.join(app.getPath('userData'), 'widget-state'),
      path.join(__dirname, '../../starters/widgets'));
    localWidgets = store;
    const close = store.watch(() => {
      if (!owner.isDestroyed()) owner.send('widgets:changed');
      refreshNativeWidgetWindows(store);
    });
    owner.once('destroyed', () => {
      close();
      if (localWidgets !== store) return;
      localWidgets = undefined;
      nativeWidgetScope = null;
      nativeWidgets.sync(null);
      syncWidgetTrayIcons([]);
    });
  }
  return localWidgets;
}
ipcMain.handle('widgets:manage', async (event, payload: any) => {
  assertTrustedIpcSender(event);
  const store = widgetStore(event.sender);
  if (payload?.action === 'capture') return widgetCaptures.capture(event.sender, payload);
  if (payload?.action === 'close-preview') {
    closeWidgetPreviewStorage(event.sender, payload.session);
    return { status: 'closed' };
  }
  if (payload?.action === 'docs') return { ...store.manage(payload.scope, payload), packages: await appearancePackages.settings() };
  if (['read-draft', 'preview', 'install', 'apply'].includes(payload?.action)) {
    const diagnose = payload.action === 'preview' && payload.diagnostics === true;
    try {
      const id = payload.action === 'read-draft' ? payload.id : payload.projectId;
      const profile = payload.installedOnly ? store.load(payload.scope).profiles.find(item => item.id === id)
        : store.projects.readDraft(id, { diagnoseShell: diagnose });
      if (profile?.shell) {
        const runtime = runtimeWidgetProfile(profile);
        const message = widgetCardError(runtime);
        if (message) {
          if (payload.action === 'read-draft') return profile;
          throw widgetBuildError([{ file: profile.shell.entry, message }]);
        }
        const effect = widgetEffectProfile(runtime);
        if (effect) await compileEffect(effect.effectSource!, effect.effectFiles, true);
        const bundle = await appearancePackages.prepare(profile.shell);
        if (bundle && !payload.installedOnly && payload.action !== 'apply')
          store.projects.writeDependencyLock(id, profile.shell, bundle.lock);
      }
      if (diagnose && payload.checkTypes === true && profile?.shell && overlayOnly(profile)) {
        const draft = store.preview(id);
        const diagnostics = await checkWidgetTypes(draft.profile.shell!.files);
        if (store.preview(id).version !== draft.version) throw Error('widget_draft_changed');
        if (diagnostics.length) throw widgetBuildError(diagnostics);
        return draft;
      }
      if (payload.action === 'preview') return store.manage(payload.scope, payload);
    } catch (error: any) {
      // Electron drops custom Error properties across invoke(). Keep manual previews throwing.
      if (!diagnose) throw error;
      return { error: error?.code || error?.message || 'widget_invalid', diagnostics: error?.diagnostics };
    }
  }
  // Capture the release point before saving and reloading the widget snapshot.
  const point = payload?.dropPoint;
  const drop = payload?.action === 'layout' && payload.patch?.placement === 'desktop' && payload.dropAtCursor === true
    ? { id: payload.id, ...(Number.isFinite(point?.x) && Number.isFinite(point?.y)
      ? { x: Math.round(point.x), y: Math.round(point.y) } : screen.getCursorScreenPoint()),
      offset: Number.isFinite(point?.offset?.x) && Number.isFinite(point?.offset?.y)
        ? { x: point.offset.x, y: point.offset.y } : undefined } : undefined;
  const result = store.manage(payload?.scope, payload);
  if (payload?.scope === nativeWidgetScope && payload?.action === 'layout' && payload?.patch?.shape !== undefined) {
    nativeWidgets.resetInstanceSize(payload.scope, payload.id, payload.patch.shape);
  }
  if (payload?.action === 'delete-project' || payload?.scope === nativeWidgetScope && ['install', 'apply', 'layout', 'remove'].includes(payload?.action))
    refreshNativeWidgetWindows(store, drop, payload.scope === nativeWidgetScope ? result : undefined);
  return result;
});
ipcMain.handle('widgets:storage-id',(event,scope:string,id:string)=>{assertTrustedIpcSender(event);return widgetStore(event.sender).storageId(scope,id);});
const themeThumbnails = new ThemeThumbnailCache(path.join(app.getPath('userData'), 'theme-thumbnails'));
ipcMain.handle('themes:manage', async (event, payload: any) => {
  assertTrustedIpcSender(event);
  if (payload?.action === 'effect-layers') return (await compileEffect(payload.source, payload.files)).layers;
  if (payload?.action === 'compile-effect') {
    try { return await compileEffect(payload.source, payload.files, payload.widget === true); }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const match = /^([^:\n]+):(\d+):(\d+) (.+)$/s.exec(message);
      const diagnostic = match
        ? { file: match[1], line: Number(match[2]), column: Number(match[3]), message: match[4] }
        : { file: 'effects.tsx', message };
      return { error: 'appearance_build_failed', diagnostics: [diagnostic] };
    }
  }
  const { store, reader } = themeStore(event.sender);
  switch (payload?.action) {
    case 'read-thumbnail': {
      const { key } = thumbnailIdentity(payload.profile, payload.mode);
      return { key, image: await themeThumbnails.read(key) };
    }
    case 'capture-thumbnail': {
      const { key, mode, profile } = thumbnailIdentity(payload.profile, payload.mode);
      if (profile.wallpaper) {
        const view = await inspectTheme(store, profile, mode === 'dark', { width: 800, height: 480 },
          new AbortController().signal, inspectionEntry());
        try {
          // The SDK acknowledges mounting before a canvas or video has painted its first frame.
          await new Promise(resolve => setTimeout(resolve, 180));
          const bytes = await captureSampleThumbnail(view.contents, () => !event.sender.isDestroyed() && !view.contents.isDestroyed());
          return bytes && themeThumbnails.write(key, bytes);
        } finally { view.close(); }
      }
      const expected = thumbnailPreviewInput(profile, mode);
      const bytes = await interactivePreviews.snapshotThumbnail(event.sender, payload.previewId, key, mode, expected.project);
      return bytes && themeThumbnails.write(key, bytes);
    }
    case 'load': return store.load();
    case 'draft-time':
    case 'draft-status': return reader.read(payload.action, payload.id).catch(error => ({ error: error.message }));
    case 'package-settings': return appearancePackages.settings();
    case 'set-package-settings': return appearancePackages.setDownloadsAllowed(payload.downloadsAllowed);
    case 'prepare-packages': { try { const bundle = await appearancePackages.prepare(payload.project); return { lock: bundle?.lock }; } catch (error: any) { return { error: error.message, diagnostics: error.diagnostics }; } }
    case 'docs': {
      const guide = store.documentation(payload.kind);
      const workspace = store.load().workspace;
      return { sdk: guide.sdk, readme: guide.readme, desktopVersion: app.getVersion(), workspace: { ...workspace, documentation: guide.path },
        ...(payload.kind === 'appearance' ? {} : { packages: await appearancePackages.settings() }) };
    }
    case 'migrate': return store.migrate(payload.legacy, payload.images, payload.imageErrors);
    case 'image': return { image: store.importImage(payload.base64) };
    case 'pick-video': {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.OpenDialogOptions = { properties: ['openFile'], filters: [{ name: 'MP4 / WebM', extensions: ['mp4', 'webm'] }] };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths[0]) return null;
      return { ...await store.importVideo(result.filePaths[0]), name: path.basename(result.filePaths[0]) };
    }
    case 'asset': {const result=(payload.widget === true ? widgetStore(event.sender).projects : store).readAsset(payload.url);return {data:new Uint8Array(result.data).buffer,mimeType:result.mimeType};}
    case 'export-bundle': return store.exportBundle(payload.id, { server: payload.server });
    case 'import-bundle':
    case 'library-bundle': {
      try {
        return store.importBundle(payload.data, payload.action === 'library-bundle' ? { targetId: payload.id } : {});
      } catch (error: any) {
        if (error.diagnostics) return { error: error.message, diagnostics: error.diagnostics };
        throw error;
      }
    }
    case 'library-state': return store.libraryState(payload.id);
    case 'change': {
      const command = payload.command;
      const profile = command?.action === 'save' ? command.profile : command?.action === 'activate' ? store.load().appearance.profiles.find(item => item.id === command.id) : undefined;
      if (profile?.shell) { const bundle = await appearancePackages.prepare(profile.shell); if (bundle && command.action === 'save') profile.shell.files['package-lock.json'] = bundle.lock; }
      return store.change(command);
    }
    case 'read-draft': {
      try { const profile = store.readDraft(payload.id, { diagnoseShell: payload.kind !== 'appearance' });
        if (payload.kind && payload.kind !== (profile.shell ? 'shell' : 'appearance'))
          return { error: 'appearance_kind_mismatch' };
        const bundle = profile.shell && await appearancePackages.prepare(profile.shell);
        if (bundle) { store.writeDependencyLock(payload.id, profile.shell!, bundle.lock); profile.shell!.files['package-lock.json'] = bundle.lock; }
        return profile; }
      catch (error: any) { return { error: error?.message || 'appearance_invalid', diagnostics: error?.diagnostics }; }
    }
    case 'write-draft': return store.writeDraft(payload.profile);
    case 'prepare': return store.prepareDraft(payload.id, payload.project === true);
    case 'open': {
      if (!payload.id) {
        const error = await shell.openPath(store.directory);
        if (error) throw new Error('appearance_open_failed');
        return { opened: true };
      }
      const target = store.findDraft(payload.id)?.directory;
      if (!target) throw new Error('appearance_not_found');
      const error = await shell.openPath(target);
      if (error) throw new Error('appearance_open_failed');
      return { opened: true };
    }
    case 'choose-directory': {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options: OpenDialogOptions = { defaultPath: store.directory, properties: ['openDirectory', 'createDirectory'] };
      const chosen = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      if (chosen.canceled || !chosen.filePaths[0]) return store.load();
      const target = path.resolve(chosen.filePaths[0]);
      if (target === path.resolve(store.directory)) return store.load();
      copyAppearanceWorkspace(store, target);
      saveAppearanceLocation(app.getPath('userData'), target);
      localAppearanceStore?.close();
      localAppearanceStore = undefined;
      return themeStore(event.sender).store.load();
    }
    default: throw new Error('appearance_invalid');
  }
});
const localSkills = registerSkillIpc(path.join(app.getPath('userData'), 'skills'), assertTrustedIpcSender);

function localMcpManager(){
 if(!localMcp)localMcp=new LocalMcpManager(path.join(app.getPath('userData'),'mcp'),
  text=>{if(!safeStorage.isEncryptionAvailable())throw new Error('mcp_secret_storage_unavailable');return safeStorage.encryptString(text);},
  data=>safeStorage.decryptString(data));
 return localMcp;
}
ipcMain.handle('mcp:manage',async(event,payload:any)=>{
 assertTrustedIpcSender(event);
 const manager=localMcpManager(),scope=payload?.scope;
 const requestId = payload?.requestId;
 const progress = (phase: LocalMcpInstallPhase) => {
  if (typeof requestId === 'string' && requestId.length <= 64 && !event.sender.isDestroyed())
   event.sender.send('mcp:install-progress', { requestId, phase });
 };
 switch(payload?.action){
  case 'import-github':return readGithubMcpManifest(payload.url);
  case 'list':return manager.list(scope);
  case 'settings':return manager.settings(scope,payload.id);
  case 'install':return manager.install(scope,payload.input,progress);
  case 'update':return manager.update(scope,payload.id,progress,payload.version);
  case 'configure':return manager.configure(scope,payload.id,payload.patch);
  case 'remove':return manager.remove(scope,payload.id);
  default:throw new Error('mcp_invalid_manage_action');
 }
});
ipcMain.handle('mcp:control',(event,payload:any)=>{
 assertTrustedIpcSender(event);
 let sequence=0,lastProgress=0;
 return localMcpManager().control(payload.scope,payload,(phase)=>{
  if((!phase&&Date.now()-lastProgress<1000)||event.sender.isDestroyed())return;
  lastProgress=Date.now();event.sender.send('browser:input-progress',{request_id:payload.request_id,sequence:++sequence,...(phase&&{phase})});
 });
});
ipcMain.handle('mcp:cancel',(event,requestId:string)=>{
 assertTrustedIpcSender(event);return localMcpManager().cancel(requestId);
});
const execFileAsync = util.promisify(execFile);
protocol.registerSchemesAsPrivileged([
  ...(localAvailable ? [{ scheme: 'chatter-admin', privileges: { standard: true, secure: true, supportFetchAPI: true } }] : []),
  { scheme: EFFECT_SCHEME, privileges: { standard: true, secure: true } },
  { scheme: transcriptScheme, privileges: { standard: true, secure: true, stream: true } },
  { scheme: EMBEDDED_WIDGET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: INTERACTIVE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI:true, corsEnabled:true } },
  { scheme: 'chatter-theme', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
const transcripts = new TranscriptArchive(path.join(app.getPath('userData'), 'transcriptions'));
ipcMain.handle('transcripts:list', (event, scope) => {
  assertTrustedIpcSender(event);
  return transcripts.list(scope);
});
ipcMain.handle('transcripts:open', (event, scope, id) => {
  assertTrustedIpcSender(event);
  return transcripts.open(scope, id);
});
ipcMain.handle('transcripts:save', (event, scope, data, source) => {
  assertTrustedIpcSender(event);
  return transcripts.save(scope, data, source);
});
ipcMain.handle('transcripts:append', (event, scope, id, from, progress) => {
  assertTrustedIpcSender(event);
  return transcripts.append(scope, id, from, progress);
});
ipcMain.handle('transcripts:export-mp3', async (event, url: string, name: string) => {
  assertTrustedIpcSender(event);
  if (!mainWindow) return { canceled: true };
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.parse(name).name + '.mp3',
    filters: [{ name: 'MP3', extensions: ['mp3'] }],
  });
  if (canceled || !filePath) return { canceled: true };
  if (path.extname(filePath).toLowerCase() !== '.mp3') throw Error('transcript_source');
  await fs.promises.copyFile(await transcripts.mp3Path(url), filePath);
  return { canceled: false };
});
ipcMain.handle('transcripts:translate', (event, scope, id, language, texts) => {
  assertTrustedIpcSender(event);
  return transcripts.saveTranslation(scope, id, language, texts);
});
ipcMain.handle('transcripts:remove', (event, scope, id) => {
  assertTrustedIpcSender(event);
  return transcripts.remove(scope, id);
});
ipcMain.handle('transcripts:folder', async (event, scope) => {
  assertTrustedIpcSender(event);
  if (await shell.openPath(await transcripts.folder(scope))) throw Error('transcript_folder');
});
const themeToolHosts = new ThemeToolHosts({
  focus: (key, id) => {
    if (key.startsWith(WIDGET_TOOL_KEY)) widgetNativeTools.focus(key, id);
    else interactivePreviews.toolFocused(key, id);
  },
  browser: toolId => toolId === 'youtube-music' ? youtubeMusicBrowser : chatterBrowser?.active,
  openExternal: url => openExternalHttpUrl(url),
  load: (contents, query) => !app.isPackaged
    ? contents.loadURL('http://localhost:5173/?' + new URLSearchParams(query))
    : contents.loadFile(getRendererEntryPath(), { query }),
});
const themeStorage = new ThemeStorage(path.join(app.getPath('userData'), 'theme-state'));
const extensionChannels = new ExtensionChannels();
const widgetNativeTools = new WidgetNativeTools(themeToolHosts, extensionChannels, () => effectDesktop.change());
const embeddedWidgets = new EmbeddedWidgets(themeStorage,
  url => widgetStore(mainWindow!.webContents).projects.readAsset(url), widgetNativeTools, project => appearancePackages.prepare(project), watchWidgetOwner);
const widgetCaptures = new WidgetCaptures({
  embedded: embeddedWidgets, storage: themeStorage, store: widgetStore,
  create: (width, height) => {
    const window = new BrowserWindow(widgetCaptureWindowOptions(width, height, path.join(__dirname, 'widget-capture-preload.js')));
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    return window;
  },
  load: window => app.isPackaged ? window.loadFile(getRendererEntryPath(), { query: { widgetCapture: '1' } })
    : window.loadURL('http://localhost:5173/?widgetCapture=1'),
});
const uiInspections = new UiInspections(async (owner, scope, input, signal) => {
  const widget = input.surface === 'widget';
  const store = widget ? widgetStore(owner).projects : themeStore(owner).store;
  const profile = store.readDraft(input.id);
  const mode = input.dark === true ? 'dark' : 'light';
  const versionOf = (draft: typeof profile) => createHash('sha256').update(JSON.stringify(draft)).digest('hex');
  const version = versionOf(profile);
  const current = () => { try { return versionOf(store.readDraft(input.id)) === version; } catch { return false; } };
  const preset = WIDGET_PREVIEW_PRESETS.find(item => item.id === input.preset) ?? DEFAULT_WIDGET_SIZE;
  const size = inspectionSize(input, widget ? preset : { width: 1100, height: 760 });
  const state = { ...thumbnailDemoState(profile, mode), canSend: true };
  if (widget) {
    if (!profile.shell) throw Error('widget_shell_required');
    const palette = input.palette;
    if (!palette || typeof palette !== 'object' || Object.keys(palette).length > 512
      || Object.entries(palette).some(([key, value]) => !/^--[a-zA-Z0-9_-]+$/.test(key) || typeof value !== 'string' || value.length > 2000)) throw Error('ui_invalid_palette');
    state.widget = { instanceId: 'inspect-' + input.request_id, projectId: profile.id,
      layout: { placement: preset.id === 'workspace' ? 'workspace' : 'floating', ...size, shape: preset.shape, sizing: 'fixed' }, palette };
    const draft = widgetStore(owner).preview(input.id);
    if (signal.aborted) throw Error('ui_cancelled');
    const cancel = () => widgetCaptures.cancel(owner, input.request_id);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const view = await widgetCaptures.openInspection(owner, { id: input.request_id, scope, projectId: input.id, version: draft.version,
        screenshots: preset.id, waitMs: 0, state });
      return { view, ...size, version, current };
    } finally { signal.removeEventListener('abort', cancel); }
  }
  if (!profile.shell) {
    const view = await inspectTheme(store, profile, mode === 'dark', size, signal, inspectionEntry());
    return { view, ...size, version, current };
  }
  const preview = thumbnailPreviewInput(profile, mode);
  const packages = await appearancePackages.prepare(preview.project);
  if (signal.aborted || owner.isDestroyed()) throw Error('ui_cancelled');
  const id = interactivePreviews.create(owner, { ...preview, galleryOnly: undefined }, packages, size);
  const view = interactivePreviews.inspectionView(owner, id);
  interactivePreviews.updateAppearanceState(owner, id, state);
  try {
    const deadline = Date.now() + 15000;
    while (!view.ready()) {
      if (signal.aborted) throw Error('ui_cancelled');
      if (view.contents.isDestroyed() || Date.now() > deadline) throw Error(view.failure?.() || 'ui_renderer_not_ready');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  } catch (error) { await view.close(); throw error; }
  return { view, ...size, version, current };
});
ipcMain.handle('ui-inspection:command', async (event, scope: string, input: any) => {
  assertTrustedIpcSender(event);
  try { return await uiInspections.command(event.sender, scope, input); }
  catch (error: any) {
    // Electron serializes thrown errors as a message only. Keep the same
    // file/line diagnostics that the draft proposal tools return.
    if (Array.isArray(error?.diagnostics)) return { error: error.code || error.message, diagnostics: error.diagnostics };
    if (error?.message === 'widget_capture_busy' || error?.message?.startsWith('ui_sessions_busy'))
      return { error: error.message.split(':')[0], message: 'Close an unused inspect_ui session of your own or continue other work until a slot is free. Do not retry in a loop.' };
    throw error;
  }
});
function assertWidgetCaptureSender(event: Electron.IpcMainInvokeEvent) {
  if (!widgetCaptures.owns(event.sender) || event.senderFrame !== event.sender.mainFrame || !isTrustedRendererUrl(event.senderFrame.url)) throw Error('untrusted_widget_sender');
}
ipcMain.handle('widgets:capture-state', event => { assertWidgetCaptureSender(event); return widgetCaptures.state(event.sender); });
ipcMain.handle('widgets:capture-ready', (event, sequence: number, error?: string) => { assertWidgetCaptureSender(event); widgetCaptures.ready(event.sender, sequence, error); });
ipcMain.handle('widgets:capture-request', (event, request: any) => { assertWidgetCaptureSender(event); return widgetCaptures.request(event.sender, request); });
ipcMain.handle('widgets:capture-cancel-request', (event, id: string) => { assertWidgetCaptureSender(event); widgetCaptures.cancelRequest(event.sender, id); });
ipcMain.handle('widgets:capture-action', (event, action: unknown) => { assertWidgetCaptureSender(event); widgetCaptures.action(event.sender, action); });
ipcMain.handle('widgets:capture-reply', (event, payload: unknown) => { assertTrustedIpcSender(event); widgetCaptures.reply(event.sender, payload); });
ipcMain.handle('widgets:capture-cancel', (event, id?: string) => { assertTrustedIpcSender(event); widgetCaptures.cancel(event.sender, id); });
const nativeWidgetLayout = new ThemeStorage(path.join(app.getPath('userData'), 'widget-state'));
const effectDesktop = new EffectDesktop(rebuildTrayMenu, tokens => widgetNativeTools.setDesktopControllers(tokens),
  (owner, id) => widgetNativeTools.scene(owner, id));
ipcMain.on('effects:visibility', (event, value) => {
  assertTrustedIpcSender(event);
  if (event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame) effectDesktop.setVisibility(value);
});
ipcMain.handle('effects:applications', async (event, browse: boolean) => {
  assertTrustedIpcSender(event);
  if (process.platform !== 'win32' || !mainWindow || event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame) return [];
  if (browse) {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'], filters: [{ name: 'Windows', extensions: ['exe'] }],
    });
    return result.filePaths.map(file => path.basename(file));
  }
  const { stdout } = await execFileAsync(geometryHelper, ['--apps'], { windowsHide: true, timeout: 5000 });
  const apps = stdout.trim().split(/\s+/).map(item => Buffer.from(item, 'base64').toString())
    .filter(name => /\.exe$/i.test(name) && name.toLowerCase() !== path.basename(process.execPath).toLowerCase());
  return [...new Set(apps)].sort((a, b) => a.localeCompare(b));
});
ipcMain.handle('effects:screen-session', (event, token: string, mode: string, controllers: string[] = []) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame || typeof token !== 'string') return;
  if (mode === 'stop') effectDesktop.stop(token);
  else if (mode === 'workspace' || mode === 'desktop') {
    if (!Array.isArray(controllers) || !controllers.every(id => typeof id === 'string' && /^effect:[a-f0-9-]{36}$/.test(id))) return;
    effectDesktop.start(token, mode === 'desktop', controllers);
  }
});
ipcMain.handle('effects:wallpaper-frame', (event, name: string) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) return;
  return effectDesktop.wallpaperFrame(name);
});
ipcMain.handle('effects:external-controls', (event, token, controller, id) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) return;
  return effectDesktop.externalControls(token, controller, id);
});
ipcMain.handle('effects:control-window', (event, token, id, command) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) return false;
  return effectDesktop.controlWindow(token, id, command);
});
ipcMain.on('effects:drag', (event, name, id, active) => {
  if (event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame &&
    typeof name === 'string' && Number.isSafeInteger(id) && id > 0 && id <= 0x7fffffff && typeof active === 'boolean')
    effectDesktop.capture(name, id, active);
});
ipcMain.on('effects:screen-hit', (event, name, hit) => {
  if (event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame &&
    typeof name === 'string' && typeof hit === 'boolean') effectDesktop.interactive(name, hit);
});

const nativeWidgets = new NativeWidgetWindows({
  displays: desktopDisplays,
  zoom: () => mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getZoomFactor() : 1,

  create: (placement, bounds, scope, item) => {

    const window = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      ...nativeWidgetWindowOptions(placement),
      ...(item ? { title: item.name } : {}),
      icon: getAppIconPath(),
      maximizable: false,
      fullscreenable: false,
      webPreferences: {
        preload: path.join(__dirname, 'native-widget-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    if (item) effectDesktop.track(window, '', 'widget', { instanceId: item.id, name: item.name, projectId: item.projectId });
    if (placement === 'taskbar' && item) {
      window.setAppDetails({
        appId: taskbarWidgetAppId(widgetStorageId(scope, item.id)),
        appIconPath: getAppIconPath(),
      });
      window.on('close', event => {
        if (isQuitting) return;
        event.preventDefault();
        window.minimize();
      });
    }
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    return window;
  },
  load: window => app.isPackaged
    ? window.loadFile(getRendererEntryPath(), { query: { nativeWidget: '1' } })
    : window.loadURL('http://localhost:5173/?nativeWidget=1'),
  workArea: anchor => anchor && anchor.width > 0
    ? screen.getDisplayMatching(anchor).workArea : screen.getPrimaryDisplay().workArea,
  readBounds: (scope, id) => {
    try {
      const bounds = nativeWidgetLayout.read(widgetStorageId(scope, 'native:' + id)).values.bounds;
      if (!bounds || typeof bounds !== 'object' || Array.isArray(bounds)) return;
      const { x, y, width, height, manualSize } = bounds;
      if ([x, y, width, height].every(value => typeof value === 'number' && Number.isFinite(value))
        && Number(width) > 0 && Number(height) > 0)
        return { x: Number(x), y: Number(y), width: Number(width), height: Number(height), manualSize: manualSize === true };
    } catch (error) { console.warn('[widgets] reading native geometry failed', error); }
  },
  saveBounds: (scope, id, { x, y, width, height, manualSize }) => {
    try {
      nativeWidgetLayout.request(widgetStorageId(scope, 'native:' + id), { operation: 'set', key: 'bounds', value: { x, y, width, height, ...(manualSize && { manualSize: true }) } });
    } catch (error) { console.warn('[widgets] saving native geometry failed', error); }
  },
  setVisible: (contents, visible) => embeddedWidgets.setVisibility(contents, visible),
  release: contents => embeddedWidgets.releaseOwner(contents),
});

function refreshNativeWidgetWindows(store: WidgetStore, drop?: DesktopDrop, update?: ReturnType<WidgetStore['manage']>) {
  if (!nativeWidgetScope || process.platform !== 'win32') return;
  try {
    const saved = update && 'instances' in update ? update : undefined;
    const snapshot = saved && 'profiles' in saved ? saved
      : (saved?.instances && nativeWidgets.layoutSnapshot(nativeWidgetScope, saved.instances)) ?? store.load(nativeWidgetScope);
    nativeWidgets.sync(nativeWidgetScope, snapshot, drop);
    if (mainWindow && !mainWindow.isDestroyed()) {
      const keys = snapshot.instances.filter(i => i.placement === 'desktop' && !i.collapsed)
        .map(i => JSON.stringify([nativeWidgetScope, i.id]));
      embeddedWidgets.syncDesktop(mainWindow.webContents, new Set(keys));
    }
    syncWidgetTrayIcons(snapshot.instances);
  } catch (error) {
    nativeWidgets.sync(null);
    syncWidgetTrayIcons([]);
    console.warn('[widgets] native widget snapshot unavailable', error);
  }
}

function assertNativeWidgetSender(event: Electron.IpcMainInvokeEvent) {
  if (!nativeWidgets.owns(event.sender) || !event.senderFrame || event.senderFrame !== event.sender.mainFrame
    || !isTrustedRendererUrl(event.senderFrame.url)) throw Error('untrusted_widget_sender');
}

function assertWidgetRuntimeSender(event: Electron.IpcMainInvokeEvent) {
  if (widgetCaptures.owns(event.sender)) assertWidgetCaptureSender(event);
  else if (nativeWidgets.owns(event.sender)) assertNativeWidgetSender(event);
  else assertTrustedIpcSender(event);
}

ipcMain.handle('widgets:sync-native', (event, scope: string | null) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents
    || (scope !== null && (typeof scope !== 'string' || !scope || scope.length > 1000))) throw Error('widget_scope_required');
  if (nativeWidgetScope !== scope) {
    if (nativeWidgetScope) effectDesktop.stop();
    releaseEffectTools();
    widgetNativeTools.cancelAccount(nativeWidgetScope);
  }
  nativeWidgetScope = scope;
  if (process.platform !== 'win32') return;
  if (scope) refreshNativeWidgetWindows(widgetStore(event.sender));
  else {
    nativeWidgets.sync(null);
    syncWidgetTrayIcons([]);
  }
});
function assertDesktopWorkspace(event: Electron.IpcMainInvokeEvent) {

  assertTrustedIpcSender(event);
  if (!nativeWidgetScope || event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame)
    throw Error('untrusted_widget_sender');
  return nativeWidgetScope;
}

ipcMain.handle('widgets:desktop-bounds', (event, scope: string, id: string, change?: import('./native-widget-windows').NativeBounds) => {
  if (assertDesktopWorkspace(event) !== scope) throw Error('widget_scope_required');
  return nativeWidgets.desktopBounds(scope, id, change);
});
ipcMain.handle('widgets:drop-target', (event, name: string, point: Electron.Point) => {
  assertDesktopWorkspace(event);
  return effectDesktop.widgetDropTarget(name, point);
});
ipcMain.handle('widgets:desktop-rects', (event, token: string, name: string, items: import('./widget-native-tools-types').DesktopWidgetRect[]) => {
  const scope = assertDesktopWorkspace(event);
  if (!Array.isArray(items)) return false;
  const rects = [];
  for (const row of items) {
    const item = nativeWidgets.spatialItem(scope, row?.id);
    if (!item) continue;
    rects.push({ id: item.id, rect: row.rect, held: row.held === true, scale: mainWindow?.webContents.getZoomFactor() ?? 1, widget: { instanceId: item.id, name: item.name, projectId: item.projectId } });
  }
  return effectDesktop.setWidgetRects(token, name, rects);
});

// The placement menu and update review also serve widgets on shared monitor surfaces.
function widgetMenuTarget(event: Electron.IpcMainInvokeEvent, id: string) {
  const sender = event.sender;
  if (sender === mainWindow?.webContents) {
    const scope = assertDesktopWorkspace(event);
    const instance = nativeWidgets.desktopItem(scope, id);
    if (!instance) throw Error('widget_not_found');
    return { scope, instance, placement: 'desktop' as const, shared: true,
      active: () => !sender.isDestroyed() && !!nativeWidgets.desktopItem(scope, id) };
  }
  assertNativeWidgetSender(event);
  const state = nativeWidgets.state(sender);
  const instance = state?.instances.find(item => item.id === id);
  if (!state || !instance || !nativeWidgets.allows(sender, state.scope, id)) throw Error('widget_not_found');
  return { scope: state.scope, instance, placement: state.placement, shared: false,
    active: () => !sender.isDestroyed() && nativeWidgets.allows(sender, state.scope, id) };
}

ipcMain.handle('widgets:native-state', event => {
  assertNativeWidgetSender(event);
  const state = nativeWidgets.state(event.sender);
  return state && widgetRecovery.get(event.sender)?.getState().safeMode ? { ...state, safeMode: true } : state;
});
ipcMain.handle('widgets:native-review-update', (event, id: string) => {
  const state = widgetMenuTarget(event, id);
  if (!mainWindow || mainWindow.isDestroyed()) throw Error('widget_not_found');
  const { instance } = state;
  const snapshot = widgetStore(mainWindow.webContents).load(state.scope);
  if (!snapshot.projects.some(project => project.id === instance.projectId && project.pending)) return;
  showMainWindow();
  if (state.placement === 'tray') BrowserWindow.fromWebContents(event.sender)?.hide();
  mainWindow.webContents.send('widgets:preview-open', { scope: state.scope, projectId: instance.projectId });
});

ipcMain.handle('widgets:native-move', (event, position: unknown) => {
  assertNativeWidgetSender(event);
  nativeWidgets.move(event.sender, position);
});
ipcMain.handle('widgets:native-resize', (event, size: unknown) => {
  assertNativeWidgetSender(event);
  nativeWidgets.resize(event.sender, size);
});
function resetNativeWidgetSize(sender: Electron.WebContents, id?: string) {
  const state = nativeWidgets.state(sender);
  const instance = id ? state?.instances.find(item => item.id === id) : state?.instances[0];
  if (!state || !instance || !mainWindow || mainWindow.isDestroyed()) return;
  const shape = normalizeWidgetShape(instance.shape);
  nativeWidgets.resetManualSize(sender, shape);
  const store = widgetStore(mainWindow.webContents);
  const layout = store.manage(state.scope, { action: 'layout', id: instance.id, patch: { shape, sizing: 'fixed' } });
  mainWindow.webContents.send('widgets:changed');
  refreshNativeWidgetWindows(store, undefined, layout);
}
ipcMain.handle('widgets:native-reset-size', event => {
  assertNativeWidgetSender(event);
  resetNativeWidgetSize(event.sender);
});
ipcMain.handle('widgets:native-fit-content', (event, size: unknown) => {
  assertNativeWidgetSender(event);
  nativeWidgets.fitContent(event.sender, size);
});
function closeNativeWidget(sender: Electron.WebContents) {
  const state = nativeWidgets.state(sender);
  if (state?.placement === 'taskbar') BrowserWindow.fromWebContents(sender)?.minimize();
  else BrowserWindow.fromWebContents(sender)?.destroy();
}
ipcMain.handle('widgets:native-close', event => {
  assertNativeWidgetSender(event);
  closeNativeWidget(event.sender);
});
ipcMain.handle('widgets:native-placement', (event, id: string, labels: Record<string, string>) => {
  const state = widgetMenuTarget(event, id);
  const sender = event.sender;
  const owner = state.shared ? BrowserWindow.getFocusedWindow() : BrowserWindow.fromWebContents(sender);
  const { instance } = state;
  const label = (key: string) => typeof labels?.[key] === 'string' ? labels[key].slice(0, 100) : key;
  const change = (patch: { shape: WidgetShape } | { placement: WidgetInstance['placement']; collapsed: false } | { collapsed: true }) => {
    if (!mainWindow || mainWindow.isDestroyed() || !state.active()) return;
    const store = widgetStore(mainWindow.webContents);
    const layout = store.manage(state.scope, { action: 'layout', id, patch });
    mainWindow.webContents.send('widgets:changed');
    refreshNativeWidgetWindows(store, undefined, layout);
    if ('placement' in patch && !['desktop', 'tray', 'taskbar'].includes(patch.placement)) showMainWindow();
  };
  Menu.buildFromTemplate([
    ...WIDGET_SHAPES.map(shape => ({
      label: label(shape), type: 'radio' as const, checked: (instance.shape ?? 'auto') === shape,
      click: () => {
        if (!state.active()) return;
        if (state.shared) nativeWidgets.desktopBounds(state.scope, id, 'reset');
        else nativeWidgets.resetManualSize(sender, shape);
        change({ shape });
      },
    })),
    { type: 'separator' },
    { label: label('placement'), submenu: widgetPlacementOptions(process.platform).map(placement => ({
      label: label(placement), type: 'radio' as const, checked: state.placement === placement,
      click: () => { if (placement !== state.placement) change({ placement, collapsed: false }); },
    })) },
    ...(state.placement === 'tray' ? [] : [
      { type: 'separator' as const },
      { label: label('close'), click: () => {
        if (state.shared) change({ collapsed: true });
        else if (state.active()) closeNativeWidget(sender);
      } },
    ]),
    { type: 'separator' },
    { label: label('remove'), click: () => {
      if (!mainWindow || mainWindow.isDestroyed() || !state.active()) return;
      const store = widgetStore(mainWindow.webContents);
      store.manage(state.scope, { action: 'remove', id });
      mainWindow.webContents.send('widgets:changed');
      refreshNativeWidgetWindows(store);
    } },
  ]).popup({ window: owner && (!state.shared || effectDesktop.isWidgetPortal(owner)) ? owner : undefined });
});
ipcMain.handle('widgets:native-speech', (event, scope: string, value: unknown) => {
  assertTrustedIpcSender(event);
  if (event.sender === mainWindow?.webContents && nativeWidgetScope && scope === nativeWidgetScope)
    nativeWidgets.publishSpeech(scope, value);
});
ipcMain.handle('widgets:native-resource', (event, raw: unknown) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents || !nativeWidgetScope) return;
  const resource = (raw as { type?: unknown } | null)?.type === 'connected'
    ? { type: 'connected' } : parseRuntimeResourceEvent(raw);
  if (resource) nativeWidgets.publish('widgets:native-resource', resource);
});

const interactivePreviews = new InteractivePreviews(undefined,(owner,url)=>{try{return themeStore(owner).store.readAsset(url);}catch{return widgetStore(owner).projects.readAsset(url);}}, themeStorage,themeToolHosts,extensionChannels);
// Preview state uses the same storage implementation in a disposable namespace.
const widgetPreviewStores = new Map<string, { storage: ThemeStorage; id: string; owner: Electron.WebContents; tokens: Set<string> }>();
let widgetPreviewDirectory: string | undefined;
const widgetPreviewOwners = new WeakSet<Electron.WebContents>();
function closeWidgetPreviewStorage(owner: Electron.WebContents, session?: string) {
  for (const [key, entry] of widgetPreviewStores) {
    if (entry.owner !== owner || session && key !== owner.id + ':' + session) continue;
    widgetPreviewStores.delete(key);
    for (const token of entry.tokens) embeddedWidgets.release(owner, token);
    try { fs.unlinkSync(path.join(entry.storage.directory, entry.id + '.json')); } catch {}
  }
}
ipcMain.handle('widgets:prepare-dom', async (event, payload: any) => {
  assertWidgetRuntimeSender(event);
  if (widgetCaptures.owns(event.sender)) return widgetCaptures.prepare(event.sender, payload);
  const native = nativeWidgets.owns(event.sender);
  if (payload?.preview) {
    assertTrustedIpcSender(event);
    if (native || !/^[a-f0-9-]{36}$/.test(payload.preview.session)) throw Error('widget_invalid_preview');
    const store = widgetStore(event.sender);
    const snapshot = store.load(payload.scope);
    const preview = store.preview(payload.preview.projectId);
    if (preview.version !== payload.preview.version) throw Error('widget_draft_changed');
    const key = event.sender.id + ':' + payload.preview.session;
    let local = widgetPreviewStores.get(key);
    if (!local) {
      widgetPreviewDirectory ??= fs.mkdtempSync(path.join(app.getPath('temp'), 'chatter-widget-preview-'));
      const storage = new ThemeStorage(widgetPreviewDirectory);
      const id = widgetStorageId(payload.scope, 'preview-' + payload.preview.session);
      const existing = snapshot.instances.find(item => item.projectId === preview.profile.id);
      if (existing) for (const [name, value] of Object.entries(themeStorage.read(store.storageId(payload.scope, existing.id)).values))
        storage.request(id, { operation: 'set', key: name, value });
      local = { storage, id, owner: event.sender, tokens: new Set() };
      widgetPreviewStores.set(key, local);
      if (!widgetPreviewOwners.has(event.sender)) {
        widgetPreviewOwners.add(event.sender);
        event.sender.once('destroyed', () => closeWidgetPreviewStorage(event.sender));
      }
    }
    const prepared = await embeddedWidgets.prepareAsync(event.sender, preview.profile.shell!, local.id,
      { scope: payload.scope, instanceId: payload.instanceId }, local.storage);
    local.tokens.add(prepared.token);
    prepared.viewKey = JSON.stringify([payload.scope, 'preview-' + payload.preview.session]);
    return prepared;
  }
  if (native && !nativeWidgets.allows(event.sender, payload?.scope, payload?.instanceId))
    throw Error('widget_not_found');
  const store = widgetStore(event.sender);
  const storageId = store.storageId(payload?.scope, payload?.instanceId);
  const snapshot = store.load(payload.scope);
  const instance = snapshot.instances.find(item => item.id === payload.instanceId);
  if (!instance) throw Error('widget_not_found');
  const desktop = !native && instance.placement === 'desktop' && !!nativeWidgets.desktopItem(payload.scope, instance.id)
    && event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;
  if (!native && !desktop && process.platform === 'win32' && ['desktop', 'tray', 'taskbar'].includes(instance.placement))
    throw Error('widget_not_found');
  const profile = snapshot.profiles.find(item => item.id === instance.projectId);
  if (!profile?.shell) throw Error('widget_shell_required');
  return embeddedWidgets.prepareAsync(event.sender, { entry: profile.shell.entry, files: profile.shell.files, assets: profile.shell.assets }, storageId,
    { scope: payload.scope, instanceId: instance.id, projectId: profile.id, name: profile.name,
      desktop });
});
// The card and controller may mount in either order. The main process pairs only
// verified native cards with the workspace, never accepting a route from a card.
const watchedViews = new Set<string>();
function syncWidgetViews(key: string) {
  const host = mainWindow?.webContents;
  embeddedWidgets.syncViews(key, host && !host.isDestroyed() && watchedViews.has(key) ? (owner, token) => {
    const { port1, port2 } = new MessageChannelMain();
    const id = randomUUID();
    host.postMessage('widgets:view-host', { key, id }, [port1]);
    owner.postMessage('widgets:view-card', token, [port2]);
    return () => {
      if (!host.isDestroyed()) host.send('widgets:view-host', { key, id });
      if (!owner.isDestroyed()) owner.send('widgets:view-card', token);
    };
  } : undefined);
}
ipcMain.handle('widgets:watch-views', (event, key: string, enabled: boolean) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents || typeof key !== 'string') return;
  if (enabled) watchedViews.add(key);
  else watchedViews.delete(key);
  syncWidgetViews(key);
});
ipcMain.handle('widgets:open-view', (event, token: string) => {
  assertNativeWidgetSender(event);
  syncWidgetViews(embeddedWidgets.openView(event.sender, token));
});
ipcMain.handle('storage:recover', async (event, base: string, target: string, mcp: boolean) => {
  if (assertDesktopWorkspace(event) !== target) throw Error('storage_scope_changed');
  const [instance, user] = JSON.parse(target);
  if (!Number.isSafeInteger(user) || user <= 0 || !/^(local|server):[a-f0-9-]{36}$/.test(instance)
    || typeof base !== 'string' || base.length > 900 || !/^https?:\/\//i.test(base)) throw Error('storage_source');
  const source = JSON.stringify([base, user]);
  const widgets = widgetStore(event.sender);
  let count = widgets.recoverLayout(source, target, themeStorage);
  for (const profile of themeStore(event.sender).store.load().appearance.profiles) {
    const id = (scope: string) => createHash('sha256').update(JSON.stringify(['effect', scope, profile.id])).digest('hex');
    count += themeStorage.copyMissing(id(source), id(target));
  }
  count += await localSkills.recover(JSON.stringify([base, String(user)]), DEVICE_SCOPE);
  count += await transcripts.recover(source, target);
  if (mcp === true) count += await localMcpManager().recoverApprovals(source, target);
  return count;
});
ipcMain.handle('theme-effects:storage', (event, scope: string, id: string, request: import('./theme-storage-types').ThemeStorageRequest) => {
  assertTrustedIpcSender(event);
  if (!mainWindow || event.sender !== mainWindow.webContents || !scope || scope !== nativeWidgetScope
    || typeof id !== 'string' || !id || id.length > 200) throw Error('theme_storage_unavailable');
  // A widget's controller and its views share the same per-instance store.
  const key = id.startsWith('widget:')
    ? widgetStore(event.sender).storageId(scope, id.slice('widget:'.length))
    : createHash('sha256').update(JSON.stringify(['effect', scope, id])).digest('hex');
  return themeStorage.request(key, request);
});
// Only the main workspace publishes tools. Reuse widget registration and cancellation.
ipcMain.handle('theme-tools:effect', (event, token: string, scope: string | null, instanceId?: string) => {
  assertTrustedIpcSender(event);
  if (!mainWindow || event.sender !== mainWindow.webContents || typeof token !== 'string'
    || !/^effect:[a-f0-9-]{36}$/.test(token)) return;
  if (scope === null) {
    if (effectToolTokens.delete(token)) widgetNativeTools.release(token);
    return;
  }
  if (!scope || scope !== nativeWidgetScope || effectToolTokens.has(token)) return;
  const instance = instanceId && widgetStore(event.sender).load(scope).instances.find(item => item.id === instanceId);
  if (instanceId && (!instance || instance.collapsed)) return;
  effectToolTokens.add(token);
  const identity = widgetNativeTools.attach(event.sender, token, mainWindow.isVisible() && !mainWindow.isMinimized(),
    instance ? { scope, instanceId: instance.id, projectId: instance.projectId, name: instance.name } : { scope, instanceId: token });
  widgetNativeTools.message(event.sender, token, { channel: 'context', value: {
    scopeId: JSON.stringify([scope, instance ? instance.id : token]), viewId: 'main', chatId: null, visible: true,
  } });
  return identity.channelPeer;
});
ipcMain.handle('widgets:native-command', (event, token: string, command: WidgetNativeCommand) => {
  if (nativeWidgets.owns(event.sender)) {
    assertNativeWidgetSender(event);
    if (command?.channel === 'appearance-shell:tool-place') return;
  } else {
    assertTrustedIpcSender(event);
    if (command?.channel === 'widget-scene' && event.sender !== mainWindow?.webContents) return;
  }
  widgetNativeTools.message(event.sender, token, command);
});
ipcMain.handle('widgets:dom-storage', (event, token: string, request: any) => { assertWidgetRuntimeSender(event); return embeddedWidgets.storageRequest(event.sender, token, request); });
ipcMain.handle('widgets:release-dom', (event, token: string) => { assertWidgetRuntimeSender(event); embeddedWidgets.release(event.sender, token); });
const attachmentPicker = new AttachmentPicker();
const attachmentPickerOwners = new Set<number>();
ipcMain.handle(
  'composer:pick-files',
  async (
    event,
    kind?:
      | 'profile-image'
      | 'import-character'
      | 'import-personas'
      | 'import-chats'
      | 'import-backup',
  ) => {
    assertTrustedIpcSender(event);
    if (
      kind !== undefined &&
      ![
        'profile-image',
        'import-character',
        'import-personas',
        'import-chats',
        'import-backup',
      ].includes(kind)
    )
      throw new Error('attachment_picker_invalid');
    const owner = BrowserWindow.fromWebContents(event.sender);
    const ownerId = event.sender.id;
    if (!attachmentPickerOwners.has(ownerId)) {
      attachmentPickerOwners.add(ownerId);
      event.sender.once('destroyed', () => {
        attachmentPicker.release(ownerId);
        attachmentPickerOwners.delete(ownerId);
      });
    }
    return attachmentPicker.choose(
      event.sender.id,
      async () => {
        const options: OpenDialogOptions =
          kind === 'profile-image'
            ? {
                properties: ['openFile'],
                filters: [
                  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
                ],
              }
            : kind?.startsWith('import-')
              ? {
                  properties:
                    kind === 'import-chats' ? ['openFile', 'multiSelections'] : ['openFile'],
                  filters: [
                    {
                      name: 'Import',
                      extensions:
                        kind === 'import-backup'
                          ? ['zip']
                          : kind === 'import-character'
                            ? ['json', 'png']
                            : kind === 'import-chats'
                              ? ['jsonl']
                              : ['json'],
                    },
                  ],
                }
              : { properties: ['openFile', 'multiSelections'] };
        const result = owner
          ? await dialog.showOpenDialog(owner, options)
          : await dialog.showOpenDialog(options);
        return result.canceled ? [] : result.filePaths;
      },
      kind === 'import-backup' ? 256 * 1024 * 1024 : 50 * 1024 * 1024,
    );
  },
);

ipcMain.handle('composer:read-picked-file', (event, id: string, index: number) => { assertTrustedIpcSender(event); return attachmentPicker.read(event.sender.id, id, index); });
ipcMain.handle('composer:release-picked-files', (event, id: string) => { assertTrustedIpcSender(event); attachmentPicker.release(event.sender.id, id); });

ipcMain.handle('interactive-preview:create', async (event, raw: unknown) => {
  assertTrustedIpcSender(event);
  const input = validateInteractiveInput(raw);
  const packages = input.project && await appearancePackages.prepare(input.project);
  if (event.sender.isDestroyed()) throw Error('Preview owner unavailable');
  return interactivePreviews.create(event.sender, input, packages || undefined);
});
ipcMain.handle('interactive-preview:snapshot',(event,id:string)=>{assertTrustedIpcSender(event);return interactivePreviews.snapshot(event.sender,id);});
ipcMain.handle('interactive-preview:place', (event, placement: InteractivePlacement) => {
  assertTrustedIpcSender(event);
  interactivePreviews.place(event.sender, placement);
});
ipcMain.handle('theme-tools:request', (event, payload) => {
  assertTrustedIpcSender(event);
  const chatId = payload?.chatId;
  if (!Number.isSafeInteger(chatId) || chatId <= 0) throw Error('theme_tool_chat_required');
  const shell = interactivePreviews.customToolSource(event.sender, chatId);
  const widgets = nativeWidgetScope ? widgetNativeTools.sources(nativeWidgetScope, chatId) : [];
  return dispatchCustomTool(shell ? [shell, ...widgets] : widgets, chatId, payload);
});
ipcMain.handle('interactive-preview:speech-level', (event, id: string, sample: import('./appearance-shell-types').AppearanceSpeechLevel) => {
  assertTrustedIpcSender(event);
  interactivePreviews.forwardSpeechLevel(event.sender, id, sample);
});
ipcMain.on('interactive-preview:room-session-reply', (event, id: string, reply: import('./room-session-types').RoomSessionReply) => {
  assertTrustedIpcSender(event);
  interactivePreviews.forwardRoomSession(event.sender, id, reply);
});
ipcMain.handle('interactive-preview:runtime-resource', (event, id: string, scopeId: string, notice: unknown) => {
  assertTrustedIpcSender(event);
  interactivePreviews.forwardRuntimeResource(event.sender, id, scopeId, notice);
});
ipcMain.handle('interactive-preview:appearance-state', (event, id: string, state: AppearanceShellState) => {
  assertTrustedIpcSender(event);
  interactivePreviews.updateAppearanceState(event.sender, id, state);
});
ipcMain.handle('interactive-preview:appearance-image', (event, id: string, requestId: string, url: string | null) => {
  assertTrustedIpcSender(event);
  interactivePreviews.resolveAppearanceImage(event.sender, id, requestId, url);
});
ipcMain.handle('interactive-preview:appearance-document', (event, id: string, requestId: string, result: unknown, error?: string) => {
  assertTrustedIpcSender(event);
  interactivePreviews.resolveAppearanceDocument(event.sender, id, requestId, result, error);
});
ipcMain.handle('interactive-preview:appearance-progress', (event, id: string, requestId: string, progress: import('./theme-ai-types').ThemeAiEvent) => {
  assertTrustedIpcSender(event);
  interactivePreviews.progressAppearanceDocument(event.sender,id,requestId,progress);
});
ipcMain.handle('interactive-preview:stop', (event, id: string) => {
  assertTrustedIpcSender(event);
  interactivePreviews.stop(event.sender, id);
});

function asarUnpackedPath(filePath: string) {
  return app.isPackaged ? filePath.replace('app.asar', 'app.asar.unpacked') : filePath;
}

function firstExistingPath(paths: string[]) {
  return paths.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function requireExistingPath(label: string, paths: string[]) {
  const found = firstExistingPath(paths);
  if (!found) {
    throw new Error(`${label} not found. Checked: ${paths.join('; ')}`);
  }
  return found;
}

const getFfmpegPath = () => {
  if (!ffmpegStatic) {
    throw new Error('ffmpeg-static did not resolve an ffmpeg binary');
  }

  return requireExistingPath('ffmpeg binary', [
    asarUnpackedPath(ffmpegStatic),
    ffmpegStatic,
  ]);
};

try {
  ffmpeg.setFfmpegPath(getFfmpegPath());
} catch (error) {
  console.error('[ffmpeg] failed to resolve binary:', error);
}

type VideoConversionJob = { cancel: () => void };
const activeVideoConversions = new Map<string, VideoConversionJob>();
const activeVideoOutputPaths = new Set<string>();

const sessionWriteFolders = new Set<string>();
const blockedAutoWriteExtensions = new Set([
  '.bat', '.cmd', '.com', '.exe', '.msi', '.ps1', '.reg', '.scr', '.sys',
  '.vbe', '.vbs', '.wsf', '.wsh', '.sh', '.bash', '.zsh', '.fish',
  '.desktop', '.service', '.socket', '.timer', '.dll',
]);

function normalizePathForComparison(filePath: string): string {
  const normalized = path.normalize(filePath);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function resolvePathThroughExistingAncestor(filePath: string): string {
  const absolute = path.resolve(filePath);
  let existing = absolute;

  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }

  const canonicalExisting = fs.existsSync(existing)
    ? fs.realpathSync.native(existing)
    : existing;
  return path.resolve(canonicalExisting, path.relative(existing, absolute));
}

function isPathInsideFolder(folderPath: string, targetPath: string): boolean {
  const relative = path.relative(folderPath, targetPath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// File tools may work in a draft. Publishing files and changing the index
// go through the user's review, even in a folder with session write access.
function checkSkillWrite(filePath: string) {
  const root = resolvePathThroughExistingAncestor(path.join(app.getPath('userData'), 'skills'));
  const target = resolvePathThroughExistingAncestor(filePath);
  if (!isPathInsideFolder(root, target)) return;
  const parts = path.relative(root, target).split(path.sep);
  if (parts[1] !== '.drafts' || parts.length < 5) throw Error('Use manage_skills edit to obtain an editable draft.');
}

function isSensitiveAutoWritePath(filePath: string): boolean {
  const resolved = normalizePathForComparison(path.resolve(filePath));
  const basename = path.basename(resolved).toLowerCase();
  const extension = path.extname(basename).toLowerCase();
  const segments = resolved.split(path.sep);

  if (blockedAutoWriteExtensions.has(extension)) return true;
  if (basename === '.env' || basename.startsWith('.env.')) return true;
  if (basename === 'package.json' || basename.endsWith('-lock.json')) return true;
  if (basename === 'pnpm-lock.yaml' || basename === 'yarn.lock') return true;
  if (basename === 'dockerfile' || basename.startsWith('docker-compose.')) return true;
  if (segments.includes('.git')) return true;
  if (segments.includes('.github') && segments.includes('workflows')) return true;
  return false;
}

function findGitWorkspaceFolder(filePath: string): string | null {
  let current = resolvePathThroughExistingAncestor(path.dirname(path.resolve(filePath)));

  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function findSuggestedWorkspaceFolder(filePath: string): string {
  return findGitWorkspaceFolder(filePath)
    ?? resolvePathThroughExistingAncestor(path.dirname(path.resolve(filePath)));
}

function grantSessionWriteFolder(folderPath: string): string {
  const folder = normalizePathForComparison(resolvePathThroughExistingAncestor(folderPath));
  sessionWriteFolders.add(folder);
  return folder;
}

function canAutoWriteFile(filePath: string): boolean {
  if (!filePath || isSensitiveAutoWritePath(filePath)) return false;
  const target = normalizePathForComparison(resolvePathThroughExistingAncestor(filePath));
  return [...sessionWriteFolders].some((folder) => isPathInsideFolder(folder, target));
}

function outputPathKey(filePath: string): string {
  return process.platform === 'win32' ? filePath.toLowerCase() : filePath;
}

// ── Wakeword (openWakeWord ONNX pipeline in Electron main) ────────────────

const getWakewordModelsDir = () => {
  return requireExistingPath('wakeword ONNX models directory', [
    app.isPackaged
      ? path.join(process.resourcesPath, 'wakeword', 'models')
      : path.join(__dirname, '..', '..', 'wakeword', 'models'),
  ]);
};

let wakewordService: WakeWordOnnxService | null = null;

function getWakewordService() {
  if (!wakewordService) {
    wakewordService = new WakeWordOnnxService({
      debounceMs: 2000,
      vadThreshold: 0.45,
      modelsDir: getWakewordModelsDir(),
      onDetected: (payload) => {
        console.log('[wakeword] detected:', payload);

        mainWindow?.webContents.send('wakeword:detected', payload);
        mainWindow?.webContents.send('pixel-avatar:state', {
          state: 'listening',
          source: 'wakeword',
        });
      },
    });
  }

  return wakewordService;
}

const bundledModelsPath = () => app.isPackaged
  ? path.join(process.resourcesPath, 'models') : path.join(__dirname, '..', '..', 'models');

// Dynamic whisper.exe path: dev vs packaged
const getWhisperExePath = () => {
  return requireExistingPath('whisper executable', [
    ...[
      'whisper-whisper-cli.exe',
      'whisper-cli.exe',
      'whisper-main.exe',
      'main.exe',
      'whisper.exe',
    ].map((fileName) => app.isPackaged
      ? path.join(process.resourcesPath, 'models', fileName)
      : path.join(__dirname, '..', '..', 'models', fileName)),
  ]);
};

// Load .env — in dev it's at project root, in packaged app it's bundled inside dist/main/
const envPath = firstExistingPath(app.isPackaged
  ? [
      path.join(process.resourcesPath, 'app.asar', '.env'),
      path.join(process.resourcesPath, 'app', '.env'),
      path.join(__dirname, '..', '..', '.env'),
      path.join(__dirname, '.env'),
    ]
  : [
      path.join(__dirname, '..', '..', '.env'),
    ]);

if (envPath) {
  dotenv.config({ path: envPath });
} else {
  console.warn('[env] .env file not found');
}

function normalizeWhisperLanguage(value: unknown) {
  const normalized = `${value || 'auto'}`.trim().toLowerCase().replace(/_/g, '-');
  if (normalized === 'auto') return 'auto';
  const baseLanguage = normalized.split('-')[0];
  return /^[a-z]{2,3}$/.test(baseLanguage) ? baseLanguage : 'auto';
}

let mainWindow: BrowserWindow | null = null;
let chatterBrowser: BrowserTabs | null = null;
let youtubeMusicBrowser: ChatterBrowser | null = null;
type DesktopBrowserSession = {
  key: string;
  chatId: number | null;
  browser: ChatterBrowser;
  preview: BrowserPreviewSession;
  idleTimer: ReturnType<typeof setTimeout> | null;
  busy: boolean;
  releaseJobSlot: (() => void) | null;
};

const searchSessions = new Map<string, DesktopBrowserSession>();
const googleAiSessions = new Map<string, DesktopBrowserSession>();
const webReaderSessions = new Map<string, DesktopBrowserSession>();
const browserSessionWindows = new Map<string, BrowserWindow>();
type DesktopBrowserRuntimeSettings = {
  concurrency: number;
  searchEnabled: boolean;
  readerEnabled: boolean;
};

const DEFAULT_BROWSER_RUNTIME_SETTINGS: DesktopBrowserRuntimeSettings = {
  concurrency: 2,
  searchEnabled: true,
  readerEnabled: true,
};
let browserRuntimeSettings = { ...DEFAULT_BROWSER_RUNTIME_SETTINGS };
let activeBrowserJobs = 0;
const browserJobWaiters: Array<() => void> = [];
let nextBrowserWorkerId = 0;
let searchChallengeWindow: BrowserWindow | null = null;
let activeChallengeBrowser: ChatterBrowser | null = null;
type QueuedBrowserChallenge = { browser: ChatterBrowser; title: string; onClosed?: () => void };
const queuedBrowserChallenges: QueuedBrowserChallenge[] = [];
const detachedToolWindows = new Map<string, BrowserWindow>();
let tray: Tray | null = null;
const widgetTrayIcons = new Map<string, { icon: Tray; name: string }>();

function syncWidgetTrayIcons(instances: WidgetInstance[]) {
  const assigned = instances.filter(item => item.placement === 'tray' && !item.collapsed);
  let changed = false;
  for (const [id, entry] of widgetTrayIcons) {
    if (assigned.some(item => item.id === id)) continue;
    entry.icon.destroy();
    widgetTrayIcons.delete(id);
    changed = true;
  }
  for (const item of assigned) {
    let entry = widgetTrayIcons.get(item.id);
    if (!entry) {
      const icon = createWidgetTrayIcon(item.id, item.projectId, (bounds, id) => nativeWidgets.toggleTray(bounds, id));
      entry = { icon, name: '' };
      widgetTrayIcons.set(item.id, entry);
      changed = true;
    }
    if (entry.name !== item.name) {
      entry.name = item.name;
      entry.icon.setToolTip(item.name + ' · Chatter');
      changed = true;
    }
  }
  if (changed) rebuildTrayMenu();
}
let isQuitting = false;
let notificationsEnabled = true;
const shownNotificationIds = new Set<string>();
const activeNotifications = new Map<string, Notification>();
const confirmationNotificationWindows = new Map<string, BrowserWindow>();
let trayLabels = {
  open: 'Open Chatter',
  notifications: 'Notifications',
  quit: 'Quit',
  searchVerification: 'Complete search verification',
};

const SEARCH_IDLE_TIMEOUT_MS = 2 * 60 * 1000;
const BROWSER_JOB_CONCURRENCY_MIN = 1;
const BROWSER_JOB_CONCURRENCY_MAX = 6;

function browserRuntimeSettingsPath(): string {
  return path.join(app.getPath('userData'), 'desktop-browser-settings.json');
}

function normalizeBrowserRuntimeSettings(value: any): DesktopBrowserRuntimeSettings {
  const concurrency = Math.min(BROWSER_JOB_CONCURRENCY_MAX, Math.max(
    BROWSER_JOB_CONCURRENCY_MIN,
    Math.round(Number(value?.concurrency) || DEFAULT_BROWSER_RUNTIME_SETTINGS.concurrency),
  ));
  return {
    concurrency,
    searchEnabled: value?.searchEnabled !== false,
    readerEnabled: value?.readerEnabled !== false,
  };
}

function loadBrowserRuntimeSettings(): void {
  try {
    browserRuntimeSettings = normalizeBrowserRuntimeSettings(JSON.parse(fs.readFileSync(browserRuntimeSettingsPath(), 'utf8')));
  } catch {
    browserRuntimeSettings = { ...DEFAULT_BROWSER_RUNTIME_SETTINGS };
  }
}

function saveBrowserRuntimeSettings(): void {
  fs.writeFileSync(browserRuntimeSettingsPath(), JSON.stringify(browserRuntimeSettings), 'utf8');
}

function drainBrowserJobQueue(): void {
  while (activeBrowserJobs < browserRuntimeSettings.concurrency && browserJobWaiters.length > 0) {
    activeBrowserJobs += 1;
    browserJobWaiters.shift()?.();
  }
}

function acquireBrowserJobSlot(): Promise<() => void> {
  return new Promise(resolve => {
    const grant = () => {
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        activeBrowserJobs = Math.max(0, activeBrowserJobs - 1);
        drainBrowserJobQueue();
      });
    };
    if (activeBrowserJobs < browserRuntimeSettings.concurrency) {
      activeBrowserJobs += 1;
      grant();
    } else {
      browserJobWaiters.push(grant);
    }
  });
}
const WEB_READER_IDLE_TIMEOUT_MS = 2 * 60 * 1000;
const GOOGLE_AI_IDLE_TIMEOUT_MS = 15 * 60 * 1000;

function createSearchBrowser(): ChatterBrowser {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('search_browser_unavailable');
  return new ChatterBrowser(mainWindow, {
    homeUrl: 'https://www.google.com/',
    stateChannel: 'search-browser:state',
    partition: 'persist:chatter-search',
    backgroundSize: { width: 1280, height: 900 },
  });
}

function createGoogleAiBrowser(): ChatterBrowser {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('google_ai_unavailable');
  return new ChatterBrowser(mainWindow, {
    homeUrl: 'https://www.google.com/ai',
    stateChannel: 'google-ai:state',
    partition: 'persist:chatter-search',
    backgroundSize: { width: 1280, height: 900 },
  });
}

function createWebReaderBrowser(): ChatterBrowser {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('web_reader_unavailable');
  return new ChatterBrowser(mainWindow, {
    homeUrl: 'about:blank',
    stateChannel: 'web-reader:state',
    partition: 'chatter-web-reader',
    backgroundSize: { width: 1280, height: 900 },
    blockDownloads: true,
    blockPrivateNetwork: true,
    clearStorageOnDestroy: true,
  });
}

function sendActiveBackgroundActivityPreview(payload: ActiveBackgroundActivityPreview): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('background-activity:preview', payload);
}

function sendBackgroundActivityState(snapshot: BackgroundActivitySnapshot): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('background-activities:changed', snapshot);
}

const backgroundActivityRegistry = new BackgroundActivityRegistry({
  emitState: sendBackgroundActivityState,
  emitActivePreview: sendActiveBackgroundActivityPreview,
});

const appToolActivityId = (toolId: string): string => `app-tool:${toolId}`;
const browserSessionActivityId = (source: BrowserPreviewSource, chatId: number | null): string => (
  `browser-session:${source}:${chatId ?? 'unscoped'}`
);

let chatterBrowserRegistryTimer: ReturnType<typeof setTimeout> | null = null;
let chatterBrowserRegistryRun = 0;

const trackedTabs = new Set<number>();
function scheduleChatterBrowserRegistrySync(): void {
  if (chatterBrowserRegistryTimer) clearTimeout(chatterBrowserRegistryTimer);
  const run = ++chatterBrowserRegistryRun;
  chatterBrowserRegistryTimer = setTimeout(() => {
    chatterBrowserRegistryTimer = null;
    const browser = chatterBrowser;
    if (!browser) return;
    const state = browser.getState();
    const tabs = state.tabs.filter(tab => tab.agent || (tab.id !== state.activeTabId && tab.url && tab.url !== 'about:blank'));
    for (const id of trackedTabs) {
      if (tabs.some(tab => tab.id === id)) continue;
      backgroundActivityRegistry.remove('browser-tab:' + id);
      trackedTabs.delete(id);
    }
    for (const tab of tabs) {
      trackedTabs.add(tab.id);
      const size = tab.viewport ? ` · ${tab.viewport.width}×${tab.viewport.height}` : '';
      backgroundActivityRegistry.upsert({
        id: 'browser-tab:' + tab.id, chatId: tab.agent?.chatId ?? null,
        title: (tab.agent?.name ? tab.agent.name + ' · ' : '') + (tab.title || tab.url || 'Browser') + size,
        status: tab.agent || tab.isLoading ? 'working' : 'idle',
        openTarget: { type: 'app_tool', toolId: 'browser', tabId: tab.id },
      });
    }
    if (!state.url || state.url === 'about:blank' || trackedTabs.has(state.activeTabId)) {
      backgroundActivityRegistry.remove(appToolActivityId('browser'));
      return;
    }
    const openTarget = { type: 'app_tool', toolId: 'browser', title: 'Browser', tabId: state.activeTabId } as const;
    const previous = backgroundActivityRegistry.get(appToolActivityId('browser'));
    backgroundActivityRegistry.upsert({
      id: appToolActivityId('browser'),
      chatId: null,
      status: state.isLoading ? 'working' : 'idle',
      image: previous?.openTarget.type === 'app_tool' && previous.openTarget.tabId === state.activeTabId ? previous.image : undefined,
      title: state.title || state.url,
      openTarget,
    });
    void browser.active.capturePreview().then((image) => {
      if (run !== chatterBrowserRegistryRun || chatterBrowser !== browser || !image) return;
      const latest = browser.getState();
      backgroundActivityRegistry.upsert({
        id: appToolActivityId('browser'),
        chatId: null,
        status: latest.isLoading ? 'working' : 'idle',
        image,
        title: latest.title || latest.url,
        openTarget,
      });
    });
  }, 120);
  chatterBrowserRegistryTimer.unref?.();
}

function createBrowserPreview(source: BrowserPreviewSource): BrowserPreviewSession {
  return new BrowserPreviewSession({
    source,
    getMainWindow: () => mainWindow,
    emit: updateBrowserBackgroundActivity,
  });
}

function updateBrowserBackgroundActivity(payload: BrowserPreviewPayload): void {
  if (!payload.source) return;
  const id = browserSessionActivityId(payload.source, payload.chatId);
  const previous = backgroundActivityRegistry.get(id);
  backgroundActivityRegistry.upsert({
    id,
    chatId: payload.chatId,
    title: payload.source === 'google_ai' ? 'Google AI' : payload.source === 'web_reader' ? 'Web page' : 'Web search',
    status: payload.active ? 'working' : previous?.status === 'challenge' ? 'challenge' : 'idle',
    image: payload.image ?? previous?.image,
    openTarget: { type: 'browser_session', sessionId: id },
  });
}

function dismissChallengeForBrowser(browser: ChatterBrowser): void {
  if (activeChallengeBrowser !== browser) return;
  activeChallengeBrowser = null;
  if (searchChallengeWindow && !searchChallengeWindow.isDestroyed()) searchChallengeWindow.close();
}

const browserSessionKey = (chatId: number | null): string => `${chatId ?? 'unscoped'}`;

function getBrowserSession(
  sessions: Map<string, DesktopBrowserSession>,
  source: BrowserPreviewSource,
  chatId: number | null,
  createBrowser: () => ChatterBrowser,
): DesktopBrowserSession {
  const key = browserSessionKey(chatId);
  let session = sessions.get(key);
  if (!session) {
    session = { key, chatId, browser: createBrowser(), preview: createBrowserPreview(source), idleTimer: null, busy: false, releaseJobSlot: null };
    sessions.set(key, session);
  }
  return session;
}

async function acquirePooledBrowserSession(
  sessions: Map<string, DesktopBrowserSession>,
  source: BrowserPreviewSource,
  chatId: number | null,
  createBrowser: () => ChatterBrowser,
): Promise<DesktopBrowserSession> {
  const releaseJobSlot = await acquireBrowserJobSlot();
  let session: DesktopBrowserSession | undefined;
  try {
    session = [...sessions.values()].find(candidate => !candidate.busy);
    if (!session) {
      const key = `worker-${++nextBrowserWorkerId}`;
      session = { key, chatId, browser: createBrowser(), preview: createBrowserPreview(source), idleTimer: null, busy: false, releaseJobSlot: null };
      sessions.set(key, session);
    }
  } catch (error) {
    releaseJobSlot();
    throw error;
  }
  clearBrowserIdleTimer(session);
  session.busy = true;
  session.releaseJobSlot = releaseJobSlot;
  if (session.chatId !== chatId) {
    const previousId = browserSessionActivityId(source, session.chatId);
    const previousViewer = browserSessionWindows.get(previousId);
    if (previousViewer && !previousViewer.isDestroyed()) previousViewer.close();
    browserSessionWindows.delete(previousId);
    backgroundActivityRegistry.remove(previousId);
    session.chatId = chatId;
  }
  return session;
}

function releasePooledBrowserSession(
  sessions: Map<string, DesktopBrowserSession>,
  source: BrowserPreviewSource,
  session: DesktopBrowserSession,
  timeoutMs: number,
): void {
  if (!session.busy) return;
  session.busy = false;
  const release = session.releaseJobSlot;
  session.releaseJobSlot = null;
  release?.();
  if (sessions.get(session.key) === session) scheduleBrowserIdleClose(sessions, source, session, timeoutMs);
}

function clearBrowserIdleTimer(session: DesktopBrowserSession): void {
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = null;
}

function closeBrowserSession(
  sessions: Map<string, DesktopBrowserSession>,
  source: BrowserPreviewSource,
  session: DesktopBrowserSession,
  reason: 'explicit' | 'idle_timeout' | 'shutdown',
): boolean {
  if (sessions.get(session.key) !== session) return false;
  const { chatId } = session;
  clearBrowserIdleTimer(session);
  if (session.busy) {
    session.busy = false;
    const release = session.releaseJobSlot;
    session.releaseJobSlot = null;
    release?.();
  }
  sessions.delete(session.key);
  const registryId = browserSessionActivityId(source, chatId);
  const viewer = browserSessionWindows.get(registryId);
  if (viewer && !viewer.isDestroyed()) viewer.close();
  browserSessionWindows.delete(registryId);
  if (activeChallengeBrowser === session.browser) {
    activeChallengeBrowser = null;
    if (searchChallengeWindow && !searchChallengeWindow.isDestroyed()) searchChallengeWindow.close();
  }
  session.preview.release(session.browser);
  session.preview.destroy();
  session.browser.destroy();
  backgroundActivityRegistry.remove(registryId);
  console.log(`[${source}] desktop browser session closed`, { chatId, reason });
  return true;
}

function scheduleBrowserIdleClose(
  sessions: Map<string, DesktopBrowserSession>,
  source: BrowserPreviewSource,
  session: DesktopBrowserSession,
  timeoutMs: number,
): void {
  clearBrowserIdleTimer(session);
  if (session.busy) return;
  const viewer = browserSessionWindows.get(browserSessionActivityId(source, session.chatId));
  if (viewer && !viewer.isDestroyed()) return;
  session.idleTimer = setTimeout(() => {
    session.idleTimer = null;
    if (sessions.get(session.key) === session) {
      closeBrowserSession(sessions, source, session, 'idle_timeout');
    }
  }, timeoutMs);
  session.idleTimer.unref?.();
}

function showSearchChallengeWindow(
  browser: ChatterBrowser,
  title = trayLabels.searchVerification,
  onClosed?: () => void,
): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    onClosed?.();
    return;
  }
  if (searchChallengeWindow && !searchChallengeWindow.isDestroyed()) {
    if (activeChallengeBrowser === browser) {
      searchChallengeWindow.show();
      searchChallengeWindow.focus();
    } else if (!queuedBrowserChallenges.some(item => item.browser === browser)) {
      queuedBrowserChallenges.push({ browser, title, onClosed });
    }
    return;
  }

  const challengeWindow = new BrowserWindow({
    width: 920,
    height: 720,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: `Chatter — ${title}`,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  searchChallengeWindow = challengeWindow;
  activeChallengeBrowser = browser;

  const syncBounds = () => {
    if (!activeChallengeBrowser || challengeWindow.isDestroyed()) return;
    const [width, height] = challengeWindow.getContentSize();
    activeChallengeBrowser.setVisible(true, { x: 0, y: 0, width, height }, 'search-challenge', challengeWindow);
  };
  challengeWindow.on('resize', syncBounds);
  challengeWindow.on('close', () => {
    if (activeChallengeBrowser && mainWindow && !mainWindow.isDestroyed()) activeChallengeBrowser.moveToHost(mainWindow);
  });
  challengeWindow.on('closed', () => {
    const closedBrowser = activeChallengeBrowser;
    onClosed?.();
    if (searchChallengeWindow === challengeWindow) searchChallengeWindow = null;
    activeChallengeBrowser = null;
    const searchSession = [...searchSessions.values()].find((session) => session.browser === closedBrowser);
    const googleAiSession = [...googleAiSessions.values()].find((session) => session.browser === closedBrowser);
    const webReaderSession = [...webReaderSessions.values()].find((session) => session.browser === closedBrowser);
    if (searchSession) {
      backgroundActivityRegistry.setStatus(browserSessionActivityId('web_search', searchSession.chatId), 'idle');
      scheduleBrowserIdleClose(searchSessions, 'web_search', searchSession, SEARCH_IDLE_TIMEOUT_MS);
    }
    if (googleAiSession) {
      backgroundActivityRegistry.setStatus(browserSessionActivityId('google_ai', googleAiSession.chatId), 'idle');
    }
    if (webReaderSession && !webReaderSession.busy) {
      backgroundActivityRegistry.setStatus(browserSessionActivityId('web_reader', webReaderSession.chatId), 'idle');
      scheduleBrowserIdleClose(webReaderSessions, 'web_reader', webReaderSession, WEB_READER_IDLE_TIMEOUT_MS);
    }
    const nextChallenge = queuedBrowserChallenges.shift();
    if (nextChallenge) setImmediate(() => showSearchChallengeWindow(nextChallenge.browser, nextChallenge.title, nextChallenge.onClosed));
  });

  syncBounds();
  challengeWindow.show();
  challengeWindow.focus();
}

type DesktopNotificationPayload = {
  id: string;
  title: string;
  body: string;
  chatId?: number;
  confirmationId?: string;
  sensitive?: boolean;
  reviewOnly?: boolean;
  actions?: { open: string; allow: string; decline: string };
};

function notificationSettingsPath() {
  return path.join(app.getPath('userData'), 'notification-settings.json');
}

function loadNotificationSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(notificationSettingsPath(), 'utf8')) as { enabled?: unknown };
    notificationsEnabled = parsed.enabled !== false;
  } catch {
    notificationsEnabled = true;
  }
}

function saveNotificationSettings() {
  try {
    fs.writeFileSync(notificationSettingsPath(), JSON.stringify({ enabled: notificationsEnabled }), 'utf8');
  } catch (error) {
    console.error('[notifications] failed to save settings:', error);
  }
}

function showMainWindow(chatId?: number) {
  if (!app.isReady()) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (typeof chatId === 'number' && Number.isFinite(chatId)) {
    mainWindow.webContents.send('notification:open-chat', { chatId });
  }
}

type VoiceTrayState = { viewId: string; chatId: number; status: string; micAction: string; endAction: string; openAction: string };
let voiceTray: VoiceTrayState | undefined;

ipcMain.handle('voice:tray-state', (event, viewId: string, value: VoiceTrayState | null) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents || typeof viewId !== 'string') return;
  if (value === null) {
    if (voiceTray?.viewId !== viewId) return;
    voiceTray = undefined;
  } else {
    if (!value || !Number.isSafeInteger(value.chatId) || ![value.status, value.micAction, value.endAction, value.openAction]
      .every(label => typeof label === 'string' && label.length > 0 && label.length <= 120)) return;
    voiceTray = { ...value, viewId };
  }
  rebuildTrayMenu();
});

function rebuildTrayMenu() {
  if (!tray) return;
  const voice = voiceTray;
  const signalVoice = (action: 'mute' | 'end' | 'open') => mainWindow?.webContents.send('voice:tray-action', { viewId: voice?.viewId, action });
  tray.setToolTip(voice ? 'Chatter · ' + voice.status : 'Chatter');
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(voice ? [
      { label: voice.status, enabled: false },
      { label: voice.openAction, click: () => { showMainWindow(); signalVoice('open'); } },
      { label: voice.micAction, click: () => signalVoice('mute') },
      { label: voice.endAction, click: () => signalVoice('end') },
      { type: 'separator' as const },
    ] : []),
    { label: trayLabels.open, click: () => showMainWindow() },
    ...(effectDesktop.enabled ? [{ label: app.getLocale().startsWith('ru')
      ? 'Выключить эффекты рабочего стола' : 'Disable desktop effects', click: () => effectDesktop.disable() }]
      : effectDesktop.paused ? [{ label: app.getLocale().startsWith('ru')
        ? 'Включить эффекты рабочего стола' : 'Enable desktop effects', click: () => effectDesktop.resume() }] : []),
    ...Array.from(widgetTrayIcons, ([id, entry]) => ({
      label: entry.name, click: () => nativeWidgets.toggleTray(tray?.getBounds(), id),
    })),
    {
      label: trayLabels.notifications,
      type: 'checkbox',
      checked: notificationsEnabled,
      click: (item) => setNotificationsEnabled(item.checked),
    },
    { type: 'separator' },
    {
      label: trayLabels.quit,
      click: () => {
        isQuitting = true;
    void localMcp?.closeAll();
        app.quit();
      },
    },
  ]));
}

function setNotificationsEnabled(enabled: boolean) {
  notificationsEnabled = enabled;
  if (!enabled) {
    closeConfirmationNotificationWindows();
  }
  saveNotificationSettings();
  rebuildTrayMenu();
  mainWindow?.webContents.send('notifications:enabled-changed', enabled);
}

function closeConfirmationNotificationWindows() {
  for (const window of confirmationNotificationWindows.values()) {
    if (!window.isDestroyed()) window.close();
  }
  confirmationNotificationWindows.clear();
}

function dismissDesktopNotification(id: string) {
  const confirmationWindow = confirmationNotificationWindows.get(id);
  if (confirmationWindow && !confirmationWindow.isDestroyed()) confirmationWindow.close();
  confirmationNotificationWindows.delete(id);

  const notification = activeNotifications.get(id);
  if (notification) notification.close();
  activeNotifications.delete(id);
}

function createTray() {
  if (tray) return;
  tray = new Tray(getAppIconPath());
  tray.setToolTip('Chatter');
  tray.on('click', (_event, bounds) => {
    if (!nativeWidgets.toggleTray(bounds)) showMainWindow();
  });
  rebuildTrayMenu();
}

function escapeNotificationHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] || character);
}

function positionConfirmationNotificationWindows() {
  const windows = [...confirmationNotificationWindows.values()].filter(window => !window.isDestroyed());
  if (windows.length === 0) return;
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const margin = 16;
  const gap = 12;
  windows.slice(-3).forEach((window, index, visibleWindows) => {
    const [width, height] = window.getSize();
    const x = display.workArea.x + display.workArea.width - width - margin;
    const fromBottom = visibleWindows.length - 1 - index;
    const y = display.workArea.y + display.workArea.height - height - margin - fromBottom * (height + gap);
    window.setPosition(x, Math.max(display.workArea.y + margin, y), false);
  });
}

function showConfirmationNotificationWindow(payload: DesktopNotificationPayload) {
  const confirmationId = payload.confirmationId;
  const labels = payload.actions;
  if (!confirmationId || !labels) return false;

  const existing = confirmationNotificationWindows.get(payload.id);
  if (existing && !existing.isDestroyed()) {
    existing.showInactive();
    return true;
  }

  const notificationWindow = new BrowserWindow({
    width: 440,
    height: 250,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    roundedCorners: true,
    backgroundColor: '#dfe6ef',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  confirmationNotificationWindows.set(payload.id, notificationWindow);
  if (confirmationNotificationWindows.size > 3) {
    const oldestEntry = confirmationNotificationWindows.entries().next().value as [string, BrowserWindow] | undefined;
    if (oldestEntry && oldestEntry[0] !== payload.id && !oldestEntry[1].isDestroyed()) oldestEntry[1].close();
  }

  const button = (action: 'open' | 'allow' | 'decline', label: string, variant: 'primary' | 'secondary' | 'danger') =>
    `<a class="button ${variant}" href="chatter-notification-action://${action}">${escapeNotificationHtml(label)}</a>`;
  const buttons = [
    button('open', labels.open, 'secondary'),
    ...(!payload.reviewOnly && !payload.sensitive ? [button('allow', labels.allow, 'primary')] : []),
    ...(!payload.reviewOnly ? [button('decline', labels.decline, 'danger')] : []),
  ].join('');
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  :root {
    --bg-primary: #ffffff;
    --bg-secondary: #dfe6ef;
    --bg-modal-hover: #d6dee9;
    --border-medium: #adbccf;
    --text-primary: #080f1d;
    --text-muted: #3d5a7a;
    --accent: #122d4d;
    --color-error: #b91c1c;
  }
  * { box-sizing: border-box; }
  html, body { width: 100%; height: 100%; margin: 0; font-family: Inter, "Segoe UI", sans-serif; color: var(--text-primary); background: var(--bg-secondary); }
  body { border: 1px solid var(--border-medium); border-radius: 12px; overflow: hidden; }
  .card { height: 100%; padding: 22px; display: flex; flex-direction: column; }
  .header { display: flex; align-items: center; gap: 10px; margin-bottom: 13px; }
  .mark { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: #fff; background: ${payload.sensitive ? 'var(--color-error)' : 'var(--accent)'}; font-weight: 700; }
  h1 { min-width: 0; margin: 0; font-size: 17px; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .body { flex: 1; overflow: hidden; color: var(--text-muted); font-size: 14px; line-height: 1.45; white-space: pre-line; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
  .button { padding: 9px 15px; border: 1px solid var(--border-medium); border-radius: 8px; color: var(--text-primary); background: var(--bg-primary); text-decoration: none; font-size: 13px; font-weight: 600; }
  .button:hover { background: var(--bg-modal-hover); }
  .button.primary { color: #fff; border-color: var(--accent); background: var(--accent); }
  .button.primary:hover { background: #0b223d; }
  .button.danger { color: var(--color-error); border-color: #d99b9b; }
  .button.danger:hover { background: #fff0ef; }
</style></head><body><main class="card">
  <div class="header"><div class="mark">C</div><h1>${escapeNotificationHtml(payload.title.slice(0, 120))}</h1></div>
  <div class="body">${escapeNotificationHtml(payload.body.slice(0, 500))}</div>
  <div class="actions">${buttons}</div>
</main></body></html>`;

  const closeWindow = () => {
    if (!notificationWindow.isDestroyed()) notificationWindow.close();
  };
  const handleAction = (action: string) => {
    if (action === 'open') {
      closeWindow();
      showMainWindow(payload.chatId);
      return;
    }
    if (action !== 'allow' && action !== 'decline') return;
    if (payload.reviewOnly) return;
    if (action === 'allow' && payload.sensitive) return;
    mainWindow?.webContents.send('notification:confirmation-action', {
      confirmationId,
      action,
    });
    closeWindow();
  };

  notificationWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  notificationWindow.webContents.on('will-navigate', (event, rawUrl) => {
    event.preventDefault();
    try {
      const url = new URL(rawUrl);
      if (url.protocol === 'chatter-notification-action:') handleAction(url.hostname);
    } catch {
      // Ignore malformed navigation from the isolated notification document.
    }
  });
  notificationWindow.once('ready-to-show', () => {
    positionConfirmationNotificationWindows();
    notificationWindow.showInactive();
  });
  notificationWindow.on('closed', () => {
    confirmationNotificationWindows.delete(payload.id);
    positionConfirmationNotificationWindows();
  });
  void notificationWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  positionConfirmationNotificationWindows();
  return true;
}

function showDesktopNotification(payload: DesktopNotificationPayload) {
  if (!notificationsEnabled) return false;
  if (mainWindow?.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused()) return false;
  if (!payload.id || shownNotificationIds.has(payload.id)) return false;
  shownNotificationIds.add(payload.id);
  if (shownNotificationIds.size > 2000) {
    const oldestId = shownNotificationIds.values().next().value;
    if (oldestId) shownNotificationIds.delete(oldestId);
  }

  if (process.platform === 'win32' && payload.confirmationId && payload.actions) {
    return showConfirmationNotificationWindow(payload);
  }
  if (!Notification.isSupported()) return false;

  const labels = payload.actions;
  const actionNames = payload.confirmationId && labels
    ? (payload.reviewOnly
      ? [{ type: 'button' as const, text: labels.open }]
      : payload.sensitive
      ? [{ type: 'button' as const, text: labels.open }, { type: 'button' as const, text: labels.decline }]
      : [{ type: 'button' as const, text: labels.open }, { type: 'button' as const, text: labels.allow }, { type: 'button' as const, text: labels.decline }])
    : [];
  const notification = new Notification({
    title: payload.title.slice(0, 120),
    body: payload.body.slice(0, 500),
    icon: getAppIconPath(),
    ...(process.platform === 'darwin'
      ? { actions: actionNames, closeButtonText: labels?.decline }
      : {}),
  });
  activeNotifications.set(payload.id, notification);

  const open = () => showMainWindow(payload.chatId);
  notification.on('click', open);
  notification.on('action', (_event, index) => {
    if (!payload.confirmationId) return open();
    const action = payload.reviewOnly
      ? 'open'
      : payload.sensitive
      ? (index === 0 ? 'open' : 'decline')
      : (index === 0 ? 'open' : index === 1 ? 'allow' : 'decline');
    if (action === 'open') return open();
    mainWindow?.webContents.send('notification:confirmation-action', {
      confirmationId: payload.confirmationId,
      action,
    });
  });
  notification.on('close', () => activeNotifications.delete(payload.id));
  notification.on('failed', () => activeNotifications.delete(payload.id));
  notification.show();
  return true;
}

function inspectionEntry() {
  const entry = app.isPackaged ? pathToFileURL(getRendererEntryPath()).href : 'http://localhost:5173/';
  return entry + '?themeInspection=1';
}

function getRendererEntryPath(): string {
  return path.join(__dirname, '../renderer/index.html');
}

function getAppIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', '..', 'build', 'icon.ico');
}

function isTrustedRendererUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (!app.isPackaged) {
      return url.protocol === 'http:'
        && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
        && url.port === '5173';
    }

    const expected = new URL(`file:///${getRendererEntryPath().replace(/\\/g, '/')}`);
    return url.protocol === 'file:' && url.pathname === expected.pathname;
  } catch {
    return false;
  }
}

function isTrustedIpcSender(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const senderFrame = event.senderFrame;
  const belongsToAppWindow = themeToolHosts.trusted(event.sender)||event.sender === mainWindow?.webContents
    || [...detachedToolWindows.values()].some((window) => !window.isDestroyed() && event.sender === window.webContents);
  return belongsToAppWindow
    && senderFrame !== null
    && senderFrame === event.sender.mainFrame
    && isTrustedRendererUrl(senderFrame.url);
}

function assertTrustedIpcSender(event: Electron.IpcMainInvokeEvent): void {
  if (isTrustedIpcSender(event)) return;
  console.warn('[ipc] rejected untrusted sender', { url: event.senderFrame?.url || 'unknown' });
  throw new Error('untrusted_ipc_sender');
}

const terminals = new LocalTerminals(message => mainWindow?.webContents.send('terminal:event', message));
ipcMain.handle('terminal:control', (event, message) => {
  assertTrustedIpcSender(event);
  if (event.sender !== mainWindow?.webContents) throw Error('untrusted_terminal');
  terminals.handle(message);
});

// Only the packaged executable can start independently of the development server.
const windowsStartupName = 'Chatter';
function startsAtWindowsLogin() {
  return app.getLoginItemSettings().launchItems.some(item =>
    item.name === windowsStartupName && item.scope === 'user' && item.enabled);
}
ipcMain.handle('app:get-windows-startup', event => {
  assertTrustedIpcSender(event);
  return process.platform === 'win32' && app.isPackaged ? startsAtWindowsLogin() : null;
});
ipcMain.handle('app:set-windows-startup', (event, enabled: boolean) => {
  assertTrustedIpcSender(event);
  if (process.platform !== 'win32' || !app.isPackaged || typeof enabled !== 'boolean') {
    throw new Error('windows_startup_unavailable');
  }
  app.setLoginItemSettings({ name: windowsStartupName, openAtLogin: enabled, enabled });
  const actual = startsAtWindowsLogin();
  if (actual !== enabled) throw new Error('windows_startup_change_failed');
  return actual;
});

const textMenuActions = new WeakMap<Electron.WebContents, Set<TextMenuAction>>();
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-frame-navigate', event => {
    if (event.frame?.url.startsWith(EFFECT_SCHEME + ':')) event.preventDefault();
  });
  contents.on('context-menu', (event, params) => {
    const belongsToApp = themeToolHosts.trusted(contents)||contents === mainWindow?.webContents
      || [...detachedToolWindows.values()].some(window => !window.isDestroyed() && window.webContents === contents);
    if (!belongsToApp || !isTrustedRendererUrl(contents.getURL())) return;
    const items = getTextMenuItems(params);
    textMenuActions.delete(contents);
    if (!items.length) return;
    event.preventDefault();
    textMenuActions.set(contents, new Set(items.filter(item => item.enabled).map(item => item.action)));
    const zoom = contents.getZoomFactor();
    contents.send('text-menu:open', { x: params.x / zoom, y: params.y / zoom, items });
  });
});

ipcMain.handle('text-menu:action', (event, action: TextMenuAction) => {
  assertTrustedIpcSender(event);
  const allowed = textMenuActions.get(event.sender);
  textMenuActions.delete(event.sender);
  if (!allowed?.has(action) || event.sender.isDestroyed()) return;
  switch (action) {
    case 'undo': event.sender.undo(); break;
    case 'redo': event.sender.redo(); break;
    case 'cut': event.sender.cut(); break;
    case 'copy': event.sender.copy(); break;
    case 'paste': event.sender.paste(); break;
    case 'selectAll': event.sender.selectAll(); break;
  }
});

// Register sync IPC handlers before createWindow (preload calls these at load time)
ipcMain.on('get-app-version', (event) => {
  if (!isTrustedIpcSender(event)) {
    console.warn('[ipc] rejected untrusted sender for get-app-version', { url: event.senderFrame?.url || 'unknown' });
    event.returnValue = null;
    return;
  }
  event.returnValue = app.getVersion();
});

ipcMain.handle('i18n:get-installation-language', event => {
  assertTrustedIpcSender(event);
  try {
    const file = path.join(app.getPath('userData'), 'installer-settings.json');
    const info = fs.statSync(file);
    if (!info.isFile() || info.size > 1024) return null;
    const { language } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof language === 'string' && language.length <= 16 ? language : null;
  } catch {
    return null;
  }
});

ipcMain.handle('i18n:get-system-languages', (event) => {
  assertTrustedIpcSender(event);
  const languages = [
    app.getSystemLocale(),
    ...app.getPreferredSystemLanguages(),
  ].filter(Boolean);

  return [...new Set(languages)];
});

ipcMain.handle('window:set-title-bar-overlay', (event, colors: { color?: unknown; symbolColor?: unknown }) => {
  assertTrustedIpcSender(event);
  if (process.platform === 'darwin' || !mainWindow) return;

  const isHexColor = (value: unknown): value is string =>
    typeof value === 'string' && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value);

  if (!isHexColor(colors?.color) || !isHexColor(colors?.symbolColor)) {
    throw new Error('invalid_title_bar_colors');
  }

  mainWindow.setTitleBarOverlay({
    color: colors.color,
    symbolColor: colors.symbolColor,
    height: 40,
  });
});

ipcMain.handle('window:capture-page-region', async (event, bounds: Partial<Electron.Rectangle>) => {
  assertTrustedIpcSender(event);
  const values = [bounds?.x, bounds?.y, bounds?.width, bounds?.height];
  if (!values.every(value => typeof value === 'number' && Number.isFinite(value))) {
    throw new Error('invalid_capture_bounds');
  }
  const rectangle = {
    x: Math.max(0, Math.floor(bounds.x!)),
    y: Math.max(0, Math.floor(bounds.y!)),
    width: Math.min(8192, Math.max(1, Math.ceil(bounds.width!))),
    height: Math.min(8192, Math.max(1, Math.ceil(bounds.height!))),
  };
  const image = await event.sender.capturePage(rectangle);
  return { dataUrl: image.toDataURL() };
});

ipcMain.handle('notifications:get-enabled', (event) => {
  assertTrustedIpcSender(event);
  return notificationsEnabled;
});

ipcMain.handle('notifications:set-enabled', (event, enabled: unknown) => {
  assertTrustedIpcSender(event);
  if (typeof enabled !== 'boolean') throw new Error('invalid_notification_setting');
  setNotificationsEnabled(enabled);
  return notificationsEnabled;
});

ipcMain.handle('notifications:set-labels', (event, labels: Partial<typeof trayLabels>) => {
  assertTrustedIpcSender(event);
  const clean = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : fallback;
  trayLabels = {
    open: clean(labels?.open, trayLabels.open),
    notifications: clean(labels?.notifications, trayLabels.notifications),
    quit: clean(labels?.quit, trayLabels.quit),
    searchVerification: clean(labels?.searchVerification, trayLabels.searchVerification),
  };
  rebuildTrayMenu();
});

ipcMain.handle('notifications:show', (event, payload: DesktopNotificationPayload) => {
  assertTrustedIpcSender(event);
  if (!payload || typeof payload.id !== 'string' || typeof payload.title !== 'string' || typeof payload.body !== 'string') {
    throw new Error('invalid_notification_payload');
  }
  return showDesktopNotification(payload);
});

ipcMain.handle('notifications:dismiss', (event, id: unknown) => {
  assertTrustedIpcSender(event);
  if (typeof id !== 'string' || !id.trim()) throw new Error('invalid_notification_id');
  dismissDesktopNotification(id.trim());
});

function openExternalHttpUrl(rawUrl: string) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    void shell.openExternal(url.href).catch(error => {
      console.error('Failed to open external URL:', error);
    });
  } catch {
    // Ignore malformed URLs.
  }
}

function createWindow() {
  const isDev = !app.isPackaged;
  const rendererEntryPath = getRendererEntryPath();
  let savedZoomLevel = readZoomLevel(app.getPath('userData'));

  mainWindow = new BrowserWindow({
    width: 1000,
    height: 700,
    minWidth: 600,
    minHeight: 500,
    title: 'Chatter',
    icon: getAppIconPath(),
    titleBarStyle: 'hidden',
    ...(process.platform !== 'darwin' ? {
      titleBarOverlay: {
        // Renderer synchronizes these system colors with global.scss after loading.
        height: 40,
      },
    } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Chatter must keep receiving agent events while minimized or hidden in the tray.
      ...(localAvailable && { additionalArguments: ['--chatter-local-available'] }),
      backgroundThrottling: false,
      ...(savedZoomLevel !== null ? { zoomFactor: Math.pow(1.2, savedZoomLevel) } : {}),
    },
  });

  chatterBrowser = new BrowserTabs(mainWindow, {
    onFocus: owner => themeToolHosts.browserFocused(owner),
    onStateChange: state => {
      scheduleChatterBrowserRegistrySync();
      themeToolHosts.broadcast('browser:state', state);
    },
  });
  youtubeMusicBrowser = new ChatterBrowser(mainWindow, {
    homeUrl: 'https://music.youtube.com/',
    backgroundSize: { width: 1280, height: 900 },
    stateChannel: 'youtube-music:state',
    onFocus: owner => themeToolHosts.browserFocused(owner),
    onStateChange: state => themeToolHosts.broadcast('youtube-music:state', state),
  });

  const widgetWindow = mainWindow;
  const widgetContents = widgetWindow.webContents;
  const paneHost = configureChatWindows(mainWindow, openExternalHttpUrl, getAppIconPath(),
    host => chatterBrowser?.releaseHost(host), frame => interactivePreviews.widgetSlot(widgetContents, frame),
    frame => effectDesktop.portal(frame));
  effectDesktop.bind(mainWindow);

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isTrustedRendererUrl(url)) return;
    event.preventDefault();
    openExternalHttpUrl(url);
  });

  const zoomContents = mainWindow.webContents;
  zoomContents.on('did-finish-load', () => {
    // Read again so a reload never restores a stale value from window creation.
    savedZoomLevel = readZoomLevel(app.getPath('userData'));
    if (savedZoomLevel !== null) {
      zoomContents.setZoomLevel(savedZoomLevel);
    } else {
      // Preserve Chromium's existing preference on the first upgraded launch.
      const currentLevel = zoomContents.getZoomLevel();
      if (isValidZoomLevel(currentLevel)) {
        try { saveZoomLevel(app.getPath('userData'), currentLevel); }
        catch (error) { console.error('[zoom] failed to save settings:', error); }
      }
    }
  });

  const syncWidgetVisibility = () => {
    if (widgetWindow.isDestroyed() || widgetContents.isDestroyed()) return;
    const visible = widgetWindow.isVisible() && !widgetWindow.isMinimized();
    embeddedWidgets.setVisibility(widgetContents, visible);
    // backgroundThrottling is disabled for agent events, so the page can remain "visible" in the tray.
    widgetContents.send('window:visibility', visible);
  };
  widgetContents.on('did-finish-load', syncWidgetVisibility);
  if (process.platform === 'win32') {
    // After a tray restore + reload, Chromium can leave new effect frames
    // throttled while the host is already drawing. Reapply the window policy
    // once the group has loaded. Setting false alone only wakes the host.
    let loadedEffects = false;
    widgetContents.on('did-frame-navigate', (_event, url) => {
      if (url.startsWith(EFFECT_SCHEME + ':')) loadedEffects = true;
    });
    widgetContents.on('did-stop-loading', () => {
      if (!loadedEffects) return;
      loadedEffects = false;
      widgetContents.setBackgroundThrottling(true);
      widgetContents.setBackgroundThrottling(false);
    });
  }
  widgetWindow.on('show', syncWidgetVisibility).on('hide', syncWidgetVisibility).on('minimize', syncWidgetVisibility).on('restore', syncWidgetVisibility);
  syncWidgetVisibility();
  widgetWindow.once('closed', () => {
    widgetWindow.removeListener('show', syncWidgetVisibility).removeListener('hide', syncWidgetVisibility).removeListener('minimize', syncWidgetVisibility).removeListener('restore', syncWidgetVisibility);
    embeddedWidgets.releaseOwner(widgetContents);
    releaseEffectTools();
  });
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(rendererEntryPath);
  }

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow?.hide();
  });

  mainWindow.on('session-end', () => {
    isQuitting = true;
  });

  const clearVoiceTray = () => { if (voiceTray) { voiceTray = undefined; rebuildTrayMenu(); } };
  const releaseWorkspace = () => {
    for (const key of watchedViews) embeddedWidgets.syncViews(key);
    watchedViews.clear();
    effectDesktop.stop();
    releaseEffectTools();
    terminals.dispose();
    chatterBrowser?.resetWorkspace();
  };
  mainWindow.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
    if (isMainFrame && !inPlace) { clearVoiceTray(); releaseWorkspace(); }
  });
  mainWindow.webContents.on('render-process-gone', clearVoiceTray);
  mainWindow.webContents.on('render-process-gone', releaseWorkspace);
  mainWindow.webContents.once('destroyed', () => terminals.dispose());
  mainWindow.once('closed', clearVoiceTray);
  mainWindow.on('focus', closeConfirmationNotificationWindows);

  mainWindow.on('closed', () => {
    if (searchChallengeWindow && !searchChallengeWindow.isDestroyed()) searchChallengeWindow.close();
    searchChallengeWindow = null;
    activeChallengeBrowser = null;
    for (const window of detachedToolWindows.values()) {
      if (!window.isDestroyed()) window.close();
    }
    detachedToolWindows.clear();
    chatterBrowser?.destroy();
    chatterBrowser = null;
    if (chatterBrowserRegistryTimer) clearTimeout(chatterBrowserRegistryTimer);
    chatterBrowserRegistryTimer = null;
    chatterBrowserRegistryRun += 1;
    youtubeMusicBrowser?.destroy();
    youtubeMusicBrowser = null;
    for (const session of [...searchSessions.values()]) {
      closeBrowserSession(searchSessions, 'web_search', session, 'shutdown');
    }
    for (const session of [...googleAiSessions.values()]) {
      closeBrowserSession(googleAiSessions, 'google_ai', session, 'shutdown');
    }
    for (const session of [...webReaderSessions.values()]) {
      closeBrowserSession(webReaderSessions, 'web_reader', session, 'shutdown');
    }
    backgroundActivityRegistry.clear();
    mainWindow = null;
  });

  // ── Embedded browser ────────────────────────────────────────────────────
  ipcMain.handle('browser:get-state', (event) => {
    assertTrustedIpcSender(event);
    if (!chatterBrowser) throw new Error('browser_unavailable');
    return chatterBrowser.getState();
  });

  ipcMain.handle('browser:release-agent', (event, key?: string) => {
    assertTrustedIpcSender(event);
    if (event.sender === mainWindow?.webContents) chatterBrowser?.release(key);
  });
  ipcMain.handle('browser:set-visible', (event, payload: {
    tabId?: number; release?: boolean; pane?: string;
    visible?: boolean;
    ownerId?: string;
    bounds?: Electron.Rectangle;
  }) => {
    assertTrustedIpcSender(event);
    if (!chatterBrowser) throw new Error('browser_unavailable');
    if (payload?.tabId !== undefined) {
      if (event.sender !== mainWindow?.webContents || !payload.ownerId) throw Error('untrusted_tab_host');
      const host = payload.pane ? paneHost(payload.pane, payload.tabId, payload.ownerId) : undefined;
      if (payload.visible && payload.pane && !host) return;
      return chatterBrowser.present(payload.tabId, payload.ownerId, !!payload.visible, payload.bounds, payload.release, host);
    }
    const embedded = themeToolHosts.placeBrowser(event.sender, payload);
    if (embedded) return embedded;
    const host = BrowserWindow.fromWebContents(event.sender) || undefined;
    return chatterBrowser.active.setVisible(payload?.visible === true, payload?.bounds, payload?.ownerId, host);
  });

  ipcMain.handle('browser:set-bounds', (event, bounds: Electron.Rectangle) => {
    assertTrustedIpcSender(event);
    if (!chatterBrowser) throw new Error('browser_unavailable');
    chatterBrowser.active.setBounds(bounds);
    return chatterBrowser.getState();
  });

  const inputProgress = (event: Electron.IpcMainInvokeEvent, requestId?: string) => {
    let sequence = 0;
    let lastSent = 0;
    return () => {
      sequence++;
      if (!requestId || event.sender.isDestroyed() || Date.now() - lastSent < 1000) return;
      lastSent = Date.now();
      event.sender.send('browser:input-progress', { request_id: requestId, sequence });
    };
  };

  ipcMain.handle('browser:control', async (event, payload: BrowserControlPayload) => {
    assertTrustedIpcSender(event);
    if (!chatterBrowser) throw new Error('browser_unavailable');
    if (payload?.action === 'youtube_music') {
      if (!youtubeMusicBrowser) throw new Error('youtube_music_unavailable');
      return youtubeMusicBrowser.control(payload);
    }
    if (payload.agent && event.sender !== mainWindow?.webContents) throw Error('untrusted_tab_owner');
    return chatterBrowser.control(payload, inputProgress(event, payload.request_id));
  });

  ipcMain.handle('browser:cancel-control', (event, requestId: unknown) => {
    assertTrustedIpcSender(event);
    if (typeof requestId !== 'string') throw new Error('invalid_request_id');
    return chatterBrowser?.cancelBrowserControl(requestId) || { cancelled: false };
  });

  ipcMain.handle('browser-runtime:get-settings', (event) => {
    assertTrustedIpcSender(event);
    return browserRuntimeSettings;
  });

  ipcMain.handle('browser-runtime:set-settings', (event, value: unknown) => {
    assertTrustedIpcSender(event);
    browserRuntimeSettings = normalizeBrowserRuntimeSettings(value);
    saveBrowserRuntimeSettings();
    drainBrowserJobQueue();
    return browserRuntimeSettings;
  });

  ipcMain.handle('search-browser:search', async (event, payload: BrowserSearchPayload) => {
    assertTrustedIpcSender(event);
    if (!browserRuntimeSettings.searchEnabled) throw new Error('desktop_web_search_disabled');
    const chatId = Number.isInteger(payload?.chat_id) && Number(payload.chat_id) > 0 ? Number(payload.chat_id) : null;
    const session = await acquirePooledBrowserSession(searchSessions, 'web_search', chatId, createSearchBrowser);
    const { browser, preview } = session;
    const previewRun = preview.start(browser, { chatId });
    let heldForChallenge = false;
    try {
      const result = await browser.search(payload) as { challenge?: string };
      preview.stop(browser, previewRun);
      if (result?.challenge === 'captcha') {
        heldForChallenge = true;
        backgroundActivityRegistry.setStatus(browserSessionActivityId('web_search', chatId), 'challenge');
        showSearchChallengeWindow(browser, trayLabels.searchVerification, () => {
          backgroundActivityRegistry.setStatus(browserSessionActivityId('web_search', session.chatId), 'idle');
          releasePooledBrowserSession(searchSessions, 'web_search', session, SEARCH_IDLE_TIMEOUT_MS);
        });
      }
      return result;
    } finally {
      preview.stop(browser, previewRun);
      if (!heldForChallenge) releasePooledBrowserSession(searchSessions, 'web_search', session, SEARCH_IDLE_TIMEOUT_MS);
    }
  });

  ipcMain.handle('web-reader:read', async (event, payload: { url?: string; chat_id?: number }) => {
    assertTrustedIpcSender(event);
    if (!browserRuntimeSettings.readerEnabled) throw new Error('desktop_web_reader_disabled');
    const chatId = Number.isInteger(payload?.chat_id) && Number(payload.chat_id) > 0 ? Number(payload.chat_id) : null;
    const session = await acquirePooledBrowserSession(webReaderSessions, 'web_reader', chatId, createWebReaderBrowser);
    const { browser, preview } = session;
    const previewRun = preview.start(browser, { chatId });
    let challengeShown = false;
    try {
      const result = await browser.readWebPage(`${payload?.url || ''}`, {
        onChallenge: () => {
          challengeShown = true;
          backgroundActivityRegistry.setStatus(browserSessionActivityId('web_reader', chatId), 'challenge');
          showSearchChallengeWindow(browser, trayLabels.searchVerification, () => browser.requestWebPageReadAbort());
        },
      });
      if (challengeShown) dismissChallengeForBrowser(browser);
      return result;
    } finally {
      preview.stop(browser, previewRun);
      releasePooledBrowserSession(webReaderSessions, 'web_reader', session, WEB_READER_IDLE_TIMEOUT_MS);
    }
  });
  ipcMain.handle('web-reader:cancel', (event) => {
    assertTrustedIpcSender(event);
    let cancelled = false;
    for (const session of webReaderSessions.values()) {
      if (!session.busy) continue;
      session.browser.requestWebPageReadAbort();
      cancelled = true;
    }
    return { cancelled };
  });

  ipcMain.handle('google-ai:control', async (event, payload: GoogleAiPayload) => {
    assertTrustedIpcSender(event);
    const chatId = Number.isInteger(payload?.chat_id) && Number(payload.chat_id) > 0 ? Number(payload.chat_id) : null;
    if (payload?.action === 'close_session') {
      const session = googleAiSessions.get(browserSessionKey(chatId));
      return { status: 'session_closed', closed: session ? closeBrowserSession(googleAiSessions, 'google_ai', session, 'explicit') : false };
    }
    const session = getBrowserSession(googleAiSessions, 'google_ai', chatId, createGoogleAiBrowser);
    clearBrowserIdleTimer(session);
    const { browser, preview } = session;
    dismissChallengeForBrowser(browser);
    const previewRun = preview.start(browser, { chatId });
    try {
      const result = await browser.googleAi(payload, inputProgress(event, payload.request_id)) as { challenge?: string };
      preview.stop(browser, previewRun);
      if (result?.challenge === 'captcha') {
        backgroundActivityRegistry.setStatus(browserSessionActivityId('google_ai', chatId), 'challenge');
        showSearchChallengeWindow(browser);
      }
      return result;
    } finally {
      preview.stop(browser, previewRun);
      if (googleAiSessions.get(browserSessionKey(chatId)) === session) {
        scheduleBrowserIdleClose(googleAiSessions, 'google_ai', session, GOOGLE_AI_IDLE_TIMEOUT_MS);
      }
    }
  });

  ipcMain.handle('google-ai:cancel', (event, payload?: { chat_id?: number }) => {
    assertTrustedIpcSender(event);
    const chatId = Number.isInteger(payload?.chat_id) && Number(payload?.chat_id) > 0 ? Number(payload?.chat_id) : null;
    return googleAiSessions.get(browserSessionKey(chatId))?.browser.cancelGoogleAi() || { cancelled: false };
  });

  ipcMain.handle('background-activities:set-active-chat', (event, payload: { chatId?: number | null }) => {
    assertTrustedIpcSender(event);
    return backgroundActivityRegistry.setActiveChatId(payload?.chatId);
  });

  // Reading another pane's preview must not switch the avatar's active chat.
  ipcMain.handle('background-activities:preview', (event, chatId: number, source: BrowserPreviewSource | 'browser') => {
    assertTrustedIpcSender(event);
    if (!Number.isSafeInteger(chatId) || chatId <= 0) return null;
    if (source === 'browser') return backgroundActivityRegistry.get(appToolActivityId('browser')) ?? null;
    if (!['google_ai', 'web_search', 'web_reader'].includes(source)) return null;
    const item = backgroundActivityRegistry.get(browserSessionActivityId(source, chatId));
    return item?.chatId === chatId ? item : null;
  });

  ipcMain.handle('background-activities:upsert', (event, payload: any) => {
    assertTrustedIpcSender(event);
    const id = `${payload?.id || ''}`.trim().slice(0, 160);
    const title = `${payload?.title || ''}`.trim().slice(0, 160);
    const status = payload?.status;
    const target = payload?.openTarget;
    if (!id || !title || isSpeechProcessActivityId(id)) throw new Error('invalid_background_activity');
    if (status !== 'working' && status !== 'idle' && status !== 'challenge') {
      throw new Error('invalid_background_activity_status');
    }
    const openTarget = target?.type === 'app_tool'
      ? {
          type: 'app_tool' as const,
          toolId: `${target.toolId || ''}`.trim().slice(0, 120),
          ...(`${target.title || ''}`.trim() ? { title: `${target.title}`.trim().slice(0, 160) } : {}),
        }
      : target?.type === 'browser_session'
        ? { type: 'browser_session' as const, sessionId: `${target.sessionId || ''}`.trim().slice(0, 200) }
        : null;
    if (!openTarget || ('toolId' in openTarget ? !openTarget.toolId : !openTarget.sessionId)) {
      throw new Error('invalid_background_activity_target');
    }
    const image = typeof payload?.image === 'string' && payload.image.length <= 2_000_000
      ? payload.image
      : undefined;
    return backgroundActivityRegistry.upsert({
      id,
      chatId: payload?.chatId,
      title,
      status,
      openTarget,
      ...(image ? { image } : {}),
    });
  });

  ipcMain.handle('background-activities:remove', (event, payload: { id?: string }) => {
    assertTrustedIpcSender(event);
    const id = `${payload?.id || ''}`.trim().slice(0, 160);
    if (!id || isSpeechProcessActivityId(id)) throw new Error('invalid_background_activity');
    return backgroundActivityRegistry.remove(id);
  });

  ipcMain.handle('background-activities:speech-memory', event => {
    assertTrustedIpcSender(event);
    return speechProcessMemory(backgroundActivityRegistry.speechProcessIds());
  });

  ipcMain.handle('background-activities:stop-speech', (event, payload: { engine: string; pid: number }) => {
    assertTrustedIpcSender(event);
    return backgroundActivityRegistry.stopSpeechProcess(payload?.engine, payload?.pid);
  });

  ipcMain.handle('browser-sessions:open', (event, payload: { id?: string }) => {
    assertTrustedIpcSender(event);
    const id = `${payload?.id || ''}`;
    const source: BrowserPreviewSource | null = id.startsWith('browser-session:web_search:')
      ? 'web_search'
      : id.startsWith('browser-session:google_ai:')
        ? 'google_ai'
        : id.startsWith('browser-session:web_reader:') ? 'web_reader' : null;
    if (!source) return { opened: false };
    const sessions = source === 'web_search' ? searchSessions : source === 'web_reader' ? webReaderSessions : googleAiSessions;
    const session = [...sessions.values()].find((candidate) => (
      browserSessionActivityId(source, candidate.chatId) === id
    ));
    if (!session) return { opened: false };
    const existing = browserSessionWindows.get(id);
    if (existing && !existing.isDestroyed()) {
      existing.show();
      existing.focus();
      return { opened: true };
    }
    const viewer = new BrowserWindow({
      width: 1100,
      height: 760,
      minWidth: 640,
      minHeight: 480,
      show: false,
      title: source === 'google_ai' ? 'Chatter — Google AI' : source === 'web_reader' ? 'Chatter — Web page' : 'Chatter — Web search',
      autoHideMenuBar: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    browserSessionWindows.set(id, viewer);
    clearBrowserIdleTimer(session);
    const syncBounds = () => {
      if (viewer.isDestroyed()) return;
      session.preview.showInHost(session.browser, viewer);
    };
    viewer.on('resize', syncBounds);
    viewer.on('closed', () => {
      browserSessionWindows.delete(id);
      if (sessions.get(session.key) === session) {
        session.preview.releaseHost(session.browser, viewer);
        scheduleBrowserIdleClose(
          sessions,
          source,
          session,
          source === 'web_search' ? SEARCH_IDLE_TIMEOUT_MS : source === 'web_reader' ? WEB_READER_IDLE_TIMEOUT_MS : GOOGLE_AI_IDLE_TIMEOUT_MS,
        );
      }
    });
    syncBounds();
    viewer.show();
    viewer.focus();
    return { opened: true };
  });

  ipcMain.handle('browser-sessions:stop', (event, payload: { id?: string; tabId?: number }) => {
    assertTrustedIpcSender(event);
    const id = `${payload?.id || ''}`;
    if (payload?.tabId !== undefined) {
      if (event.sender !== mainWindow?.webContents) throw Error('untrusted_tab_owner');
      // The active browser row can already point at a different tab by the time the click arrives.
      const target = backgroundActivityRegistry.get(id)?.openTarget;
      const matches = target?.type === 'app_tool' && target.toolId === 'browser' && target.tabId === payload.tabId;
      return { stopped: matches && !!chatterBrowser?.stopTab(payload.tabId) };
    }
    const source: BrowserPreviewSource | null = id.startsWith('browser-session:web_search:')
      ? 'web_search'
      : id.startsWith('browser-session:google_ai:')
        ? 'google_ai'
        : id.startsWith('browser-session:web_reader:') ? 'web_reader' : null;
    if (!source) return { stopped: false };
    const sessions = source === 'web_search' ? searchSessions : source === 'web_reader' ? webReaderSessions : googleAiSessions;
    const session = [...sessions.values()].find((candidate) => (
      browserSessionActivityId(source, candidate.chatId) === id
    ));
    if (!session) return { stopped: false };
    // Let an in-flight web page read unwind before the session is torn down.
    if (source === 'web_reader') session.browser.requestWebPageReadAbort();
    return { stopped: closeBrowserSession(sessions, source, session, 'explicit') };
  });

  ipcMain.handle('youtube-music:get-state', (event) => {
    assertTrustedIpcSender(event);
    if (!youtubeMusicBrowser) throw new Error('youtube_music_unavailable');
    return youtubeMusicBrowser.getState();
  });

  ipcMain.handle('youtube-music:set-visible', (event, payload: {
    visible?: boolean;
    ownerId?: string;
    bounds?: Electron.Rectangle;
  }) => {
    assertTrustedIpcSender(event);
    if (!youtubeMusicBrowser) throw new Error('youtube_music_unavailable');
    const embedded = themeToolHosts.placeBrowser(event.sender, payload, 'youtube-music');
    if (embedded) return embedded;
    const host = BrowserWindow.fromWebContents(event.sender) || undefined;
    return youtubeMusicBrowser.setVisible(payload?.visible === true, payload?.bounds, payload?.ownerId, host);
  });

  ipcMain.handle('youtube-music:set-bounds', (event, bounds: Electron.Rectangle) => {
    assertTrustedIpcSender(event);
    if (!youtubeMusicBrowser) throw new Error('youtube_music_unavailable');
    youtubeMusicBrowser.setBounds(bounds);
    return youtubeMusicBrowser.getState();
  });

  ipcMain.handle('youtube-music:control', async (event, payload: BrowserControlPayload) => {
    assertTrustedIpcSender(event);
    if (!youtubeMusicBrowser) throw new Error('youtube_music_unavailable');
    return youtubeMusicBrowser.control(payload);
  });

  // ── Detached tool windows ────────────────────────────────────────────────
  const detachableToolIds=new Set<string>(TOOL_CATALOG.map(tool=>tool.id));

  ipcMain.handle('tool-window:open', async (event, payload: {
    toolId?: string;
    title?: string;
    activeChatId?: number | null;
    maximize?: boolean;
    point?: Electron.Point;
  }) => {
    assertTrustedIpcSender(event);
    const toolId = `${payload?.toolId || ''}`.trim();
    if (!detachableToolIds.has(toolId)) throw new Error('unknown_tool');

    const existing = detachedToolWindows.get(toolId);
    if (existing && !existing.isDestroyed()) {
      if (payload.maximize === true) existing.maximize();
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return { opened: true };
    }

    const title = `${payload?.title || 'Chatter'}`.trim().slice(0, 120) || 'Chatter';
    const activeChatId = Number.isInteger(payload?.activeChatId) && Number(payload.activeChatId) > 0
      ? Number(payload.activeChatId)
      : undefined;
    const width = toolId === 'browser' || toolId === 'youtube-music' ? 920 : 720;
    const toolWindow = new BrowserWindow({
      ...detachedBounds(width, payload.point),
      minWidth: 380,
      minHeight: 420,
      title,
      icon: getAppIconPath(),
      show: false,
      backgroundColor: '#dfe6ef',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    detachedToolWindows.set(toolId, toolWindow);

    toolWindow.webContents.setWindowOpenHandler(({ url }) => {
      openExternalHttpUrl(url);
      return { action: 'deny' };
    });
    toolWindow.webContents.on('will-navigate', (navigationEvent, url) => {
      if (isTrustedRendererUrl(url)) return;
      navigationEvent.preventDefault();
      openExternalHttpUrl(url);
    });
    toolWindow.once('ready-to-show', () => { if (payload.maximize === true) toolWindow.maximize(); toolWindow.show(); });
    toolWindow.on('close', () => {
      if (toolId === 'browser' && mainWindow && !mainWindow.isDestroyed()) {
        chatterBrowser?.active.moveToHost(mainWindow);
      }
      if (toolId === 'youtube-music' && mainWindow && !mainWindow.isDestroyed()) {
        youtubeMusicBrowser?.moveToHost(mainWindow);
      }
    });
    toolWindow.on('closed', () => {
      detachedToolWindows.delete(toolId);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('tool-window:closed', { toolId });
      }
    });

    const query: Record<string, string> = { toolWindow: toolId, title };
    if (activeChatId) query.activeChatId = String(activeChatId);
    if (isDev) {
      const search = new URLSearchParams(query).toString();
      await toolWindow.loadURL(`http://localhost:5173/?${search}`);
    } else {
      await toolWindow.loadFile(rendererEntryPath, { query });
    }
    return { opened: true };
  });

  ipcMain.handle('tool-window:dock', async (event, payload: { toolId?: string }) => {
    assertTrustedIpcSender(event);
    const toolId = `${payload?.toolId || ''}`.trim();
    const toolWindow = detachedToolWindows.get(toolId);
    if (toolWindow && !toolWindow.isDestroyed()) await new Promise<void>(resolve => { toolWindow.once('closed', () => resolve()); toolWindow.close(); });
    return { docked: true };
  });

  ipcMain.handle('tool-window:update-context', (event, payload: {
    toolId?: string;
    activeChatId?: number | null;
  }) => {
    assertTrustedIpcSender(event);
    const toolId = `${payload?.toolId || ''}`.trim();
    const toolWindow = detachedToolWindows.get(toolId);
    if (!toolWindow || toolWindow.isDestroyed()) return { updated: false };
    const activeChatId = Number.isInteger(payload?.activeChatId) && Number(payload.activeChatId) > 0
      ? Number(payload.activeChatId)
      : null;
    toolWindow.webContents.send('tool-window:context', { activeChatId });
    return { updated: true };
  });

  ipcMain.handle('show-message-file', async (event, url: unknown) => {
    assertTrustedIpcSender(event);
    const filePath = await getMessageFilePath(url);
    if (!filePath) return false;
    shell.showItemInFolder(filePath);
    return true;
  });

  // Stream server attachments to disk without copying them through renderer IPC.
  ipcMain.handle('save-remote-file', async (event, fileName: string, source: string, archive?: { access: string; key: string }) => {
    assertTrustedIpcSender(event);
    if (!mainWindow) return { canceled: true };
    if (typeof source !== 'string' || source.length > 16384 || typeof fileName !== 'string' || fileName.length > 255) throw new Error('invalid_download');
    const url = new URL(source);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || url.origin !== (trustedServerOrigin || 'http://127.0.0.1:3050')) throw new Error('untrusted_download');
    if (archive) {
      if (event.senderFrame !== mainWindow.webContents.mainFrame || url.origin !== trustedServerOrigin ||
          !url.pathname.endsWith('/api/v1/data/chatter/export') || url.search || url.hash ||
          typeof archive.access !== 'string' || typeof archive.key !== 'string') throw Error('untrusted_download');
    } else if (!/^\/(?:.*\/)?api\/v1\/attachments\/[^/]+$/.test(url.pathname)) throw Error('untrusted_download');
    const chosen = await dialog.showSaveDialog(mainWindow, { defaultPath: path.basename(fileName), filters: [{ name: 'All files', extensions: ['*'] }] });
    if (chosen.canceled || !chosen.filePath) return { canceled: true };
    const temporary = chosen.filePath + '.chatter-' + randomUUID() + '.part';
    try {
      const response = await fetch(url, {
        redirect: 'error', signal: AbortSignal.timeout(30 * 60 * 1000),
        headers: archive ? { Authorization: 'Bearer ' + archive.access, 'X-Chatter-Server-Key': archive.key } : undefined,
      });
      if (archive && response.ok && !/^application\/(?:zip|x-zip-compressed|octet-stream)\b/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel();
        return { canceled: false, error: 'transfer_failed' };
      }
      if (archive && !response.ok) {
        const failure = await response.json().catch(() => null) as { error?: string } | null;
        return { canceled: false, error: failure?.error || 'transfer_failed' };
      }
      if (!response.ok || !response.body) throw new Error('download_failed_' + response.status);
      await pipeline(Readable.fromWeb(response.body as any), fs.createWriteStream(temporary, { flags: 'wx' }));
      await fs.promises.rename(temporary, chosen.filePath);
      return { canceled: false, filePath: chosen.filePath };
    } catch (error) {
      await fs.promises.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  });

  // ── IPC: save-file (shows save dialog, writes blob to disk) ─────────────
  ipcMain.handle('save-file', async (event, fileName: string, data: ArrayBuffer) => {
    assertTrustedIpcSender(event);
    if (!mainWindow) return { canceled: true };
    const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
    const imageExts = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'];
    const docExts = ['docx', 'pdf', 'txt', 'md', 'json', 'csv', 'xml', 'yaml', 'ini', 'toml', 'srt', 'vtt'];
    const filters: Electron.FileFilter[] = [];
    if (imageExts.includes(ext)) {
      filters.push({ name: 'Images', extensions: [ext] });
    } else if (ext === 'zip') {
      filters.push({ name: 'ZIP', extensions: ['zip'] });
    } else if (docExts.includes(ext)) {
      filters.push({ name: 'Documents', extensions: [ext] });
    } else {
      filters.push({ name: 'Documents', extensions: ['docx'] });
    }
    filters.push({ name: 'All files', extensions: ['*'] });
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: fileName,
      filters,
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.writeFileSync(result.filePath, Buffer.from(data));
    return { canceled: false, filePath: result.filePath };
  });

  // ── IPC: zoom ──────────────────────────────────────────────────────────
  ipcMain.handle('set-zoom-level', (event, level: number) => {
    assertTrustedIpcSender(event);
    if (!mainWindow) return;
    if (!isValidZoomLevel(level)) throw new Error('invalid_zoom_level');
    saveZoomLevel(app.getPath('userData'), level);
    mainWindow.webContents.setZoomLevel(level);
    nativeWidgets.publish('widgets:native-state-changed', undefined);
    effectDesktop.change();
  });

  ipcMain.handle('get-zoom-level', (event) => {
    assertTrustedIpcSender(event);
    if (!mainWindow) return 0;
    return mainWindow.webContents.getZoomLevel();
  });

  // ── IPC: transcribe-audio (voice → wav → whisper.exe → text) ──────────
  ipcMain.handle('prepare-audio-wav', async (event, arrayBuffer: ArrayBuffer) => {
    assertTrustedIpcSender(event);
    const tempDir = os.tmpdir();
    const nonce = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const inputPath = path.join(tempDir, `voice_cloud_input_${nonce}.webm`);
    const outputPath = path.join(tempDir, `voice_cloud_output_${nonce}.wav`);
    try {
      fs.writeFileSync(inputPath, Buffer.from(arrayBuffer));
      await new Promise<void>((resolve, reject) => {
        ffmpeg(inputPath)
          .outputOptions(['-ar 16000', '-ac 1', '-c:a pcm_s16le'])
          .save(outputPath)
          .on('end', resolve)
          .on('error', reject);
      });
      const wav = fs.readFileSync(outputPath);
      return wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
    } finally {
      try { fs.unlinkSync(inputPath); } catch { /* ignore */ }
      try { fs.unlinkSync(outputPath); } catch { /* ignore */ }
    }
  });

  let localWhisper: LocalWhisper | undefined;
  const speechModels = new SpeechModels(path.join(app.getPath('userData'), 'speech-models'), bundledModelsPath(), fetchModel);
  const giga = new GigaDictationPool(speechModels.directory('gigaam'));
  const multilingual = new GigaDictationPool(speechModels.directory('gigaam-multi'), true);
  const whisperModelPath = path.join(speechModels.directory('local'), 'ggml-small.bin');
  app.once('before-quit', () => { speechModels.close(); giga.close(); multilingual.close(); });
  const whisperRuntimeAvailable = () => process.platform === 'win32' && fs.existsSync(path.join(bundledModelsPath(), 'whisper-server.exe'));
  ipcMain.handle('speech-models:status', event => {
    assertTrustedIpcSender(event);
    const status = speechModels.status();
    status.local.runtimeAvailable = whisperRuntimeAvailable();
    return status;
  });
  ipcMain.handle('speech-models:change', (event, id: OptionalSpeechModel, action: SpeechModelAction) => {
    assertTrustedIpcSender(event);
    if (id !== 'local' && id !== 'gigaam-multi') throw new Error('invalid_speech_model');
    if (id === 'local' && action === 'install' && !whisperRuntimeAvailable()) throw new Error('speech_runtime_unavailable');
    return speechModels.change(id, action, () => {
      if (id === 'local') { localWhisper?.close(); localWhisper = undefined; }
      else multilingual.close();
    });
  });
  const getLocalWhisper = () => {
    if (localWhisper) return localWhisper;
    const executable = path.join(bundledModelsPath(), 'whisper-server.exe');
    if (fs.existsSync(executable)) localWhisper = new LocalWhisper(executable, whisperModelPath);
    return localWhisper;
  };
  app.once('before-quit', () => localWhisper?.close());
  const dictationWarmup = new DictationWarmup({
    gigaam: {
      prepare: async persistent => { if (speechModels.available('gigaam')) await giga.warm(persistent); },
      release: () => giga.releaseWarm(),
    },
    'gigaam-multi': {
      prepare: async persistent => { if (speechModels.available('gigaam-multi')) await multilingual.warm(persistent); },
      release: () => multilingual.releaseWarm(),
    },
    local: {
      prepare: async persistent => {
        if (whisperRuntimeAvailable() && speechModels.available('local')) await getLocalWhisper()?.warm(persistent);
      },
      release: () => localWhisper?.releaseWarm(),
    },
  });
  mainWindow.once('closed', () => dictationWarmup.reset());
  ipcMain.handle('asr:configure-warmup', (event, settings: DictationWarmupSettings) => {
    assertTrustedIpcSender(event);
    if (event.sender !== mainWindow?.webContents) throw Error('untrusted_ipc_sender');
    return dictationWarmup.configure(settings);
  });
  ipcMain.handle('asr:prewarm', (event, engine: unknown) => {
    assertTrustedIpcSender(event);
    return dictationWarmup.enter(engine);
  });

  const recordingOwners = new Map<Electron.WebContents, () => void>();
  const dictations = new Map<number, { id: string; session: Pick<StreamingDictation, 'write' | 'finish' | 'cancel'>; close: () => void }>();
  let foregroundRecognition = 0;
  speechBusy = () => recordingOwners.size > 0 || dictations.size > 0 || foregroundRecognition > 0 || !!conversationAudio;
  const incomingVoice = new IncomingVoice({
    busy: () => recordingOwners.size > 0 || dictations.size > 0 || foregroundRecognition > 0,
    available: model => speechModels.available(model) && (model !== 'local' || whisperRuntimeAvailable()),
    async transcribe(audio, { engine, language }, signal) {
      const release = speechModels.retain(engine);
      try {
        const ffmpegPath = getFfmpegPath();
        if (engine === 'local') {
          const wav = await decodeIncomingVoiceWav(ffmpegPath, audio, signal);
          signal.throwIfAborted();
          const whisper = getLocalWhisper();
          if (!whisper) throw Error('voice_desktop_unavailable');
          // Aborting HTTP alone does not interrupt native Whisper inference. Retire this
          // worker before foreground recording starts, so it never waits on the old job.
          const cancel = () => {
            if (localWhisper !== whisper) return;
            localWhisper = undefined;
            whisper.close();
          };
          signal.addEventListener('abort', cancel, { once: true });
          try { return await whisper.transcribe(wav, normalizeWhisperLanguage(language), signal); }
          finally { signal.removeEventListener('abort', cancel); }
        }
        const pool = engine === 'gigaam' ? giga : multilingual;
        const recognition = pool.start(ffmpegPath, language, MAX_INCOMING_VOICE_PCM);
        const cancel = () => recognition.cancel();
        signal.addEventListener('abort', cancel, { once: true });
        try {
          await recognition.write(audio);
          return await recognition.finish();
        } finally {
          signal.removeEventListener('abort', cancel);
          cancel();
        }
      } finally { release(); }
    },
  });
  app.once('before-quit', () => incomingVoice.cancel());
  ipcMain.handle('voice:transcribe-incoming', async (event, id: unknown, audio: unknown, preferences: unknown) => {
    assertTrustedIpcSender(event);
    if (event.sender !== mainWindow?.webContents) throw Error('voice_desktop_unavailable');
    const owner = event.sender;
    if (typeof id !== 'string') throw Error('voice_desktop_invalid_request');
    const cancel = () => incomingVoice.cancel(owner.id, id);
    const navigate = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) cancel(); };
    owner.once('destroyed', cancel);
    owner.on('did-start-navigation', navigate);
    try { return await incomingVoice.run(owner.id, id, audio, preferences); }
    finally {
      owner.removeListener('destroyed', cancel);
      owner.removeListener('did-start-navigation', navigate);
    }
  });
  ipcMain.handle('voice:cancel-incoming', (event, id: unknown) => {
    assertTrustedIpcSender(event);
    if (event.sender === mainWindow?.webContents && typeof id === 'string') incomingVoice.cancel(event.sender.id, id);
  });
  ipcMain.handle('whisper:recording', (event, active: unknown, engine: unknown = 'local') => {
    assertTrustedIpcSender(event);
    const owner = event.sender;
    if (active !== true) { recordingOwners.get(owner)?.(); return; }
    incomingVoice.cancel();
    if (recordingOwners.has(owner)) return;
    const detach = () => {
      recordingOwners.delete(owner);
      owner.removeListener('destroyed', detach);
      owner.removeListener('did-start-navigation', navigate);
      localWhisper?.setRecording(owner, false);
    };
    const navigate = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) detach(); };
    recordingOwners.set(owner, detach);
    owner.once('destroyed', detach);
    owner.on('did-start-navigation', navigate);
    if (engine === 'local' && speechModels.available('local')) getLocalWhisper()?.setRecording(owner, true);
  });

  const selectedModel = (engine: unknown): SpeechModelId => {
    if (engine === undefined || engine === 'gigaam') return 'gigaam';
    if (engine === 'local' || engine === 'gigaam-multi') return engine;
    throw new Error('invalid_speech_model');
  };
  ipcMain.handle('transcription:part', audioFileHandler(assertTrustedIpcSender, getFfmpegPath, async (pcm, settings, signal) => {
    const engine = selectedModel(settings.engine);
    const release = speechModels.retain(engine);
    try {
      if (engine !== 'local') {
        return await (engine === 'gigaam' ? giga : multilingual).transcribePcm(pcm, settings.language, signal);
      }
      const whisper = getLocalWhisper();
      if (!whisper) throw Error('voice_desktop_unavailable');
      return await whisper.transcribe(encodeDictationWav(pcm), normalizeWhisperLanguage(settings.language), signal);
    } finally { release(); }
  }, transcripts));
  const startSession = (model: SpeechModelId, language?: string) => {
    const ffmpegPath = getFfmpegPath();
    if (model === 'gigaam') return giga.start(ffmpegPath);
    if (model === 'gigaam-multi') return multilingual.start(ffmpegPath, language);
    const whisper = getLocalWhisper();
    return whisper && new StreamingDictation(ffmpegPath, whisper, normalizeWhisperLanguage(language));
  };
  app.once('before-quit', () => { for (const item of dictations.values()) item.close(); });
  ipcMain.handle('whisper:stream', async (event, id: string, op: string, language?: string, data?: ArrayBuffer, engine?: string) => {
    assertTrustedIpcSender(event);
    const owner = event.sender, key = owner.id;
    const item = dictations.get(key);
    if (typeof id !== 'string' || id.length > 64) throw new Error('invalid_dictation_id');
    if (op === 'start') {
      incomingVoice.cancel();
      item?.close();
      const model = selectedModel(engine);
      const release = speechModels.retain(model);
      let session;
      try { session = startSession(model, language); } catch (error) { release(); throw error; }
      if (!session) { release(); return null; }
      const navigate = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) close(); };
      const close = () => {
        if (dictations.get(key)?.session !== session) return;
        dictations.delete(key);
        owner.removeListener('destroyed', close);
        owner.removeListener('did-start-navigation', navigate);
        try { session.cancel(); } finally { release(); }
      };
      dictations.set(key, { id, session, close });
      owner.once('destroyed', close);
      owner.on('did-start-navigation', navigate);
      return '';
    }
    if (!item || item.id !== id) return null;
    try {
      if (op === 'chunk' && data instanceof ArrayBuffer && data.byteLength <= 4 * 1024 * 1024)
        return await item.session.write(data);
      if (op === 'finish') return await item.session.finish();
      return null;
    } catch (error) {
      if (dictations.get(key) === item) console.warn('[whisper] Streaming unavailable:', error);
      item.close();
      return null;
    } finally {
      if (op !== 'chunk') item.close();
    }
  });

  ipcMain.handle('transcribe-audio', async (event, arrayBuffer: ArrayBuffer, language: string = 'auto', engine?: string) => {
    assertTrustedIpcSender(event);
    const model = selectedModel(engine);
    incomingVoice.cancel();
    const release = speechModels.retain(model);
    foregroundRecognition++;
    try {
      if (model !== 'local') {
        const session = startSession(model, language)!;
        const cancel = () => session.cancel();
        event.sender.once('destroyed', cancel);
        try { await session.write(arrayBuffer); return await session.finish(); }
        finally { event.sender.removeListener('destroyed', cancel); cancel(); }
      }
      const tempDir = os.tmpdir();
      const requestId = randomUUID();
      const inputPath = path.join(tempDir, `voice_input_${requestId}.webm`);
      const outputPath = path.join(tempDir, `voice_output_${requestId}.wav`);

      try {
        // 1. Save raw webm from browser
        console.log('[transcribe] 1. Saving webm, size:', arrayBuffer.byteLength);
        fs.writeFileSync(inputPath, Buffer.from(arrayBuffer));

        // 2. Convert to 16kHz mono wav
        console.log('[transcribe] 2. Converting to wav...');
        await new Promise<void>((resolve, reject) => {
          ffmpeg(inputPath)
            .outputOptions([
              '-ar 16000',
              '-ac 1',
              '-c:a pcm_s16le',
            ])
            .save(outputPath)
            .on('end', resolve)
            .on('error', reject);
        });

        const whisperLanguage = normalizeWhisperLanguage(language);
        const worker = getLocalWhisper();
        if (worker) {
          try {
            return await worker.transcribe(await fs.promises.readFile(outputPath), whisperLanguage);
          } catch (error) {
            if (isQuitting) throw error;
            console.warn('[transcribe] Local worker unavailable, retrying via CLI:', error);
          }
        }
        const whisperExe = getWhisperExePath();

        console.log('[transcribe] 3. Running whisper.exe:', whisperExe, `(language: ${whisperLanguage})`);

        await execFileAsync(whisperExe, [
          '-m', whisperModelPath,
          '-f', outputPath,
          '-l', whisperLanguage,
          '-otxt',
        ], {
          cwd: path.dirname(whisperExe),
          windowsHide: true,
        });

        // whisper creates {outputPath}.txt
        const txtFilePath = `${outputPath}.txt`;
        const fullText = fs.readFileSync(txtFilePath, 'utf-8').trim();

        return fullText;
      } finally {
        try { fs.unlinkSync(inputPath); } catch { /* ignore */ }
        try { fs.unlinkSync(outputPath); } catch { /* ignore */ }
        const txtFilePath = `${outputPath}.txt`;
        try { fs.unlinkSync(txtFilePath); } catch { /* ignore */ }
      }
    } finally { foregroundRecognition--; release(); }
  });

  // ── IPC: wakeword start/stop ─────────────────────────────────────────────
  ipcMain.handle('wakeword:start', async (event, config: unknown) => {
    assertTrustedIpcSender(event);
    try {
      getWakewordService().configure(config);
      return await getWakewordService().start();
    } catch (error) {
      console.error('[wakeword] failed to start ONNX listener:', error);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('wakeword:configure', (event, config: unknown) => {
    assertTrustedIpcSender(event);
    getWakewordService().configure(config);
    return { ok: true };
  });

  ipcMain.handle('wakeword:stop', (event) => {
    assertTrustedIpcSender(event);
    return getWakewordService().stop();
  });

  ipcMain.on('wakeword-audio-chunk', (event, buffer: ArrayBuffer | Uint8Array) => {
    if (!isTrustedIpcSender(event)) {
      console.warn('[ipc] rejected untrusted sender for wakeword-audio-chunk', { url: event.senderFrame?.url || 'unknown' });
      return;
    }
    getWakewordService().processAudioChunk(buffer);
  });

  let turnModels: ConversationTurnModels | undefined;
  let conversationAudio: { id: string; generation: number; detector?: ConversationTurnDetector } | undefined;
  const owner = mainWindow.webContents;
  const disposeConversationAudio = () => {
    conversationAudio?.detector?.stop();
    conversationAudio = undefined;
  };
  owner.on('render-process-gone', disposeConversationAudio);
  owner.once('destroyed', disposeConversationAudio);

  const resetTurnDetector = async (session: NonNullable<typeof conversationAudio>, generation: number) => {
    session.detector?.stop();
    session.detector = undefined;
    session.generation = generation;
    turnModels ??= new ConversationTurnModels(getWakewordModelsDir());
    const models = turnModels;
    const vad = await models.createVad();
    if (conversationAudio !== session || session.generation !== generation) return;
    session.detector = new ConversationTurnDetector(vad, models, result => {
      if (!owner.isDestroyed()) owner.send('conversation-turn:event', { ...result, id: session.id, generation });
    });
  };
  ipcMain.handle('conversation-turn:start', async (event, id: unknown) => {
    assertTrustedIpcSender(event);
    if (event.sender !== owner || typeof id !== 'string' || id.length !== 36) throw Error('invalid_conversation_audio');
    disposeConversationAudio();
    const session = { id, generation: 0 };
    conversationAudio = session;
    await resetTurnDetector(session, 0);
  });
  ipcMain.on('conversation-turn:reset', (event, id: unknown, generation: unknown) => {
    const session = conversationAudio;
    if (!isTrustedIpcSender(event) || event.sender !== owner || !session || session.id !== id
      || typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation <= session.generation) return;
    void resetTurnDetector(session, generation).catch(error => console.warn('[conversation-turn] reset failed:', error));
  });
  ipcMain.on('conversation-turn:stop', (event, id: unknown) => {
    if (isTrustedIpcSender(event) && event.sender === owner && conversationAudio?.id === id) disposeConversationAudio();
  });
  ipcMain.on('conversation-turn:pcm', (event, id: unknown, generation: unknown, buffer: unknown) => {
    const session = conversationAudio;
    if (!isTrustedIpcSender(event) || event.sender !== owner || !session || session.id !== id
      || session.generation !== generation || !(buffer instanceof ArrayBuffer) || buffer.byteLength !== 2048) return;
    session.detector?.process(new Int16Array(buffer));
  });

  const { engines: speechEngines, processModels, lifecycle, listModels, allowParallel } = createLocalSpeechEngines(bundledModelsPath(), speechModels,
    (id, title, engine) => backgroundActivityRegistry.setSpeechProcess(id, title, engine.processId, () => engine.close()));
  const warmup = new SpeechWarmup(lifecycle);
  ipcMain.handle('tts:allow-parallel', (event, model) => {
    assertTrustedIpcSender(event);
    return allowParallel(model);
  });
  const closeSpeechEngines = () => { for (const model of lifecycle.values()) model.close(); };
  mainWindow.once('closed', closeSpeechEngines);
  app.once('before-quit', closeSpeechEngines);
  ipcMain.handle('tts:configure-warmup', (event, settings: SpeechWarmupSettings) => {
    assertTrustedIpcSender(event);
    if (event.sender !== mainWindow?.webContents) throw Error('untrusted_ipc_sender');
    if (settings?.engine === 'piper' && !speechModels.available('piper')) {
      return warmup.configure({ ...settings, warmOnStartup: false });
    }
    return warmup.configure(settings);
  });
  ipcMain.handle('tts:local-package-status', (event, id: unknown) => {
    assertTrustedIpcSender(event);
    return speechModels.packageStatus(downloadableSpeechModel(id).packageId);
  });
  ipcMain.handle('tts:local-package-change', (event, id: unknown, action: SpeechModelAction) => {
    assertTrustedIpcSender(event);
    const model = downloadableSpeechModel(id);
    return speechModels.change(model.packageId, action, () => lifecycle.get(model.id)!.close());
  });
  const localSpeech = (engine: string) => {
    const speech = speechEngines.get(engine);
    if (!speech) throw Error('unknown_speech_engine');
    return speech;
  };
  ipcMain.handle('tts:local-pull', async (event, engine, id, start) => {
    assertTrustedIpcSender(event);
    const speech = localSpeech(engine);
    const block = await speech.pull(event.sender, id, start);
    if (!block && !warmup.shouldRetain(processModels.get(engine)!)) speech.close();
    return block;
  });
  ipcMain.handle('tts:local-stop', (event, engine, id) => {
    assertTrustedIpcSender(event);
    localSpeech(engine).stop(event.sender, id, !warmup.shouldRetain(processModels.get(engine)!));
  });
  ipcMain.handle('tts:list-local-models', (event) => {
    assertTrustedIpcSender(event);
    return listModels();
  });

  // ── IPC: get sounds path ────────────────────────────────────────────────
  ipcMain.handle('get-sounds-path', (event) => {
    assertTrustedIpcSender(event);
    const soundsDir = app.isPackaged
      ? path.join(process.resourcesPath, 'sounds')
      : path.join(__dirname, '..', '..', 'sounds');
    return soundsDir;
  });

  ipcMain.handle('read-sound-file', (event, fileName: string) => {
    assertTrustedIpcSender(event);
    const safeName = path.basename(fileName);
    if (safeName !== fileName || !/\.(mp3|wav|ogg)$/i.test(safeName)) {
      console.error('[sounds] rejected unsafe file name:', fileName);
      return null;
    }

    const soundsDir = app.isPackaged
      ? path.join(process.resourcesPath, 'sounds')
      : path.join(__dirname, '..', '..', 'sounds');
    const soundPath = path.join(soundsDir, safeName);

    if (!fs.existsSync(soundPath)) {
      console.error('[sounds] file not found:', soundPath);
      return null;
    }

    return fs.readFileSync(soundPath);
  });

  // ── Macro IPC: execute commands ──

  type CommandOptions = { background?: boolean; outputId?: string; requestId?: string };
  const commandRequests = new Map<string, AbortController>();

  ipcMain.handle('cancel-commands', (event, requestId: string) => {
    assertTrustedIpcSender(event);
    commandRequests.get(event.sender.id + ':' + requestId)?.abort();
  });

  ipcMain.handle('execute-commands', async (event, commands: string[], options?: CommandOptions) => {
    assertTrustedIpcSender(event);
    const key = options?.requestId && event.sender.id + ':' + options.requestId;
    if (key && commandRequests.has(key)) throw Error('command_request_pending');
    const controller = new AbortController();
    if (key) commandRequests.set(key, controller);
    try {
      return await executeBatch(event, commands, options, controller.signal);
    } finally {
      if (key) commandRequests.delete(key);
    }
  });

  async function executeBatch(event: Electron.IpcMainInvokeEvent, commands: string[], options: CommandOptions | undefined, signal: AbortSignal) {
    const outputId = options?.outputId;
    const frame = event.senderFrame;
    const batchStartedAt = Date.now();
    const background = options?.background === true;
    console.log('[execute-commands] batch start', {
      count: Array.isArray(commands) ? commands.length : 0,
      background,
      commands,
    });

    if (!Array.isArray(commands) || commands.length === 0) {
      throw new Error('commands_required');
    }

    const results: string[] = [];
    for (const cmd of commands) {
      signal.throwIfAborted();
      if (typeof cmd !== 'string' || !cmd.trim()) {
        results.push('[skip] empty command');
        continue;
      }

      // Block dangerous commands
      const lowerCmd = cmd.toLowerCase().trim();
      const dangerousPatterns = ['rm -rf /', 'format ', 'del /f /s /q c:', 'rd /s /q c:', 'shutdown', 'rmdir /s /q'];
      if (dangerousPatterns.some(p => lowerCmd.includes(p))) {
        results.push(`[blocked] potentially dangerous command: ${cmd}`);
        continue;
      }

      try {
        const env = await commandEnvironment(cmd, signal);
        // Only pending work is cancellable. Never kill a process that has already started.
        signal.throwIfAborted();
        if (event.sender.isDestroyed() || frame?.detached) throw Error('command_sender_closed');
        // On Windows, cmd.exe receives arguments in the system ANSI code page
        // (cp1251/cp866). chcp 65001 takes effect only after parsing, so
        // non-ASCII arguments get corrupted before the command runs.
        //
        // Non-ASCII commands (Cyrillic etc.): double Base64 wrapper.
        // 1) The original command + chcp 65001 is encoded in Base64 (UTF-16LE
        //    for .NET) — protects quotes, special chars, and Cyrillic in args.
        // 2) A PowerShell script decodes that Base64 and runs the command via
        //    `cmd.exe /c` (preserving cmd semantics: &&, |, >). The PS script
        //    itself is also Base64-encoded and passed via -EncodedCommand.
        //
        // ASCII-only commands: direct cmd.exe, no PowerShell overhead.
        // chcp 65001 ensures UTF-8 output (npx spinners, checkmarks etc.).
        let execCmd = cmd;
        if (process.platform === 'win32') {
          if (/[^\x00-\x7F]/.test(cmd)) {
            const wrappedCmd = `chcp 65001 >nul && ${cmd}`;
            const cmdB64 = Buffer.from(wrappedCmd, 'utf16le').toString('base64');
            const psScript = [
              '$OutputEncoding = [System.Text.Encoding]::UTF8',
              '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
              `$decCmd = [System.Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${cmdB64}'))`,
              '& cmd.exe /c $decCmd',
            ].join('; ');
            const scriptB64 = Buffer.from(psScript, 'utf16le').toString('base64');
            execCmd = `powershell -NoProfile -EncodedCommand ${scriptB64}`;
          } else {
            execCmd = `chcp 65001 >nul && ${cmd}`;
          }
        }
        const cmdStartedAt = Date.now();
        console.log('[execute-commands] cmd start', {
          cmd,
          execCmd,
          timeoutMs: 120000,
          background,
        });
        if (background) {
          const child = spawn(execCmd, [], {
            env,
            // Detached cmd.exe loses redirected output from child programs.
            // On Windows unref + ignored stdio already let the shell outlive us.
            detached: process.platform !== 'win32',
            stdio: 'ignore',
            shell: true,
            windowsHide: true,
          });
          child.unref();
          console.log('[execute-commands] cmd background launched', {
            cmd,
            durationMs: Date.now() - cmdStartedAt,
            pid: child.pid,
          });
          results.push(`[background] launched: ${cmd}`);
          continue;
        }
        const { stdout, stderr } = await executeForegroundCommand(execCmd,
          outputId && frame && /^[a-f0-9-]{36}$/i.test(outputId) ? preview => {
            try { frame.send('command:output', { output_id: outputId, ...preview }); }
            catch { /* The originating renderer was closed. */ }
          } : undefined, env);
        console.log('[execute-commands] cmd done', {
          cmd,
          durationMs: Date.now() - cmdStartedAt,
          stdoutLength: stdout?.length || 0,
          stderrLength: stderr?.length || 0,
          stdoutPreview: stdout ? stdout.slice(0, 300) : undefined,
          stderrPreview: stderr ? stderr.slice(0, 300) : undefined,
        });
        results.push([
          stdout ? `[stdout]\n${stdout}` : '',
          stderr ? `[stderr]\n${stderr}` : '',
        ].filter(Boolean).join('\n') || '[no output]');
      } catch (err: any) {
        signal.throwIfAborted();
        console.error('[execute-commands] cmd error', {
          cmd,
          message: err?.message || String(err),
          code: err?.code,
          signal: err?.signal,
          killed: err?.killed,
          stdoutPreview: typeof err?.stdout === 'string' ? err.stdout.slice(0, 300) : undefined,
          stderrPreview: typeof err?.stderr === 'string' ? err.stderr.slice(0, 300) : undefined,
        });
        const errorStdout = typeof err?.stdout === 'string' ? err.stdout : '';
        const errorStderr = typeof err?.stderr === 'string' ? err.stderr : '';
        results.push([
          `[error] command failed${err?.code !== undefined ? ` (exit ${err.code})` : ''}`,
          errorStdout ? `[stdout]\n${errorStdout}` : '',
          errorStderr ? `[stderr]\n${errorStderr}` : '',
          !errorStdout && !errorStderr ? (err?.message || String(err)) : '',
        ].filter(Boolean).join('\n'));
      }
    }

    console.log('[execute-commands] batch done', {
      durationMs: Date.now() - batchStartedAt,
      resultLength: results.join('\n---\n').length,
    });
    return results.join('\n---\n');
  }

  // ── Macro IPC: read directory (read-only) ──

  ipcMain.handle('read-directory', async (event, targetPath: string) => {
    assertTrustedIpcSender(event);
    if (typeof targetPath !== 'string' || !targetPath.trim()) {
      throw new Error('target_path_required');
    }

    const resolved = path.resolve(targetPath);

    // Verify path exists and is a directory
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      throw new Error('not_a_directory');
    }

    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    return entries.map(entry => {
      try {
        const fullPath = path.join(resolved, entry.name);
        const entryStat = fs.statSync(fullPath);
        return {
          name: entry.name,
          isDirectory: entry.isDirectory(),
          size: entry.isDirectory() ? undefined : entryStat.size,
        };
      } catch {
        return {
          name: entry.name,
          isDirectory: entry.isDirectory(),
        };
      }
    });
  });

  // ── File converter: constrained video conversion via bundled ffmpeg ──

  ipcMain.handle('convert-video', async (event, payload: {
    request_id: string;
    source_path: string;
    output_path?: string;
    output_format: 'mp4' | 'webm' | 'mkv' | 'mov';
    quality?: 'high' | 'balanced' | 'small';
  }) => {
    assertTrustedIpcSender(event);

    const formats = new Set(['mp4', 'webm', 'mkv', 'mov']);
    const qualities = new Set(['high', 'balanced', 'small']);
    const videoExtensions = new Set([
      '.mp4', '.webm', '.mkv', '.mov', '.avi', '.m4v', '.mpg', '.mpeg',
      '.wmv', '.flv', '.ts', '.mts', '.m2ts',
    ]);
    const requestId = typeof payload?.request_id === 'string' ? payload.request_id.trim() : '';
    const sourcePath = typeof payload?.source_path === 'string' ? payload.source_path.trim() : '';
    const outputFormat = typeof payload?.output_format === 'string' ? payload.output_format.toLowerCase() : '';
    const quality = typeof payload?.quality === 'string' ? payload.quality.toLowerCase() : 'balanced';

    if (!requestId || requestId.length > 128) throw new Error('invalid_request_id');
    if (activeVideoConversions.has(requestId)) throw new Error('conversion_request_already_running');
    if (!sourcePath) throw new Error('source_path_required');
    if (!path.isAbsolute(sourcePath)) throw new Error('source_path_must_be_absolute');
    if (!formats.has(outputFormat)) throw new Error('unsupported_output_format');
    if (!qualities.has(quality)) throw new Error('unsupported_quality');

    const resolvedSource = path.resolve(sourcePath);
    if (!fs.existsSync(resolvedSource)) throw new Error('source_file_not_found');
    if (!fs.statSync(resolvedSource).isFile()) throw new Error('source_path_is_not_a_file');
    if (!videoExtensions.has(path.extname(resolvedSource).toLowerCase())) {
      throw new Error('unsupported_source_video_extension');
    }

    const parsedSource = path.parse(resolvedSource);
    const requestedOutput = typeof payload?.output_path === 'string' ? payload.output_path.trim() : '';
    if (requestedOutput && !path.isAbsolute(requestedOutput)) {
      throw new Error('output_path_must_be_absolute');
    }

    let resolvedOutput: string;
    if (!requestedOutput) {
      resolvedOutput = path.join(parsedSource.dir, `${parsedSource.name}_converted.${outputFormat}`);
    } else {
      const resolvedRequestedOutput = path.resolve(requestedOutput);
      resolvedOutput = fs.existsSync(resolvedRequestedOutput) && fs.statSync(resolvedRequestedOutput).isDirectory()
        ? path.join(resolvedRequestedOutput, `${parsedSource.name}_converted.${outputFormat}`)
        : resolvedRequestedOutput;
    }

    if (path.extname(resolvedOutput).toLowerCase() !== `.${outputFormat}`) {
      throw new Error('output_extension_must_match_format');
    }
    if (outputPathKey(resolvedOutput) === outputPathKey(resolvedSource)) {
      throw new Error('output_path_must_differ_from_source');
    }
    if (!fs.existsSync(path.dirname(resolvedOutput))) {
      throw new Error('output_directory_not_found');
    }
    if (fs.existsSync(resolvedOutput)) {
      throw new Error('output_file_already_exists');
    }

    const outputKey = outputPathKey(resolvedOutput);
    if (activeVideoOutputPaths.has(outputKey)) {
      throw new Error('output_file_conversion_already_running');
    }
    activeVideoOutputPaths.add(outputKey);

    const profiles: Record<string, { crf: string; preset: string; audioBitrate: string }> = {
      high: { crf: '18', preset: 'slow', audioBitrate: '192k' },
      balanced: { crf: '23', preset: 'medium', audioBitrate: '160k' },
      small: { crf: '28', preset: 'fast', audioBitrate: '128k' },
    };
    const profile = profiles[quality];
    const ffmpegArgs = ['-n', '-i', resolvedSource];

    if (outputFormat === 'webm') {
      ffmpegArgs.push(
        '-c:v', 'libvpx-vp9', '-crf', profile.crf, '-b:v', '0',
        '-c:a', 'libopus', '-b:a', profile.audioBitrate,
      );
    } else {
      ffmpegArgs.push(
        '-c:v', 'libx264', '-preset', profile.preset, '-crf', profile.crf,
        '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', profile.audioBitrate,
      );
      if (outputFormat === 'mp4' || outputFormat === 'mov') {
        ffmpegArgs.push('-movflags', '+faststart');
      }
    }
    ffmpegArgs.push(resolvedOutput);

    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(getFfmpegPath(), ffmpegArgs, {
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        let stderrTail = '';
        let cancelled = false;
        let timedOut = false;
        let settled = false;

        const timeout = setTimeout(() => {
          timedOut = true;
          child.kill();
        }, 30 * 60_000);

        const settle = (err?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          activeVideoConversions.delete(requestId);
          if (err) reject(err);
          else resolve();
        };

        activeVideoConversions.set(requestId, {
          cancel: () => {
            if (settled || cancelled) return;
            cancelled = true;
            child.kill();
            setTimeout(() => {
              if (!settled) child.kill('SIGKILL');
            }, 2_000).unref();
          },
        });

        child.stderr?.on('data', (chunk: Buffer) => {
          stderrTail = (stderrTail + chunk.toString('utf8')).slice(-8_000);
        });
        child.once('error', (err) => settle(err));
        child.once('close', (code) => {
          if (cancelled) settle(new Error('ffmpeg_cancelled'));
          else if (timedOut) settle(new Error('ffmpeg_timeout'));
          else if (code === 0) settle();
          else settle(new Error(`ffmpeg_failed_${code}: ${stderrTail.slice(-2_000)}`));
        });
      });

      const outputStat = fs.statSync(resolvedOutput);
      return {
        source_path: resolvedSource,
        output_path: resolvedOutput,
        output_format: outputFormat,
        quality,
        size_bytes: outputStat.size,
      };
    } catch (err) {
      await fs.promises.unlink(resolvedOutput).catch(() => {});
      throw err;
    } finally {
      activeVideoConversions.delete(requestId);
      activeVideoOutputPaths.delete(outputKey);
    }
  });

  ipcMain.handle('cancel-video-conversion', (event, requestId: string) => {
    assertTrustedIpcSender(event);
    const job = activeVideoConversions.get(typeof requestId === 'string' ? requestId : '');
    if (!job) return { cancelled: false };
    job.cancel();
    return { cancelled: true };
  });

  // ── File Action: read file natively (UTF-8, paginated, .docx supported, line numbers) ──

  ipcMain.handle('get-file-info', async (event, payload: { file_path: string; include_line_count?: boolean }) => {
    assertTrustedIpcSender(event);
    const filePath = typeof payload?.file_path === 'string' ? payload.file_path.trim() : '';
    if (!filePath) throw new Error('file_path_required');

    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return {
        exists: false,
        file_path: filePath,
        resolved_path: resolved,
      };
    }

    const stat = fs.statSync(resolved);
    const isFile = stat.isFile();
    const isDirectory = stat.isDirectory();

    const info: Record<string, unknown> = {
      exists: true,
      file_path: filePath,
      resolved_path: resolved,
      name: path.basename(resolved),
      extension: isFile ? path.extname(resolved).toLowerCase() : '',
      is_file: isFile,
      is_directory: isDirectory,
      size_bytes: stat.size,
      modified_at: stat.mtime.toISOString(),
      created_at: stat.birthtime.toISOString(),
    };

    if (isFile && payload?.include_line_count === true) {
      const readline = require('readline');
      const fileStream = fs.createReadStream(resolved, { encoding: 'utf-8' });
      const rl = readline.createInterface({
        input: fileStream,
        crlfDelay: Infinity,
      });
      let lineCount = 0;
      for await (const _line of rl) {
        lineCount++;
      }
      fileStream.destroy();
      info.line_count = lineCount;
    }

    return info;
  });

/** Redacts API-key-like strings (sk-...) from file content before it reaches the AI. */
const REDACT_API_KEY_RE = /\bsk-[A-Za-z0-9_-]{20,}\b/g;
function redactApiKeys(content: string): string {
  return content.replace(REDACT_API_KEY_RE, '<Api_Key>');
}

  ipcMain.handle('read-file', async (event, payload: { file_path: string; format?: 'image'; start_line?: number; max_lines?: number; line_numbers?: boolean }) => {
    assertTrustedIpcSender(event);
    const filePath = typeof payload?.file_path === 'string' ? payload.file_path.trim() : '';
    if (!filePath) throw new Error('file_path_required');

    if (payload.format === 'image') return readLocalImage(filePath);

    const startLine = typeof payload?.start_line === 'number' && payload.start_line > 0 ? Math.floor(payload.start_line) : 1;
    const maxLines = typeof payload?.max_lines === 'number' && payload.max_lines > 0 ? Math.min(Math.floor(payload.max_lines), 2000) : 500;
    const showLineNumbers = payload?.line_numbers === true;

    const resolved = path.resolve(filePath);

    // Verify path exists and is a file
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error('not_a_file');
    }

    const ext = path.extname(resolved).toLowerCase();

    // .docx: extract text via mammoth, then paginate by lines
    if (ext === '.docx') {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ path: resolved });
      const fullText: string = result.value || '';
      const allLines = fullText.split('\n');
      const totalLines = allLines.length;
      const endLine = Math.min(startLine + maxLines - 1, totalLines);
      const sliced = allLines.slice(startLine - 1, endLine);

      const formatted = showLineNumbers
        ? sliced.map((line, i) => `${String(startLine + i).padStart(6, ' ')}\t${line}`)
        : sliced;

      return {
        content: redactApiKeys(formatted.join('\n')),
        start_line: startLine,
        read_lines: sliced.length,
        total_lines: totalLines,
        encoding: 'utf-8',
        format: 'docx',
        line_numbers: showLineNumbers,
        file_version: `${stat.size}:${stat.mtimeMs}`,
      };
    }

    // Default: read text file line by line (memory-efficient for large files)
    const readline = require('readline');
    const fileStream = fs.createReadStream(resolved, { encoding: 'utf-8' });
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity,
    });

    const lines: string[] = [];
    let currentLine = 0;
    const endLine = startLine + maxLines - 1;

    for await (const line of rl) {
      currentLine++;
      if (currentLine < startLine) continue;
      if (currentLine <= endLine) {
        lines.push(line);
      }
    }

    const totalLines = currentLine;
    fileStream.destroy();

    const formatted = showLineNumbers
      ? lines.map((line, i) => `${String(startLine + i).padStart(6, ' ')}\t${line}`)
      : lines;

    return {
      content: redactApiKeys(formatted.join('\n')),
      start_line: startLine,
      read_lines: lines.length,
      total_lines: totalLines,
      encoding: 'utf-8',
      line_numbers: showLineNumbers,
      file_version: `${stat.size}:${stat.mtimeMs}`,
    };
  });

  // ── File Action: write file natively (UTF-8, overwrite or append, .docx supported) ──

  ipcMain.handle('search-file-keywords', async (event, payload: { file_path: string; query: string; max_matches?: number }) => {
    assertTrustedIpcSender(event);
    const filePath = typeof payload?.file_path === 'string' ? payload.file_path.trim() : '';
    if (!filePath) throw new Error('file_path_required');

    const query = typeof payload?.query === 'string' ? payload.query.trim() : '';
    if (!query) throw new Error('query_required');

    const maxMatches = typeof payload?.max_matches === 'number' && payload.max_matches > 0
      ? Math.min(Math.floor(payload.max_matches), 500)
      : 100;
    const normalizedQuery = query.toLowerCase();
    const resolved = path.resolve(filePath);

    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error('not_a_file');
    }

    const matches: Array<{ line_number: number; line: string }> = [];
    let totalLines = 0;

    const visitLine = (line: string) => {
      totalLines++;
      if (matches.length >= maxMatches) return;
      if (line.toLowerCase().includes(normalizedQuery)) {
        matches.push({ line_number: totalLines, line: redactApiKeys(line.trim()) });
      }
    };

    const ext = path.extname(resolved).toLowerCase();
    if (ext === '.docx') {
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ path: resolved });
      const fullText: string = result.value || '';
      for (const line of fullText.split('\n')) {
        visitLine(line);
      }
    } else {
      const readline = require('readline');
      const fileStream = fs.createReadStream(resolved, { encoding: 'utf-8' });
      const rl = readline.createInterface({
        input: fileStream,
        crlfDelay: Infinity,
      });

      for await (const line of rl) {
        visitLine(line);
      }

      fileStream.destroy();
    }

    const content = matches.length === 0
      ? `No matches for query "${query}".`
      : `Found ${matches.length}${matches.length >= maxMatches ? '+' : ''} matches:\n` +
        matches.map(match => `[Line ${match.line_number}]: ${match.line}`).join('\n');

    return {
      content,
      matches,
      match_count: matches.length,
      truncated: matches.length >= maxMatches,
      total_lines: totalLines,
      query,
      encoding: 'utf-8',
      format: ext === '.docx' ? 'docx' : 'text',
    };
  });

  ipcMain.handle('write-file', async (event, payload: { file_path: string; content: string; mode?: 'overwrite' | 'append' }) => {
    assertTrustedIpcSender(event);
    const filePath = typeof payload?.file_path === 'string' ? payload.file_path.trim() : '';
    if (!filePath) throw new Error('file_path_required');

    checkSkillWrite(filePath);
    const content = typeof payload?.content === 'string' ? payload.content : '';
    const mode = payload?.mode === 'append' ? 'append' : 'overwrite';

    const resolved = path.resolve(filePath);
    const ext = path.extname(resolved).toLowerCase();

    // Ensure parent directory exists
    const parentDir = path.dirname(resolved);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }

    // .docx: generate valid Word document via docx package
    if (ext === '.docx') {
      if (mode === 'append') {
        throw new Error("Режим 'append' не поддерживается для .docx. Прочитайте файл через read_file, добавьте текст и используйте 'overwrite'.");
      }

      const { Document, Packer, Paragraph, TextRun } = require('docx');

      // Split plain text into paragraphs by newlines
      const paragraphs = content.split('\n').map((line: string) =>
        new Paragraph({
          children: [new TextRun(line)],
        })
      );

      const doc = new Document({
        sections: [{
          properties: {},
          children: paragraphs,
        }],
      });

      const buffer = await Packer.toBuffer(doc);
      await fs.promises.writeFile(resolved, buffer);

      return { ok: true, bytes_written: buffer.length, mode, format: 'docx' };
    }

    // Default: plain text write
    if (mode === 'append') {
      await fs.promises.appendFile(resolved, content, { encoding: 'utf-8' });
    } else {
      await fs.promises.writeFile(resolved, content, { encoding: 'utf-8' });
    }

    const bytesWritten = Buffer.byteLength(content, 'utf-8');
    return { ok: true, bytes_written: bytesWritten, mode };
  });

  // ── File Action: edit file lines (surgical splice) ──

  ipcMain.handle('workspace:grant-session-write-folder', async (event, filePath: string) => {
    assertTrustedIpcSender(event);
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('file_path_required');
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      defaultPath: findSuggestedWorkspaceFolder(filePath.trim()),
      properties: ['openDirectory'],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    return { canceled: false, folder: grantSessionWriteFolder(result.filePaths[0]) };
  });

  ipcMain.handle('workspace:can-auto-write', (event, filePath: string) => {
    assertTrustedIpcSender(event);
    return typeof filePath === 'string' && canAutoWriteFile(filePath.trim());
  });

  ipcMain.handle('workspace:grant-detected-session-write-folder', (event, filePath: string) => {
    assertTrustedIpcSender(event);
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('file_path_required');
    const gitRoot = findGitWorkspaceFolder(filePath.trim());
    if (!gitRoot) return { granted: false, reason: 'git_root_not_found' };
    return { granted: true, folder: grantSessionWriteFolder(gitRoot) };
  });

  ipcMain.handle('edit-file-lines', async (event, payload: { file_path: string; start_line: number; end_line: number; new_content: string; expected_content: string; expected_file_version: string }) => {
    assertTrustedIpcSender(event);
    const filePath = typeof payload?.file_path === 'string' ? payload.file_path.trim() : '';
    if (!filePath) throw new Error('file_path_required');
    checkSkillWrite(filePath);
    return editFileLines(filePath, payload);
  });

  // ── Visual Control: capture screen (all monitors) ──

  ipcMain.handle('list-monitors', event => {
    assertTrustedIpcSender(event);
    const primary = screen.getPrimaryDisplay().id;
    return { displays: screen.getAllDisplays().map(display => ({
      primary: display.id === primary, pixel_size: { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) },
      display_id: String(display.id), name: display.label || String(display.id),
      bounds: display.bounds, scale_factor: display.scaleFactor,
    })) };
  });

  ipcMain.handle('capture-screen', async (event) => {
    assertTrustedIpcSender(event);
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1920, height: 1080 },
      fetchWindowIcons: false,
    });

    const displays = screen.getAllDisplays();

    const result = sources.map((source, idx) => {
      const display = displays[idx] || displays[0];
      const thumb = source.thumbnail;
      const pngBuffer = thumb.toPNG();
      // Compress to JPEG via sharp if available, fallback to PNG base64
      const base64 = pngBuffer.toString('base64');

      return {
        display_id: source.display_id || String(display.id),
        name: source.name,
        bounds: {
          x: display.bounds.x,
          y: display.bounds.y,
          width: display.bounds.width,
          height: display.bounds.height,
        },
        scale_factor: display.scaleFactor || 1,
        screenshot_base64: base64,
        screenshot_mime: 'image/png',
        thumbnail_width: thumb.getSize().width,
        thumbnail_height: thumb.getSize().height,
      };
    });

    return { displays: result };
  });

  // ── Visual Control: capture webcam photo ──

  ipcMain.handle('capture-webcam', async (event, payload?: { camera_name?: string }) => {
    assertTrustedIpcSender(event);
    const cameraName = payload?.camera_name || 'Microsoft Modern Webcam';
    const outPath = path.join(app.getPath('temp'), `chatter_webcam_${Date.now()}.jpg`);

    try {
      await new Promise<void>((resolve, reject) => {
        execFile(getFfmpegPath(), [
          '-y', '-f', 'dshow', '-video_size', '1280x720',
          '-i', `video=${cameraName}`,
          '-frames:v', '1',
          outPath,
        ], { timeout: 15000 }, (err) => {
          if (err) reject(new Error(err.message || 'ffmpeg_failed'));
          else resolve();
        });
      });

      const buffer = await fs.promises.readFile(outPath);
      // Clean up temp file
      await fs.promises.unlink(outPath).catch(() => {});

      return {
        screenshot_base64: buffer.toString('base64'),
        camera: cameraName,
      };
    } catch (err: any) {
      return {
        screenshot_base64: null,
        error: `Не удалось сделать фото: ${err.message}. Камера "${cameraName}" может быть занята или отключена.`,
        camera: cameraName,
      };
    }
  });





  // ── Visual Control: execute mouse click ──

  ipcMain.handle('visual-click', async (event, data: {
    display_id?: string;
    x: number;
    y: number;
    button?: string;
  }) => {
    assertTrustedIpcSender(event);
    if (!data || typeof data.x !== 'number' || typeof data.y !== 'number') {
      throw new Error('x_y_required');
    }

    // display_id from desktopCapturer may not match screen.Display.id
    // Match by index: capture-screen returns sources in same order as getAllDisplays
    const displays = screen.getAllDisplays();
    let targetDisplay = displays[0];

    if (data.display_id) {
      // Try matching by id string, then by index
      const byId = displays.find(d => String(d.id) === data.display_id);
      if (byId) {
        targetDisplay = byId;
      } else {
        // display_id might be an index or source name — try parsing as number
        const idx = parseInt(data.display_id, 10);
        if (!isNaN(idx) && idx >= 0 && idx < displays.length) {
          targetDisplay = displays[idx];
        }
      }
    }

    const globalX = Math.round(targetDisplay.bounds.x + data.x * targetDisplay.bounds.width);
    const globalY = Math.round(targetDisplay.bounds.y + data.y * targetDisplay.bounds.height);

    const button = data.button === 'right' ? 'right' : 'left';

    console.log('[visual-click]', {
      display_id: data.display_id,
      normalized: { x: data.x, y: data.y },
      global: { x: globalX, y: globalY },
      button,
      targetDisplay: { id: targetDisplay.id, bounds: targetDisplay.bounds },
    });

    try {
      const { mouse, Point } = await import('@nut-tree-fork/nut-js');
      mouse.config.mouseSpeed = 500;
      await mouse.setPosition(new Point(globalX, globalY));
      await new Promise(resolve => setTimeout(resolve, 150));
      if (button === 'right') {
        await mouse.rightClick();
      } else {
        await mouse.leftClick();
      }
      return { status: 'ok', x: globalX, y: globalY, button };
    } catch (err: any) {
      console.error('[visual-click] nut.js error:', err?.message || String(err));
      throw new Error(`click_failed: ${err?.message || String(err)}`);
    }
  });

  ipcMain.handle('read-ssh-keys', async (event) => {
    assertTrustedIpcSender(event);
    const homeDir = process.env.HOME || process.env.USERPROFILE || '';
    if (!homeDir) throw new Error('no_home_dir');

    const sshDir = path.join(homeDir, '.ssh');
    if (!fs.existsSync(sshDir)) throw new Error('no_ssh_dir');

    const entries = fs.readdirSync(sshDir).filter(f =>
      f.startsWith('id_') && !f.endsWith('.pub') && !f.endsWith('.pem')
    );

    const keys: { name: string; filename: string; publicKey?: string; privateKey?: string }[] = [];

    for (const filename of entries) {
      const privateKeyPath = path.join(sshDir, filename);
      const publicKeyPath = path.join(sshDir, filename + '.pub');

      const entry: typeof keys[0] = {
        name: filename,
        filename,
      };

      try {
        if (fs.existsSync(publicKeyPath)) {
          entry.publicKey = fs.readFileSync(publicKeyPath, 'utf-8').trim();
        }
      } catch {}
      try {
        entry.privateKey = fs.readFileSync(privateKeyPath, 'utf-8').trim();
      } catch {}

      if (entry.publicKey || entry.privateKey) {
        keys.push(entry);
      }
    }

    return keys;
  });
}

// ── Desktop updater (public GitHub Releases) ─────────────────────────────


function formatDesktopReleaseNotes(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';

  return value
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object' && 'note' in entry) {
        return typeof entry.note === 'string' ? entry.note : '';
      }
      return '';
    })
    .filter(Boolean)
    .join('\n\n');
}

const desktopChangelogRequests = new Map<string, Promise<string>>();

function isValidDesktopChangelog(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const changes = (value as { changes?: unknown }).changes;
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return false;

  const entries = Object.values(changes);
  return entries.length > 0 && entries.every((localeChanges) =>
    Array.isArray(localeChanges)
    && localeChanges.length > 0
    && localeChanges.every((entry) => typeof entry === 'string' && entry.trim().length > 0));
}

function loadDesktopReleaseNotes(
  version: string,
  fallback: unknown,
  log: (message: string) => void,
): Promise<string> {
  const fallbackNotes = formatDesktopReleaseNotes(fallback);
  const safeVersion = version.trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(safeVersion)) {
    return Promise.resolve(fallbackNotes);
  }

  const cached = desktopChangelogRequests.get(safeVersion);
  if (cached) return cached;

  const request = (async () => {
    try {
      const url = `https://github.com/NikitaCherepov/chatter/releases/download/v${safeVersion}/desktop-changelog.json`;
      const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const notes = await response.text();
      if (Buffer.byteLength(notes, 'utf8') > 512 * 1024) throw new Error('changelog is too large');
      if (!isValidDesktopChangelog(JSON.parse(notes))) throw new Error('invalid changelog format');
      return notes;
    } catch (error) {
      desktopChangelogRequests.delete(safeVersion);
      log(`localized changelog unavailable for ${safeVersion}: ${error instanceof Error ? error.message : String(error)}`);
      return fallbackNotes;
    }
  })();

  desktopChangelogRequests.set(safeVersion, request);
  return request;
}

type TrustedServer = {
  origin: string;
};

let trustedServerOrigin: string | null = null;
let localActive = restoreLocal;
let localBackend: ReturnType<typeof startLocalBackend> | undefined;
let switchingLocal = false;
let speechBusy = () => false;
const fetchModel = (url: string, options: { signal: AbortSignal }) =>
  session.defaultSession.fetch(url, { ...options, credentials: 'omit', cache: 'no-store' });
let localServices: LocalServices;

// Starting the worker never changes the renderer's selected server.
function ensureLocalBackend() {
  if (!localBackend) {
    localBackend = startLocalBackend(() => {
      localBackend = undefined;
      if (localActive && !isQuitting) {
        trustedServerOrigin = null;
        mainWindow?.reload();
      }
    }, localServices, () => mainWindow?.webContents.send('local:model-link-expired'));
    void localBackend.catch(() => { localBackend = undefined; });
  }
  return localBackend;
}

function registerLocalSession() {
  protocol.handle('chatter-admin', adminAsset);
  ipcMain.on('local:active', event => {
    event.returnValue = localActive && event.sender === mainWindow?.webContents && isTrustedIpcSender(event);
  });
  const assertLocalSender = (event: Electron.IpcMainInvokeEvent) => {
    assertTrustedIpcSender(event);
    if (event.sender !== mainWindow?.webContents) throw Error('untrusted_local_session');
  };
  const packages = new LocalModelPackages(path.join(app.getPath('userData'), 'local-models'), fetchModel);
  const runtime = new LocalModelRuntime(packages);
  localServices = { packages, runtime };
  registerLocalShutdown(localServices);
  ipcMain.handle('local-models:status', event => {
    assertLocalSender(event);
    if (switchingLocal || event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('untrusted_local_session');
    return { 'd3-edge': packages.packageStatus('d3-edge'), 'e5-small': packages.packageStatus('e5-small') };
  });
  ipcMain.handle('local-models:change', (event, id: LocalModelPackageId, action: ModelPackageAction) => {
    assertLocalSender(event);
    if (switchingLocal || event.senderFrame !== mainWindow?.webContents.mainFrame ||
        (id !== 'd3-edge' && !(localActive && id === 'e5-small'))) throw Error('invalid_local_model');
    return packages.change(id, action, async () => {
      if (action === 'remove' && await (await ensureLocalBackend()).modelInUse(id)) throw Error('speech_model_in_use');
      await runtime.unload(id);
    });
  });
  // The main chat window can manage PC models while signed into a remote
  // workspace. Keep owner credentials and the destination in the main process.
  ipcMain.handle('local:manage-models', async (event, method: string, route: string, body?: string) => {
    assertLocalSender(event);
    if (event.senderFrame !== mainWindow?.webContents.mainFrame || switchingLocal ||
        (body !== undefined && typeof body !== 'string')) throw Error('untrusted_local_session');
    const allowed = [
      'GET /api/v1/admin/panel/decision/settings', 'PUT /api/v1/admin/panel/decision/settings',
      'GET /api/v1/admin/panel/model-settings', 'PUT /api/v1/admin/panel/model-settings',
      'GET /api/v1/admin/panel/api-keys', 'GET /api/v1/admin/panel/chatgpt/connections',
      'GET /api/v1/admin/chatgpt/connections',
      'POST /api/v1/admin/panel/setup/list', 'POST /api/v1/admin/panel/setup/apply',
      'PUT /api/v1/user/preferred-model',
    ];
    if (typeof route !== 'string' || typeof method !== 'string' || !allowed.includes(method + ' ' + route) &&
        !/^(PATCH|DELETE) \/api\/v1\/admin\/panel\/chatgpt\/connections\/[1-9]\d*$/.test(method + ' ' + route))
      throw Error('invalid_local_model_request');
    const { apiBase, key, tokens } = await (await ensureLocalBackend()).session();
    const response = await fetch(apiBase + route, {
      method, body, redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { 'X-Chatter-Server-Key': key, Authorization: 'Bearer ' + tokens.access_token, 'Content-Type': 'application/json' },
    });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  });

  // Authenticate a second workspace without giving the local renderer network
  // access to the remote origin or replacing the active worker's credentials.
  let pendingServer: { apiBase: string; key: string; authorizedOrigin?: string } | undefined;
  const authActions = new Set(['login', 'register', 'forgot-password', 'verify-reset-code', 'reset-password']);
  const assertWorkspaceIdle = () => {
    if (detachedToolWindows.size || terminals.active) throw Error('storage_windows');
    if (voiceTray || speechBusy()) throw Error('storage_voice');
  };
  ipcMain.handle('local:server-auth', async (event, server: string, key: string, action: string, body?: string, switchOnLogin = false) => {
    assertLocalSender(event);
    if (switchingLocal || event.senderFrame !== mainWindow?.webContents.mainFrame)
      throw Error('untrusted_local_session');
    const startedLocal = localActive;
    const { apiBase, origin } = normalizeServerUrl(server);
    const url = new URL(apiBase);
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw Error('invalid_server_url');
    if (action === 'validate') {
      pendingServer = undefined;
      await validateServerKey(apiBase, key);
      pendingServer = { apiBase, key };
      return { status: 200, data: { apiBase } };
    }
    const target = pendingServer;
    if (!target || target.apiBase !== apiBase || target.key !== key || !authActions.has(action) || typeof body !== 'string')
      throw Error('invalid_connection_link');
    if (switchOnLogin) assertWorkspaceIdle();
    const response = await fetch(apiBase + '/api/v1/auth/' + action, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), body,
      headers: { 'X-Chatter-Server-Key': key, 'Content-Type': 'application/json' },
    });
    const data = await response.json();
    if (startedLocal !== localActive || switchingLocal || target !== pendingServer) throw Error('invalid_local_switch');
    if (response.ok && (action === 'login' || action === 'register')) {
      if (!data?.user?.id || !data.access_token || !data.refresh_token) throw Error('invalid_server_response');
      if (localActive && !switchOnLogin) {
        saveTrustedServerOrigin(origin);
        pendingServer = undefined;
      } else {
        // Keep the current origin until the workspace can actually switch.
        target.authorizedOrigin = origin;
      }
    }
    return { status: response.status, data };
  });
  ipcMain.handle('local:model-link', async (event, session: import('./model-link').LinkSession | null) => {
    assertLocalSender(event);
    if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('untrusted_local_session');
    if (!session) return (await localBackend)?.link.connect(null);
    const { apiBase, origin } = normalizeServerUrl(session.url);
    // When the local workspace is active, the server remains the one approved
    // by the user. Do not widen renderer CSP or let IPC target other origins.
    const url = new URL(apiBase);
    if ((url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) ||
        origin !== savedServerOrigin() || (!localActive && origin !== trustedServerOrigin) ||
        typeof session.share !== 'boolean' || !Number.isSafeInteger(session.user) || session.user < 1 ||
        ![session.key, session.access, session.instance].every(value => typeof value === 'string' && value) ||
        typeof session.refresh !== 'string') throw Error('untrusted_model_link');
    return (await ensureLocalBackend()).link.connect({ ...session, url: apiBase });
  });
  ipcMain.handle('local:prepare', async event => {
    assertLocalSender(event);
    await ensureLocalBackend();
  });
  ipcMain.handle('local:switch', async (event, enabled: boolean, replacement?: string) => {
    assertLocalSender(event);
    if (switchingLocal || typeof enabled !== 'boolean') throw Error('invalid_local_switch');
    switchingLocal = true;
    try {
      const backend = enabled ? await localBackend : undefined;
      if (enabled && !backend) throw Error('local_backend_unavailable');
      assertWorkspaceIdle();
      if (replacement !== undefined) {
        if (enabled || event.senderFrame !== mainWindow?.webContents.mainFrame ||
            !pendingServer?.authorizedOrigin || pendingServer.apiBase !== replacement) throw Error('invalid_local_switch');
        await (await localBackend)?.link.connect(null);
        saveTrustedServerOrigin(pendingServer.authorizedOrigin);
      }
      pendingServer = undefined;
      rememberLocal(enabled);
      localActive = enabled;
      if (backend) trustedServerOrigin = backend.apiBase;
      else loadTrustedServerOrigin();
    } finally { switchingLocal = false; }
  });
  ipcMain.handle('local:session', async event => {
    assertLocalSender(event);
    if (!localActive || !localBackend) throw Error('local_backend_unavailable');
    const backend = await localBackend;
    if (backend.apiBase !== trustedServerOrigin) throw Error('local_origin_changed');
    return backend.session();
  });
}

function normalizeServerUrl(rawServer: unknown): { apiBase: string; origin: string } {
  if (typeof rawServer !== 'string' || rawServer.length > 2048) {
    throw new Error('invalid_server_url');
  }

  const url = new URL(rawServer.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('invalid_server_url');
  }

  return {
    apiBase: url.toString().replace(/\/+$/, ''),
    origin: url.origin,
  };
}

function getTrustedServerPath(): string {
  return path.join(app.getPath('userData'), 'trusted-server.json');
}

function savedServerOrigin(): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(getTrustedServerPath(), 'utf8')) as TrustedServer;
    return normalizeServerUrl(parsed.origin).origin;
  } catch { return null; }
}

function loadTrustedServerOrigin(): void {
  trustedServerOrigin = savedServerOrigin();
}

function saveTrustedServerOrigin(origin: string): void {
  fs.writeFileSync(getTrustedServerPath(), JSON.stringify({ origin } satisfies TrustedServer), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function serverCspSources(): string[] {
  if (!trustedServerOrigin) return [];
  const httpUrl = new URL(trustedServerOrigin);
  const websocketUrl = new URL(trustedServerOrigin);
  websocketUrl.protocol = httpUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  return [httpUrl.origin, websocketUrl.origin];
}

function setupContentSecurityPolicy(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== 'mainFrame') {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const developmentSources = app.isPackaged
      ? []
      : [
          'http://127.0.0.1:5173',
          'http://localhost:5173',
          'ws://127.0.0.1:5173',
          'ws://localhost:5173',
          'http://127.0.0.1:3050',
          'ws://127.0.0.1:3050',
    ];
    const connectSources = ["'self'", EMBEDDED_WIDGET_SCHEME + ":", "data:", "blob:", ...serverCspSources(), ...developmentSources];
    const scriptSources = [
      "'self'", EMBEDDED_WIDGET_SCHEME + ":",
      ...(!app.isPackaged ? ["'unsafe-eval'", "'unsafe-inline'"] : []),
    ];
    const imageSources = [
      "'self'",
      'data:',
      'blob:',
      'chatter-theme:', EMBEDDED_WIDGET_SCHEME + ':',
      // Markdown messages may include external HTTPS images. This does not
      // grant remote scripts, frames, media or fetch requests any new access.
      'https:',
      ...serverCspSources().filter((source) => source.startsWith('http')),
      'https://*.basemaps.cartocdn.com',
      'https://server.arcgisonline.com',
      'https://*.tile.openstreetmap.org',
    ];
    const policy = [
      "default-src 'self'",
      `script-src ${scriptSources.join(' ')}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      `font-src 'self' data: chatter-theme: ${EMBEDDED_WIDGET_SCHEME}: https://fonts.gstatic.com`,
      `img-src ${imageSources.join(' ')}`,
      `media-src ${["'self'", 'data:', 'blob:', 'chatter-theme:', transcriptScheme + ':', EMBEDDED_WIDGET_SCHEME + ":", ...serverCspSources().filter((source) => source.startsWith('http'))].join(' ')}`,
      `connect-src ${connectSources.join(' ')}`,
      "worker-src 'self' blob:",
      "object-src 'none'",
      `frame-src ${EFFECT_SCHEME}:${localActive ? ' chatter-admin://panel' : ''}`,
      "base-uri 'none'",
      "form-action 'self'",
    ].join('; ');

    const responseHeaders = { ...details.responseHeaders };
    for (const header of Object.keys(responseHeaders)) {
      if (header.toLowerCase() === 'content-security-policy') delete responseHeaders[header];
    }
    responseHeaders['Content-Security-Policy'] = [policy];
    callback({ responseHeaders });
  });
}

async function validateServerKey(apiBase: string, rawKey: unknown) {
  if (typeof rawKey !== 'string' || !rawKey.trim() || rawKey.length > 4096) {
    throw new Error('invalid_server_access_key');
  }

  const response = await fetch(`${apiBase}/api/v1/server-access/validate`, {
    redirect: 'error', headers: { 'X-Chatter-Server-Key': rawKey.trim() },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('invalid_server_access_key');
}

ipcMain.handle('security:authorize-server', async (event, rawServer: unknown, rawKey: unknown, forceValidation = false) => {
  assertTrustedIpcSender(event);
  if (localActive || switchingLocal) throw Error('local_session_active');
  const { apiBase, origin } = normalizeServerUrl(rawServer);
  if (!forceValidation && origin === trustedServerOrigin) {
    return { apiBase, reloadRequired: false };
  }
  await validateServerKey(apiBase, rawKey);

  if (localActive || switchingLocal) throw Error('local_session_active');
  const reloadRequired = origin !== trustedServerOrigin;
  trustedServerOrigin = origin;
  saveTrustedServerOrigin(origin);
  return { apiBase, reloadRequired };
});

let chatGptSignInRunning = false;
ipcMain.handle('chatgpt:connect', async (event, input: { apiBase: string; accessToken: string; serverKey: string; connectionId?: number } | { local: true; connectionId?: number }) => {
  assertTrustedIpcSender(event);
  let local = false;
  if ('local' in input) {
    local = true;
    if (!localAvailable || switchingLocal || event.senderFrame !== mainWindow?.webContents.mainFrame)
      throw Error('untrusted_local_session');
    const { apiBase, key, tokens } = await (await ensureLocalBackend()).session();
    input = { apiBase, serverKey: key, accessToken: tokens.access_token, connectionId: input.connectionId };
  }
  const target = normalizeServerUrl(input?.apiBase);
  const url = new URL(target.apiBase);
  if ((!local && target.origin !== trustedServerOrigin) || (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error('chatgpt_secure_trusted_server_required');
  if (typeof input.accessToken !== 'string' || !input.accessToken || input.accessToken.length > 16_384 || typeof input.serverKey !== 'string' || input.serverKey.length > 16_384) throw new Error('chatgpt_server_auth_required');
  if (input.connectionId !== undefined && (!Number.isSafeInteger(input.connectionId) || input.connectionId < 1)) throw new Error('chatgpt_bad_connection_id');
  if (chatGptSignInRunning) throw new Error('chatgpt_authorization_in_progress');
  chatGptSignInRunning = true;
  try { return await connectChatGptOnDesktop({ ...input, apiBase: target.apiBase }, url => shell.openExternal(url)); }
  finally { chatGptSignInRunning = false; }
});
ipcMain.handle('security:clear-server', async (event) => {
  assertTrustedIpcSender(event);
  if (localActive) {
    if (event.senderFrame !== mainWindow?.webContents.mainFrame) throw Error('untrusted_local_session');
    await (await localBackend)?.link.connect(null);
  } else trustedServerOrigin = null;
  try {
    fs.rmSync(getTrustedServerPath(), { force: true });
  } catch {}
  return { reloadRequired: true };
});

function setupGithubDesktopUpdater() {
  const enabled = app.isPackaged;
  const logPath = path.join(app.getPath('userData'), 'updater.log');
  const log = (message: string) => {
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
    console.log(`[updater] ${message}`);
  };

  const cache = path.join(getAppCacheDir(), 'chatter-desktop-updater');
  const pending = new Map<string, Promise<{ size: number; estimatedSize?: number }>>();
  function sizes(info: UpdateInfo) {
    const existing = pending.get(info.version);
    if (existing) return existing;
    const result = desktopUpdateSize(info, app.getVersion(), cache, log)
      .finally(() => pending.delete(info.version));
    pending.set(info.version, result);
    return result;
  }
  let transferred = 0;
  let previousTotal = 0;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  autoUpdater.on('checking-for-update', () => log('checking for update'));
  autoUpdater.on('update-not-available', (info) => log(`up to date: ${info.version}`));
  autoUpdater.on('update-available', async (info) => {
    log(`update available: ${info.version}`);
    const [releaseNotes, download] = await Promise.all([loadDesktopReleaseNotes(info.version, info.releaseNotes, log), sizes(info)]);
    mainWindow?.webContents.send('update:available', {
      version: info.version,
      releaseNotes,
      ...download,
    });
  });
  autoUpdater.on('download-progress', (progress) => {
    if (previousTotal !== progress.total) {
      log(`download payload: ${progress.total} bytes (previous transfer: ${transferred} bytes)`);
      previousTotal = progress.total;
    }
    transferred = progress.transferred;
    mainWindow?.webContents.send('update:progress', {
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
    });
  });
  let downloadedFile: string | undefined;
  autoUpdater.on('update-downloaded', (info) => {
    downloadedFile = info.downloadedFile;
    log(`update downloaded: ${info.version}, final transfer: ${previousTotal ? transferred + " bytes" : "cached or no progress reported"}`);
  });
  autoUpdater.on('error', (error) => log(`error: ${error.message}`));

  ipcMain.handle('update:check', async (event) => {
    assertTrustedIpcSender(event);
    if (!enabled) return { updateAvailable: false, disabled: true };

    try {
      const result = await autoUpdater.checkForUpdates();
      if (!result?.updateInfo || result.updateInfo.version === app.getVersion()) {
        return { updateAvailable: false };
      }
      const info = result.updateInfo;
      const [releaseNotes, download] = await Promise.all([loadDesktopReleaseNotes(info.version, info.releaseNotes, log), sizes(info)]);
      return {
        updateAvailable: true,
        version: result.updateInfo.version,
        releaseNotes,
        ...download,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`check failed: ${message}`);
      return { error: message };
    }
  });

  ipcMain.handle('update:download', async (event) => {
    assertTrustedIpcSender(event);
    if (!enabled) return { error: 'updates_disabled' };

    try {
      transferred = previousTotal = 0;
      downloadedFile = undefined;
      await autoUpdater.downloadUpdate();
      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`download failed: ${message}`);
      return { error: message };
    }
  });

  ipcMain.handle('update:install', (event) => {
    assertTrustedIpcSender(event);
    if (!enabled) return { error: 'updates_disabled' };
    if (localAvailable && (!downloadedFile || !fs.existsSync(downloadedFile))) return { error: 'update_not_downloaded' };

    setImmediate(() => {
      if (isQuitting) return;
      isQuitting = true;
      const install = () => autoUpdater.quitAndInstall(true, true); // silent, relaunch after update
      if (!localAvailable) return install();
      // NSIS can terminate processes in the installation directory. Start it only after will-quit finishes.
      app.once('quit', (_event, code) => { if (code === 0) install(); });
      app.quit();
    });
    return { success: true };
  });

  if (!enabled) {
    console.log('[updater] disabled in development');
    return;
  }

  log(`app started: ${app.getVersion()}`);
  setTimeout(() => {
    void autoUpdater.checkForUpdates().catch((error) => {
      log(`startup check failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, 3000);
}

// Workers (Dedicated/Shared/Service) take their navigator.userAgent from the
// app-level fallback, not from any session override — rebuild it in genuine
// Chrome form, or every Worker leaks the raw "Electron/<ver> <app>/<ver>" UA.
app.userAgentFallback = buildBrowserIdentity(app.userAgentFallback).userAgent;
// Single-instance lock only in production builds; dev mode allows multiple instances
const hasSingleInstanceLock = !app.isPackaged || app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {

  app.whenReady().then(async () => {
    const refreshDisplays = () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('monitors-changed');
      if (nativeWidgetScope && localWidgets) refreshNativeWidgetWindows(localWidgets);
    };
    screen.on('display-added', refreshDisplays).on('display-removed', refreshDisplays).on('display-metrics-changed', refreshDisplays);
    powerMonitor.on('suspend', () => {
      for (const window of BrowserWindow.getAllWindows()) widgetRecovery.get(window.webContents)?.pause();
    });
    powerMonitor.on('resume', () => {
      for (const window of BrowserWindow.getAllWindows()) widgetRecovery.get(window.webContents)?.resume();
    });
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.ncherepov.chatter');
    }
    loadNotificationSettings();
    loadBrowserRuntimeSettings();
    loadTrustedServerOrigin();
    if (localAvailable) {
      registerLocalSession();
      const background = ensureLocalBackend().catch(error => {
        console.warn('[local] startup failed', error.message);
        return null;
      });
      if (localActive) trustedServerOrigin = (await background)?.apiBase ?? null;
      if (isQuitting) return;
    }
    protocol.handle(transcriptScheme, async request => {
      try { return await transcripts.media(request); }
      catch { return new Response(null, { status: 404 }); }
    });
    protocol.handle(EMBEDDED_WIDGET_SCHEME, request => embeddedWidgets.response(request.url));
    protocol.handle(EFFECT_SCHEME, request => effectDocument(request.url));
    protocol.handle('chatter-theme', request => appearanceImageResponse(request,
      host => localAppearanceStore?.store.assetHost === host ? localAppearanceStore.store : localWidgets?.projects.assetHost === host ? localWidgets.projects : undefined,
      origin => app.isPackaged ? origin === 'file://' : isTrustedRendererUrl(origin)));
    setupContentSecurityPolicy();
    if (process.platform !== 'darwin') {
      Menu.setApplicationMenu(null);
    }
    createWindow();
    // A second launch during startup must not create a window before local session IPC is ready.
    app.on('second-instance', () => showMainWindow());
    createTray();
    if (!localPilot) setupGithubDesktopUpdater();
  });

  // The app intentionally remains alive in the tray when every window is hidden.
  app.on('window-all-closed', () => undefined);

  app.on('before-quit', () => {
    isQuitting = true;
    interactivePreviews.destroy();
    syncWidgetTrayIcons([]);
    for (const job of activeVideoConversions.values()) {
      job.cancel();
    }
  });

  app.on('activate', () => showMainWindow());
}
