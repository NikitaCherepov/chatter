import { capturePreviewFrame } from './preview-capture';
import { offlineChannel, type ChannelPeer, type ExtensionChannels } from './extension-channels';
import { boundedCustomToolJson, parseCustomToolRegistration, type CustomToolRegistration, type CustomToolSource } from './custom-tool-registration';
import { parseRuntimeResourceEvent } from './runtime-services-types';
import {InteractiveSample} from './interactive-sample';
import { appearanceConversation, canReadAppearanceSpeechLevel, type AppearanceSpeechLevel } from './appearance-shell-types';
import { parseSurfacePlacement, parseToolPlacement, type SurfacePlacement, type ThemeToolPlacement } from './tool-surfaces-types';
import { ThemeWidgetSlots } from './theme-widget-slots';
import type { ThemeToolHosts } from './theme-tool-hosts';
import { BrowserWindow, session, net, View, WebContentsView, type WebContents, type Session } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { compileAppearanceProject, type AppearanceProject } from './appearance-project';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { interactiveContentSecurityPolicy, INTERACTIVE_SCHEME, interactiveDocument, validateInteractiveInput } from './interactive-document';
import type { InteractivePlacement, InteractiveStatus } from './interactive-types';
import { parseAppearanceShellAction, canRunAppearanceAction, parseAppearanceBridgeRequest, canReadAppearanceRequest, parseAppearancePaste,
  type AppearanceShellState, type AppearanceImageRequest, type AppearanceBridgeRequest } from './appearance-shell-types';
import { canRequestSettings } from './settings-request-types';
import {isAppearanceAssetPath} from './appearance-project';
import type { ThemeStorage } from './theme-storage';
import { ThemeLocalAssets } from './theme-local-assets';
import {THEME_AI_TIMEOUT_MS,type ThemeAiEvent} from './theme-ai-types';

const ROOM_RULE_MAX_BYTES = 144 * 1024;

type Entry = {
  id: string; host: BrowserWindow; owner: WebContents; clip: View; view: WebContentsView;
  toolPlacements:Map<string,ThemeToolPlacement>;
  widgetPlacements: Map<string, SurfacePlacement>;
  widgetSlots?: ThemeWidgetSlots;
  visible: boolean; timer?: ReturnType<typeof setInterval>; deadline?: ReturnType<typeof setTimeout>;
  runtimeVisible?:boolean;
  peer?: ChannelPeer;
  ready?:boolean;
  sample?: boolean;
  inspection?: boolean;
  sampleActions?: unknown[];
  thumbnail?: { mode: 'light' | 'dark'; project: import('./appearance-project').AppearanceProject; key: string };
  failureDetail?:string;
  failureStack?:string;
  isolated: Session;
  expanded?: boolean;
  dark?: boolean;
  appearance?: { applied: boolean; state?: AppearanceShellState; window: number; count: number; handlesNavigation?: boolean; handlesConfirmations?: boolean };
  cleanup: () => void;
  imageRequests: Map<string, { request: AppearanceImageRequest; controller: AbortController; resolve: (url: string | null) => void }>;
  imageLoads: Set<Promise<void>>;
  documentRequests: Map<string, { request: AppearanceBridgeRequest; timer: ReturnType<typeof setTimeout> }>;
};

/** One non-persistent session and renderer per preview. No preload, IPC or browser-tool reuse. */
export class InteractivePreviews {
  private entries = new Map<string, Entry>();
  private customTools=new Map<string,CustomToolRegistration>();
  private customCalls=new Map<string,{entryId:string;resolve:(value:unknown)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
  customToolSource(owner: WebContents, chatId: number): CustomToolSource | undefined {
    const active = this.activeCustomToolEntries(owner, chatId);
    if (active.length !== 1) return;
    const entry = active[0];
    const registration = this.customTools.get(entry.id);
    if (!registration) return;
    return {
      key: entry.id + ':' + entry.appearance?.state?.scopeId,
      registration,
      call: (name, args) => this.requestCustomTool(owner, {
        action: 'call', registrationId: registration.registrationId, chatId, name, args,
      }),
    };
  }
  private activeCustomToolEntries(owner: WebContents, chatId: number) {
    return [...this.entries.values()].filter(entry => entry.owner === owner && entry.visible && entry.runtimeVisible
      && entry.ready && entry.appearance?.state?.scopeId && appearanceConversation(entry.appearance.state).chatId === chatId);
  }
  async requestCustomTool(owner:WebContents,payload:any):Promise<unknown>{
    if(!payload||!Number.isSafeInteger(payload.chatId)||payload.chatId<=0)throw Error('theme_tool_chat_required');
    const candidates=this.activeCustomToolEntries(owner,payload.chatId);
    if(candidates.length!==1)throw Error('theme_tools_unavailable');
    const entry=candidates[0],registration=this.customTools.get(entry.id);
    if(!registration)throw Error('theme_tools_unavailable');
    if(payload.action==='list')return {registrationId:registration.registrationId,tools:registration.definitions};
    if(payload.action!=='call'||payload.registrationId!==registration.registrationId||!registration.definitions.some(tool=>tool.name===payload.name))throw Error('theme_tool_unavailable');
    if(this.customCalls.size>=16)throw Error('theme_tools_busy');
    const id=randomUUID(),scope=entry.appearance!.state!.scopeId;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.customCalls.delete(id);if(!entry.view.webContents.isDestroyed())entry.view.webContents.send('appearance-shell:custom-tool-cancel',id);reject(Error('theme_tool_timeout'));},30000);
      this.customCalls.set(id,{entryId:entry.id,timer,reject,resolve:value=>{
        if(!entry.visible||entry.appearance?.state?.scopeId!==scope||(!entry.appearance?.state||appearanceConversation(entry.appearance.state).chatId!==payload.chatId)||this.customTools.get(entry.id)?.registrationId!==registration.registrationId)reject(Error('theme_tool_scope_changed'));
        else resolve(value);
      }});
      entry.view.webContents.send('appearance-shell:custom-tool-call',{id,registrationId:registration.registrationId,name:payload.name,args:payload.args,chatId:payload.chatId});
    });
  }
  private cancelCustomTools(entryId:string){
    const entry=this.entries.get(entryId);
    for(const [id,pending] of this.customCalls)if(pending.entryId===entryId){
      clearTimeout(pending.timer);this.customCalls.delete(id);pending.reject(Error('theme_tool_scope_changed'));
      if(entry&&!entry.view.webContents.isDestroyed())entry.view.webContents.send('appearance-shell:custom-tool-cancel',id);
    }
  }
  private runtime: string | null = null;
  private localAssets?: ThemeLocalAssets;
  constructor(private runtimeFile = path.join(__dirname, '../interactive/runtime.js'),private readAsset?:(owner:WebContents,url:string)=>{data:Uint8Array;mimeType:string}, private storage?: ThemeStorage,private tools?:ThemeToolHosts, private channels?:ExtensionChannels) {
    if (storage) this.localAssets = new ThemeLocalAssets(storage.directory);
  }

  create(owner: WebContents, raw: unknown, packages?: import('./appearance-packages').AppearancePackageBundle, inspectionSize?: { width: number; height: number }): string {
    const input = validateInteractiveInput(raw);
    if (inspectionSize && !input.sample) throw Error('ui_sample_required');
    const sample=input.sample?new InteractiveSample(input.project?.files['widget.json']):null;
    const ownerWindow = BrowserWindow.fromWebContents(owner);
    if (!ownerWindow) throw new Error('Preview owner unavailable');
    // Managed shells/widgets are persistent application surfaces, not transient message previews.
    if (!input.bridge && [...this.entries.values()].filter(entry=>!entry.appearance).length >= 4) {
      const idle = [...this.entries.values()].find(entry => !entry.visible && !entry.appearance);
      if (!idle) throw new Error('Too many active previews');
      this.remove(idle.id, 'stopped');
    }
    if (input.language !== 'html' && this.runtime === null) this.runtime = fs.readFileSync(this.runtimeFile, 'utf8');
    const id = randomUUID();
    const url = `${INTERACTIVE_SCHEME}://${id}/${input.language === 'html' && input.project ? input.project.entry : 'index.html'}`;
    const projectResource = (resource: URL) => input.language === 'html' && input.project && resource.protocol === INTERACTIVE_SCHEME + ':' && resource.hostname === id
      && /\.(js|css)$/.test(resource.pathname) && Object.prototype.hasOwnProperty.call(input.project.files, resource.pathname.slice(1));
    const isolated = session.fromPartition(`interactive-${id}`, { cache: false });
    const assets = this.localAssets;
    const assetScope = assets && input.localAssetAccount && input.themeId && input.project && !sample
      ? assets.scope(input.localAssetAccount, input.themeId) : undefined;
    const localBase = `${INTERACTIVE_SCHEME}://${id}/_local/`;
    const localResource = (resource: URL) => !!assetScope && resource.href.startsWith(localBase);
    const assetResource=(resource:URL)=>resource.hostname===id&&resource.protocol===INTERACTIVE_SCHEME+':'&&resource.pathname.startsWith('/_asset/')
      && isAppearanceAssetPath(resource.pathname.slice(8))&&Object.prototype.hasOwnProperty.call(input.project?.assets??{},resource.pathname.slice(8));
    const libraryResource=(resource:URL)=>resource.hostname===id&&resource.protocol===INTERACTIVE_SCHEME+':'&&/^\/_library\/(three|motion|gsap|dnd)\.js$/.test(resource.pathname);
    isolated.enableNetworkEmulation({ offline: true });
    isolated.setPermissionCheckHandler(() => false);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setDevicePermissionHandler(() => false);
    isolated.on('will-download', (event, item) => { event.preventDefault(); item.cancel(); });
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const resource = new URL(details.url);
      const image = Boolean(input.bridge && details.resourceType === 'image' && resource.protocol === INTERACTIVE_SCHEME + ':'
        && resource.hostname === id && resource.pathname === '/_image');
      callback({ cancel: details.method !== 'GET' || !(image || localResource(resource) || assetResource(resource) || libraryResource(resource) || projectResource(resource) || details.url === url && details.resourceType === 'mainFrame') });
    });
    const document = interactiveDocument(input, this.runtime ?? '', packages);
    isolated.protocol.handle(INTERACTIVE_SCHEME, request => {
      const resource = new URL(request.url);
      if (request.method === 'GET' && assets && assetScope && localResource(resource))
        return assets.load(assetScope, resource.pathname.slice('/_local/'.length));
      if(request.method==='GET'&&assetResource(resource)&&this.readAsset){
        try {const asset=this.readAsset(owner,input.project!.assets![resource.pathname.slice(8)]);
          return new Response(new Uint8Array(asset.data).buffer,{headers:{'Content-Type':asset.mimeType,'Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}});
        }catch{return new Response('',{status:404});}
      }
      if(request.method==='GET'&&libraryResource(resource)){
        try{return new Response(fs.readFileSync(path.join(path.dirname(this.runtimeFile),'../theme-libraries',path.basename(resource.pathname)),'utf8'),{headers:{'Content-Type':'text/javascript','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}});}
        catch{return new Response('',{status:404});}
      }
      if (input.bridge && resource.hostname === id && resource.pathname === '/_image' && request.method === 'GET')
        return sample?new Response('',{status:403}):this.loadAppearanceImage(id, resource);
      if (request.method === 'GET' && projectResource(resource)) return new Response(input.project!.files[resource.pathname.slice(1)], { headers: {
        'Content-Type': resource.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
        'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
      } });
      return new Response(request.url === url ? document : '', {
      status: request.url === url ? 200 : 403,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': interactiveContentSecurityPolicy(input),
        'X-DNS-Prefetch-Control': 'off', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), display-capture=(), usb=(), serial=(), bluetooth=()' },
      });
    });
    const clip = new View();
    const viewport = { x: 0, y: 0, width: 900, height: 540, ...inspectionSize };
    const host = input.galleryOnly || inspectionSize ? new BrowserWindow({
      show: false, frame: false, skipTaskbar: true, useContentSize: true,
      width: viewport.width, height: viewport.height,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    }) : ownerWindow;
    const view = new WebContentsView({ webPreferences: {
      enablePreferredSizeMode: !input.bridge,
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true,
      webviewTag: false, allowRunningInsecureContent: false, navigateOnDragDrop: false, spellcheck: false,
      ...(input.galleryOnly || inspectionSize ? { backgroundThrottling: false } : {}),
      ...(input.bridge === 'appearance-chat-list-v1'
        ? { preload: path.join(__dirname, 'appearance-shell-preload.js') } : {}),
    } });
    clip.addChildView(view);
    host.contentView.addChildView(clip);
    if (input.galleryOnly || inspectionSize) {
      clip.setBounds(viewport);
      view.setBounds(viewport);
      view.webContents.setZoomFactor(1);
    }
    clip.setVisible(Boolean(input.galleryOnly || inspectionSize));
    const gone = () => this.remove(id);
    const entry: Entry = { id, inspection: Boolean(inspectionSize), sampleActions: inspectionSize ? [] : undefined, sample: !!sample, host, owner, clip, view, isolated, visible: false,toolPlacements:new Map(),
      widgetPlacements: new Map(),
      imageRequests: new Map(), imageLoads: new Set(), documentRequests: new Map(),
      cleanup: () => { owner.removeListener('destroyed', gone); } };
    if (input.bridge) entry.appearance = {
      applied: !!input.localAssetAccount && !!input.themeId && !sample, window: Date.now(), count: 0,
    };
    if (input.galleryOnly) entry.thumbnail = { mode: input.dark ? 'dark' : 'light', project: input.project!, key: input.thumbnailKey! };
    this.entries.set(id, entry);
    if (entry.appearance?.applied) entry.peer = this.channels?.attach('shell',
      () => entry.visible && entry.runtimeVisible ? entry.appearance?.state?.tools?.scopeId : undefined,
      value => { if (!contents.isDestroyed()) contents.send('appearance-shell:channel', value); });
    owner.once('destroyed', gone);
    const contents = view.webContents;
    if (assets && assetScope) {
      contents.ipc.handle('appearance-shell:local-asset', async (event, key: string, kind: string) => {
        const scope = entry.appearance?.state?.scopeId;
        const current = () => this.entries.get(id) === entry && entry.visible && !!entry.runtimeVisible
          && !!scope && entry.appearance?.state?.scopeId === scope;
        if (event.senderFrame !== contents.mainFrame) return { error: 'asset_unavailable' };
        try {
          return { changed: await assets.change(assetScope, host, key, kind, current) };
        } catch (error: any) {
          return { error: /^asset_[a-z_]+$/.test(error?.message) ? error.message : 'asset_failed' };
        }
      });
      contents.once('did-finish-load', () => {
        if (!this.entries.has(id)) return;
        const unsubscribe = assets.subscribe(assetScope, localBase, files => {
          if (!contents.isDestroyed()) contents.send('appearance-shell:local-assets', files);
        });
        const cleanup = entry.cleanup;
        entry.cleanup = () => { cleanup(); unsubscribe(); };
      });
    } else if (input.bridge) {
      contents.once('did-finish-load', () => contents.send('appearance-shell:local-assets', null));
    }
    if (!sample && input.themeId && this.storage) {
      const unsubscribe = this.storage.subscribe(input.themeId, (snapshot, origin) => {
        if (origin !== id && !contents.isDestroyed()) contents.send('appearance-shell:storage-changed', snapshot);
      });
      const cleanup = entry.cleanup;
      entry.cleanup = () => { cleanup(); unsubscribe(); };
    }
    if(input.bridge)contents.setAudioMuted(true);
    const visibility=()=>this.notifyVisibility(entry);
    host.on('show',visibility);host.on('hide',visibility);host.on('minimize',visibility);host.on('restore',visibility);
    const cleanup=entry.cleanup;entry.cleanup=()=>{cleanup();host.removeListener('show',visibility);host.removeListener('hide',visibility);host.removeListener('minimize',visibility);host.removeListener('restore',visibility);};
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    contents.on('focus',()=>{if(entry.visible&&!owner.isDestroyed())owner.send('interactive-preview:appearance-action',{id,action:{type:'focusView'}});});
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-frame-navigate', event => event.preventDefault());
    contents.on('will-redirect', event => event.preventDefault());
    contents.on('will-attach-webview', event => event.preventDefault());
    let ruleBundle: { rules: string; ruleHash: string } | undefined;
    contents.on('ipc-message', (event, channel, value) => {
      if (!entry.appearance || event.senderFrame !== contents.mainFrame || !this.entries.has(id)) return;
      if (channel === 'appearance-shell:channel') {
        if (entry.peer) entry.peer.receive(value);
        else offlineChannel(value, reply => contents.send(channel, reply));
        return;
      }
      if(sample&&!['appearance-shell:ready','appearance-shell:failed','appearance-shell:diagnostic'].includes(channel)){
        if (entry.inspection && channel === 'appearance-shell:action' && entry.appearance?.state) {
          const action = parseAppearanceShellAction(value);
          if (action) {
            if (entry.sampleActions!.length < 50) entry.sampleActions!.push(action);
            const state = sample.action(entry.appearance.state, action); entry.appearance.state = state; contents.send('appearance-shell:state', state);
          }
        }
        const reply=sample.handle(channel,value);if(reply)contents.send(reply.channel,reply.value);
        return;
      }
      if(channel==='appearance-shell:hover'){if(typeof value==='boolean')this.emit(entry,'ready',{hovered:value&&entry.visible});return;}
      if (channel === 'appearance-shell:room-session') {
        const state = entry.appearance.state;
        if (!input.themeId || state?.widget || owner.isDestroyed() || !value || typeof value.id !== 'string'
          || !/^[\w-]{1,64}$/.test(value.id)) return;
        if (value.action !== 'leave' && (!entry.runtimeVisible || !state?.scopeId || state.scopeId !== value.scopeId
          || appearanceConversation(state).chatId !== value.chatId || !state.room?.enabled || state.room.chatId !== value.chatId)) return;
        if (!entry.appearance.applied) {
          if (value.action === 'join') contents.send('appearance-shell:room-session', {
            id: value.id, scopeId: value.scopeId, chatId: value.chatId,
            notice: { action: 'closed', error: 'session_unavailable' },
          });
          return;
        }
        if (!boundedCustomToolJson(value)) return;
        if (value.action === 'join') {
          // The shell cannot inject an arbitrary program through IPC. Compile the installed file once.
          const { name, schema, create, chatId, scopeId } = value;
          const join = { id: value.id, action: 'join', name, schema, create, chatId, scopeId };
          if (Object.values(schema ?? {}).some((field: any) => field?.write === 'server')) {
            try {
              if (!ruleBundle) {
                const source = input.project?.files['server.ts'];
                if (!source || Buffer.byteLength(source) > ROOM_RULE_MAX_BYTES) throw Error();
                const { compiled, diagnostics } = compileAppearanceProject({
                  entry: 'server.ts', files: { 'server.ts': source },
                }, require('typescript'));
                const rules = compiled['server.ts'];
                if (diagnostics.length || !rules || Buffer.byteLength(rules) > ROOM_RULE_MAX_BYTES) throw Error();
                ruleBundle = { rules, ruleHash: createHash('sha256').update(rules).digest('hex') };
              }
              Object.assign(join, { ruleHash: ruleBundle.ruleHash },
                state?.room?.canManage && create ? { rules: ruleBundle.rules } : {});
            } catch {
              contents.send('appearance-shell:room-session', { id: value.id, scopeId, chatId,
                notice: { action: 'closed', error: 'session_rules_missing' } });
              return;
            }
          }
          owner.send('interactive-preview:room-session', id, join);
        } else owner.send('interactive-preview:room-session', id, value);
        return;
      }
      if (channel === 'appearance-shell:widget-place') {
        const state = entry.appearance.state;
        if (!state?.widgets?.length || !state.scopeId || !input.themeId || sample) return;
        const p = parseSurfacePlacement(value, (id): id is string =>
          state.widgets!.some(widget => widget.id === id));
        if (p && p.scopeId === state.scopeId) {
          if (!p.visible && !p.bounds.width && !p.bounds.height) {
            entry.widgetPlacements.delete(p.id);
            entry.widgetSlots?.release(p.id);
          } else {
            entry.widgetPlacements.set(p.id, p);
            this.syncWidget(entry, p);
          }
        }
        return;
      }
      if (channel === 'appearance-shell:tool-place') {
        const placement = parseToolPlacement(value);
        const tools = entry.appearance.state?.tools;
        if (placement && placement.scopeId === tools?.scopeId
            && tools.instances.some(instance => instance.id === placement.id && instance.presentation === 'theme')) {
          entry.toolPlacements.set(placement.id, placement);
          this.syncTools(entry);
        }
        return;
      }
      if(channel==='appearance-shell:cancel-request'){
        const pending=typeof value==='string'?entry.documentRequests.get(value):undefined;
        if(pending)this.resolveAppearanceDocument(owner,id,value,null,pending.request.method==='service'?'runtime_canceled':pending.request.method==='ai'?'ai_canceled':'settings_request_canceled');
        return;
      }
      if(channel==='appearance-shell:custom-tools'){
        const registration = parseCustomToolRegistration(value);
        if (!registration || (!registration.definitions.length
          && this.customTools.get(id)?.registrationId !== registration.registrationId)) return;
        this.cancelCustomTools(id);
        if (registration.definitions.length) this.customTools.set(id, registration);
        else this.customTools.delete(id);
        return;
      }
      if(channel==='appearance-shell:custom-tool-result'){
        const pending=this.customCalls.get(value?.id);if(!pending||pending.entryId!==id)return;
        this.customCalls.delete(value.id);clearTimeout(pending.timer);
        if(value.error)pending.reject(Error(String(value.error).slice(0,500)));
        else if(!boundedCustomToolJson(value.result??null))pending.reject(Error('theme_tool_result_too_large'));
        else pending.resolve(value.result??null);return;
      }
      if (channel === 'appearance-shell:storage') {
        if (typeof value?.requestId !== 'string' || value.requestId.length > 100) return;
        const reply = { requestId: value.requestId };
        try {
          if (!input.themeId || !this.storage) throw new Error('theme_storage_unavailable');
          // A staged, hidden replacement can hydrate, but cannot modify live state.
          if (value.request?.operation !== 'read' && !entry.visible) throw new Error('theme_storage_readonly');
          const rate = entry.appearance;
          if (Date.now() - rate.window >= 1000) { rate.window = Date.now(); rate.count = 0; }
          if (++rate.count > 100) throw new Error('theme_storage_busy');
          contents.send('appearance-shell:storage-result', { ...reply, snapshot: this.storage.request(input.themeId, value.request, id) });
        } catch (error: any) {
          const code = /^theme_storage_[a-z_]+$/.test(error?.message) ? error.message : 'theme_storage_write_failed';
          contents.send('appearance-shell:storage-result', { ...reply, error: code });
        }
        return;
      }
      if (channel === 'appearance-shell:failed') {
        entry.failureDetail=typeof value==='string'?value.slice(0,500):typeof value?.message==='string'?value.message.slice(0,500):undefined;
        entry.failureStack=typeof value?.stack==='string'?value.stack.slice(0,4000):undefined;
        this.remove(id, 'failed', false, 'render');return;
      }
      if (channel === 'appearance-shell:ready') {
        if (!entry.ready) { entry.ready=true; clearTimeout(entry.deadline);entry.deadline=undefined;this.emit(entry,'ready'); }
        return;
      }
      if(channel==='appearance-shell:diagnostic') {
        console.warn('[appearance-shell] nonfatal error',{id,message:typeof value==='string'?value.slice(0,500):'Unhandled theme error'});
        return;
      }
      if (channel === 'appearance-shell:escape') { this.emit(entry, 'ready', { escape: true }); return; }
      if (channel === 'appearance-shell:paste') {
        const action = parseAppearancePaste(value);
        if (action && entry.appearance.state && canRunAppearanceAction(entry.appearance.state, action) && !owner.isDestroyed())
          owner.send('interactive-preview:appearance-action', { id, action });
        return;
      }
      if (channel === 'appearance-shell:request') {
        const request = parseAppearanceBridgeRequest(value);
        if (!request && value && typeof value === 'object' && value.method === 'settings'
            && typeof value.requestId === 'string' && value.requestId.length <= 100) {
          contents.send('appearance-shell:result', { requestId: value.requestId, error: 'settings_bad_request' }); return;
        }
        if(!request&&value?.method==='ai'&&typeof value.requestId==='string'&&value.requestId.length<=100){contents.send('appearance-shell:result',{requestId:value.requestId,error:'ai_invalid_request'});return;}
        if (!request || !entry.appearance.state || !canReadAppearanceRequest(entry.appearance.state, request)
            || request.method === 'settings' && !canRequestSettings(entry.appearance.state.settings, request)
            || (request.method === 'ai'||request.method==='service') && !entry.visible
            || entry.documentRequests.has(request.requestId) || entry.documentRequests.size >= 4) {
          if (request) contents.send('appearance-shell:result', { requestId: request.requestId, error: request.method==='service'?'runtime_unavailable':request.method === 'ai'?'ai_unavailable':request.method === 'settings' ? 'settings_request_unavailable' : 'attachment_request_unavailable' });
          return;
        }
        if (request.method === 'settings') {
          const bridge = entry.appearance;
          if (Date.now() - bridge.window >= 1000) { bridge.window = Date.now(); bridge.count = 0; }
          if (++bridge.count > 60) { contents.send('appearance-shell:result', { requestId: request.requestId, error: 'settings_request_unavailable' }); return; }
        }
        const requestId = request.requestId, settings = request.method === 'settings',ai=request.method==='ai',service=request.method==='service';
        const timer = setTimeout(() => this.resolveAppearanceDocument(owner, id, requestId, null, service?'runtime_timeout':ai?'ai_timeout':settings ? 'settings_request_timeout' : 'attachment_request_timeout'), settings||ai||service ? THEME_AI_TIMEOUT_MS : 30000);
        entry.documentRequests.set(requestId, { request: settings||ai||service ? { ...request, params: {} } : request, timer });
        owner.send('interactive-preview:appearance-document', { id, request });
        return;
      }
      if(channel==='appearance-shell:notifications'){if(!owner.isDestroyed())owner.send('interactive-preview:appearance-action',{id,action:{type:'notificationPresentation',custom:value===true}});return;}
      if (channel === 'appearance-shell:navigation') {
        entry.appearance.handlesNavigation = value === true;
        return;
      }
      if (channel === 'appearance-shell:confirmations') {
        entry.appearance.handlesConfirmations = value === true;
        this.emit(entry, 'ready', { confirmations: value === true });
        return;
      }
      if (channel !== 'appearance-shell:action') return;
      const action = parseAppearanceShellAction(value);
      const bridge = entry.appearance;
      if (!action || !bridge.state) return;
      if (action.type === 'widgetAction' && (!bridge.applied || !entry.runtimeVisible)) return;
      if (!canRunAppearanceAction(bridge.state, action)) return;
      if (action.type === 'settingsAction' && action.action === 'cancelRequests') {
        for (const [requestId, pending] of entry.documentRequests) if (pending.request.method === 'settings'
            && pending.request.sectionId === action.sectionId && pending.request.editorId === action.editorId)
          this.resolveAppearanceDocument(owner, id, requestId, null, 'settings_request_canceled');
      }
      if (Date.now() - bridge.window >= 1000) { bridge.window = Date.now(); bridge.count = 0; }
      if (++bridge.count > 60) return;
      if (action.type === 'openChat' && !bridge.state.chats.some(chat => chat.id === action.id)) return;
      if ('chatId' in action && action.chatId !== appearanceConversation(bridge.state).chatId) return;
      if (action.type === 'sendMessage' && !bridge.state.canSend) return;
      if (action.type === 'loadMore' && !bridge.state.sections.some(section =>
          section.folderId === action.folderId && section.hasMore && !section.loading)) return;
      if (!owner.isDestroyed()) owner.send('interactive-preview:appearance-action', { id, action });
    });
    contents.on('before-input-event', (event, input) => {
      if (entry.appearance && input.type === 'keyDown'
          && input.alt && (input.control || input.meta) && input.key === 'Backspace') {
        event.preventDefault();
        this.emit(entry, 'ready', { reset: true });
        return;
      }
      if (entry.expanded && !entry.appearance && input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        this.emit(entry, 'ready', { escape: true });
      }
    });
    if (!entry.appearance) {
      // Chromium reports the natural page height in DIP, including page zoom.
      // Keep fullscreen layout out of the inline size and coalesce animated content.
      let height = 0, sent = -1;
      let timer: ReturnType<typeof setTimeout> | undefined;
      contents.on('preferred-size-changed', (_, size) => {
        if (!entry.visible || entry.expanded) return;
        height = Math.min(8192, Math.round(size.height / contents.getZoomFactor()));
        if (height === sent || timer) return;
        timer = setTimeout(() => {
          timer = undefined;
          if (!entry.expanded && this.entries.has(id) && sent !== height) {
            sent = height;
            this.emit(entry, 'ready', { contentHeight: height });
          }
        }, 60);
      });
    }
    contents.on('unresponsive', () => this.remove(id, 'failed', true,'unresponsive'));
    contents.on('render-process-gone', (_event,details) => {
      entry.failureDetail=`${details.reason} (exitCode: ${details.exitCode})`;
      this.remove(id, 'failed',false,'renderer-gone');
    });
    contents.on('did-finish-load', () => {
      if (!this.entries.has(id)) return;
      if(!entry.appearance||entry.ready)clearTimeout(entry.deadline);
      if (entry.appearance?.state) contents.send('appearance-shell:state', entry.appearance.state);
      this.notifyVisibility(entry,true);
      this.emit(entry, 'ready');
      clearInterval(entry.timer);
      // Main-process watchdog remains usable even if generated code blocks its renderer.
      entry.timer = setInterval(() => {
        if (entry.deadline || contents.isDestroyed()) return;
        entry.deadline = setTimeout(() => this.remove(id, 'failed', true,'watchdog'), 3000);
        void contents.executeJavaScript('void 0').then(() => {
          clearTimeout(entry.deadline); entry.deadline = undefined;
        }).catch(() => this.remove(id, 'failed',false,'renderer-gone'));
      }, 3000);
      if(!entry.appearance||entry.ready)entry.deadline = undefined;
    });
    entry.deadline = setTimeout(() => this.remove(id, 'failed', true,'startup-timeout'), 12000);
    void contents.loadURL(url).catch(error => {entry.failureDetail=String(error?.message??error).slice(0,500);this.remove(id, 'failed',false,'load');});
    return id;
  }

  toolFocused(key: string, id: string) {
    const entry = this.entries.get(key);
    if (entry?.visible && !entry.owner.isDestroyed()
        && entry.appearance?.state?.tools?.instances.some(item => item.id === id && !item.minimized))
      entry.owner.send('interactive-preview:appearance-action', {
        id: key, action: { type: 'toolAction', action: 'focus', id },
      });
  }

  place(owner: WebContents, payload: InteractivePlacement): void {
    const entry = this.entries.get(payload?.id);
    if (!entry || entry.thumbnail || entry.owner !== owner) return;
    const values = [...Object.values(payload.bounds ?? {}), ...Object.values(payload.clip ?? {})];
    if (values.length !== 8 || values.some(value => typeof value !== 'number' || !Number.isFinite(value))) return;
    const factor = owner.getZoomFactor();
    const [hostWidth, hostHeight] = entry.host.getContentSize();
    const b = payload.bounds, c = payload.clip;
    entry.expanded = payload.expanded === true;
    const x = Math.max(0, Math.round(c.x * factor)), y = Math.max(0, Math.round(c.y * factor));
    const width = Math.max(0, Math.min(Math.round(c.width * factor), hostWidth - x));
    const height = Math.max(0, Math.min(Math.round(c.height * factor), hostHeight - y));
    entry.visible = !!payload.visible && width > 0 && height > 0 && b.width > 0 && b.height > 0;
    entry.clip.setVisible(entry.visible);
    this.notifyVisibility(entry);
    if (!entry.visible){this.tools?.hide(entry.id);entry.widgetSlots?.release();return;}
    entry.clip.setBounds({ x, y, width, height });
    entry.view.setBounds({ x: Math.round(b.x * factor) - x, y: Math.round(b.y * factor) - y,
      width: Math.max(1, Math.min(5000, Math.round(b.width * factor))),
      height: Math.max(1, Math.min(8192, Math.round(b.height * factor))) });
    entry.view.webContents.setZoomFactor(factor);
    if (!entry.appearance && typeof payload.dark === 'boolean' && entry.dark !== payload.dark) {
      entry.dark = payload.dark;
      void entry.view.webContents.executeJavaScriptInIsolatedWorld(999, [{
        code: `document.documentElement.style.colorScheme = '${entry.dark ? 'dark' : 'light'}'`,
      }]).catch(() => {});
    }
    this.syncTools(entry);
  }

  forwardSpeechLevel(owner: WebContents, id: string, sample: AppearanceSpeechLevel) {
    const entry = this.entries.get(id);
    const state = entry?.appearance?.state;
    if (!state || !entry || entry.owner !== owner || entry.sample || !entry.runtimeVisible || !sample
      || entry.view.webContents.isDestroyed() || !canReadAppearanceSpeechLevel(state, sample)) return;
    entry.view.webContents.send('appearance-shell:speech-level', sample);
  }

  forwardRoomSession(owner: WebContents, id: string, reply: import('./room-session-types').RoomSessionReply) {
    const entry = this.entries.get(id), state = entry?.appearance?.state;
    if (!entry || entry.owner !== owner || entry.sample || !entry.runtimeVisible || !state?.scopeId
      || state.scopeId !== reply.scopeId || appearanceConversation(state).chatId !== reply.chatId
      || !state.room?.enabled || state.room.chatId !== reply.chatId || entry.view.webContents.isDestroyed()) return;
    entry.view.webContents.send('appearance-shell:room-session', reply);
  }

  forwardRuntimeResource(owner: WebContents, id: string, scopeId: string, raw: unknown) {
    const entry = this.entries.get(id);
    if (!scopeId || !entry || entry.owner !== owner || entry.sample || !entry.visible || !entry.host.isVisible() || entry.host.isMinimized()
      || entry.appearance?.state?.scopeId !== scopeId || entry.view.webContents.isDestroyed()) return;
    const event = parseRuntimeResourceEvent(raw);
    if (event) entry.view.webContents.send('appearance-shell:runtime-resource', { scopeId, event });
  }

  updateAppearanceState(owner: WebContents, id: string, state: AppearanceShellState): void {
    const entry = this.entries.get(id);
    if (!entry?.appearance || entry.owner !== owner || !state || !Array.isArray(state.chats)
        || !Array.isArray(state.sections)) return;
    // A previous preview can still be mounted while the applied shell starts up.
    if (!entry.appearance.applied && (state.widgets || state.widgetLibrary))
      state = { ...state, widgets: undefined, widgetLibrary: undefined };
    const resetLegacyNavigation = entry.appearance.state?.view === 'conversation'
      && state.view === 'home' && !entry.appearance.handlesNavigation;
    for (const [widgetId, p] of entry.widgetPlacements) {
      if (p.scopeId !== state.scopeId || !state.widgets?.some(widget => widget.id === widgetId)) {
        entry.widgetPlacements.delete(widgetId);
        entry.widgetSlots?.release(widgetId);
      }
    }
    const toolsChanged = JSON.stringify(entry.appearance.state?.tools) !== JSON.stringify(state.tools);
    if (entry.appearance.state?.tools?.scopeId !== state.tools?.scopeId) {
      entry.peer?.suspend();
      this.tools?.release(entry.id);
      entry.toolPlacements.clear();
    }
    if(entry.appearance.state?.scopeId!==state.scopeId||(!entry.appearance.state||appearanceConversation(entry.appearance.state).chatId!==appearanceConversation(state).chatId||appearanceConversation(entry.appearance.state).viewId!==appearanceConversation(state).viewId))this.cancelCustomTools(id);
    entry.appearance.state = state;
    if (toolsChanged) {
      this.tools?.reconcile(entry.id, state.tools);
      this.syncTools(entry);
    }
    for (const [requestId, pending] of entry.documentRequests) if (!canReadAppearanceRequest(state, pending.request))
      this.resolveAppearanceDocument(owner, id, requestId, null, pending.request.method==='service'?'runtime_scope_changed':pending.request.method === 'ai' ? 'ai_scope_changed' : pending.request.method === 'settings' ? 'settings_scope_changed' : 'attachment_scope_changed');
    for (const pending of entry.imageRequests.values()) {
      if (!this.imageScopeCurrent(entry, pending.request)) { pending.controller.abort(); pending.resolve(null); }
    }
    if (resetLegacyNavigation && !entry.view.webContents.isDestroyed()
        && !entry.view.webContents.isLoading()) {
      entry.view.webContents.reload();
      return;
    }
    if (!entry.view.webContents.isDestroyed() && !entry.view.webContents.isLoading())
      entry.view.webContents.send('appearance-shell:state', state);
  }

  widgetSlot(owner: WebContents, frame: string) {
    for (const entry of this.entries.values()) {
      if (entry.owner !== owner || !entry.visible) continue;
      const response = entry.widgetSlots?.open(frame);
      if (response) return response;
    }
  }

  private projectSurface<T extends string>(entry: Entry, placement: SurfacePlacement<T>, factor: number): SurfacePlacement<T> {
    const viewport = entry.view.getBounds(), clip = entry.clip.getBounds();
    const bounds = {
      x: viewport.x + placement.bounds.x * factor,
      y: viewport.y + placement.bounds.y * factor,
      width: placement.bounds.width * factor,
      height: placement.bounds.height * factor,
    };
    const x = Math.max(0, viewport.x + placement.clip.x * factor);
    const y = Math.max(0, viewport.y + placement.clip.y * factor);
    const right = Math.min(clip.width, viewport.x + (placement.clip.x + placement.clip.width) * factor);
    const bottom = Math.min(clip.height, viewport.y + (placement.clip.y + placement.clip.height) * factor);
    return {
      scopeId: placement.scopeId, id: placement.id, bounds,
      clip: { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) },
      visible: placement.visible && entry.visible && entry.host.isVisible() && !entry.host.isMinimized(),
    };
  }

  private syncWidget(entry: Entry, placement: SurfacePlacement) {
    if (!entry.visible) return;
    const factor = entry.owner.getZoomFactor();
    entry.widgetSlots ??= new ThemeWidgetSlots(entry.owner, entry.clip);
    entry.widgetSlots.place(this.projectSurface(entry, placement, factor), factor);
  }

  private syncTools(entry: Entry) {
    for (const p of entry.widgetPlacements.values()) this.syncWidget(entry, p);
    const state = entry.appearance?.state?.tools;
    if (!state || !this.tools) return;
    const factor = entry.owner.getZoomFactor();
    for (const [id, placement] of entry.toolPlacements) {
      if (!state.instances.some(instance => instance.id === id)) {
        entry.toolPlacements.delete(id);
        continue;
      }
      this.tools.place(entry.id, entry.view.webContents, entry.host, entry.clip, state,
        this.projectSurface(entry, placement, factor), factor);
    }
  }
  private notifyVisibility(entry:Entry,force=false){
    const visible=Boolean(entry.thumbnail || entry.inspection)||entry.visible&&entry.host.isVisible()&&!entry.host.isMinimized();
    if(!force&&entry.runtimeVisible===visible)return;entry.runtimeVisible=visible;
    if (!visible) { this.cancelCustomTools(entry.id); entry.peer?.suspend(); }
    if(visible)this.syncTools(entry);else this.tools?.hide(entry.id);
    if(!entry.view.webContents.isDestroyed())entry.view.webContents.send('appearance-shell:visibility',visible);
    if(entry.appearance&&!entry.view.webContents.isLoading())this.emit(entry,'ready',{visible});
  }

  inspectionView(owner: WebContents, id: string): import('./ui-inspection').InspectionSurface & { ready: () => boolean } {
    const entry = this.entries.get(id);
    if (!entry?.inspection || entry.owner !== owner) throw Error('ui_session_not_found');
    return { contents: entry.view.webContents, ready: () => Boolean(entry.ready),
      failure: () => entry.failureDetail, actions: () => entry.sampleActions ?? [],
      resize: async (width, height) => { entry.host.setContentSize(width, height); const bounds = { x: 0, y: 0, width, height };
        entry.clip.setBounds(bounds); entry.view.setBounds(bounds); },
      close: () => { this.remove(id); },
    };
  }
  /** Persist pixels only from the isolated gallery sample prepared for this profile. */
  async snapshotThumbnail(owner: WebContents, id: string, key: string, mode: 'light' | 'dark', project?: AppearanceProject): Promise<Buffer | null> {
    const entry = this.entries.get(id);
    if (!entry || !entry.thumbnail || !entry.sample || entry.owner !== owner || !entry.ready || !project
      || entry.thumbnail.key !== key || entry.thumbnail.mode !== mode
      || !isDeepStrictEqual(entry.thumbnail.project, project)) return null;
    const contents = entry.view.webContents;
    const current = () => this.entries.get(id) === entry && !owner.isDestroyed() && !contents.isDestroyed();
    if (!current()) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    try {
      return await Promise.race([
        (async () => {
          // Hidden gallery windows can suspend requestAnimationFrame even with throttling disabled.
          // Resolve local assets and flush layout, then let capturePage request a compositor frame.
          await contents.executeJavaScriptInIsolatedWorld(999, [{ code: 'Promise.all([document.fonts.ready, ...Array.from(document.images, image => image.decode().catch(() => {}))]).then(() => document.documentElement.offsetWidth)' }]);
          if (expired || !current()) return null;
          const image = await capturePreviewFrame(contents, () => !expired && current());
          if (!image || expired || !current()) return null;
          // Chromium encodes the compositor frame in the existing isolated sample.
          const png = image.resize({ width: Math.min(640, image.getSize().width) }).toDataURL();
          const encoded = await contents.executeJavaScriptInIsolatedWorld(999, [{ code: `(async () => {
            const frame = new Image();
            frame.src = ${JSON.stringify(png)};
            await frame.decode();
            const canvas = document.createElement('canvas');
            canvas.width = frame.naturalWidth;
            canvas.height = frame.naturalHeight;
            canvas.getContext('2d').drawImage(frame, 0, 0);
            return canvas.toDataURL('image/webp', 0.82);
          })()` }]);
          const prefix = 'data:image/webp;base64,';
          return !expired && current() && typeof encoded === 'string' && encoded.startsWith(prefix)
            ? Buffer.from(encoded.slice(prefix.length), 'base64') : null;
        })(),
        new Promise<null>(resolve => { timer = setTimeout(() => { expired = true; resolve(null); }, 4000); }),
      ]);
    } finally { clearTimeout(timer); }
  }

  /** Snapshot only the caller's own widget surface for its drag preview. */
  async snapshot(owner:WebContents,id:string):Promise<string|null>{
    const entry=this.entries.get(id);
    if(!entry||entry.owner!==owner||!entry.visible||entry.view.webContents.isDestroyed())return null;
    const scope=entry.appearance?.state?.scopeId;
    const image=await entry.view.webContents.capturePage();
    if(this.entries.get(id)!==entry||entry.owner!==owner||entry.appearance?.state?.scopeId!==scope||entry.view.webContents.isDestroyed())return null;
    return image.resize({width:Math.min(480,image.getSize().width)}).toDataURL();
  }
  /** A host reload keeps WebContents identity; remove orphaned theme/widget views explicitly. */
  stopOwner(owner: WebContents): void {
    for (const [id, entry] of this.entries) if (entry.owner === owner) this.remove(id, 'stopped');
  }
  stop(owner: WebContents, id: string): void {
    if (this.entries.get(id)?.owner === owner) this.remove(id, 'stopped');
  }

  resolveAppearanceImage(owner: WebContents, id: string, requestId: string, url: string | null): void {
    const entry = this.entries.get(id), pending = entry?.imageRequests.get(requestId);
    if (!entry || entry.owner !== owner || !pending) return;
    pending.resolve(typeof url === 'string' && (/^https?:\/\//i.test(url) && url.length <= 16384
      || (Boolean(pending.request.pendingId) || pending.request.messageId < 0) && /^data:image\/[a-z0-9.+-]+;base64,/i.test(url) && url.length <= 24 * 1024 * 1024)
      && this.imageScopeCurrent(entry, pending.request) ? url : null);
  }

  resolveAppearanceDocument(owner: WebContents, id: string, requestId: string, result: unknown, error?: string): void {
    const entry = this.entries.get(id), pending = entry?.documentRequests.get(requestId);
    if (!entry || entry.owner !== owner || !pending) return;
    clearTimeout(pending.timer); entry.documentRequests.delete(requestId);
    if(error&&['runtime_canceled','runtime_scope_changed','runtime_timeout','ai_canceled','ai_scope_changed','ai_timeout','settings_request_timeout','settings_request_canceled','settings_scope_changed'].includes(error)&&!entry.owner.isDestroyed())entry.owner.send('interactive-preview:appearance-cancel',{id,request:pending.request});
    if (!entry.appearance?.state || !canReadAppearanceRequest(entry.appearance.state, pending.request)) error = pending.request.method==='service'?'runtime_scope_changed':pending.request.method==='ai'?'ai_scope_changed':pending.request.method === 'settings' ? 'settings_scope_changed' : 'attachment_scope_changed';
    if (!error && JSON.stringify(result)?.length > 16 * 1024 * 1024) error = pending.request.method === 'settings' ? 'settings_result_too_large' : 'attachment_preview_too_large';
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.send('appearance-shell:result', {
      requestId, ...(error ? { error } : { result }),
    });
  }

  progressAppearanceDocument(owner:WebContents,id:string,requestId:string,event:ThemeAiEvent){
    const entry=this.entries.get(id),pending=entry?.documentRequests.get(requestId);
    if(!entry||entry.owner!==owner||(pending?.request.method!=='ai'&&pending?.request.method!=='settings')||!entry.appearance?.state||!canReadAppearanceRequest(entry.appearance.state,pending.request))return;
    if(!event||!['text','reasoning','status'].includes(event.type)||typeof event.text!=='string'||event.text.length>32768)return;
    if(pending.request.method==='ai' && event.type==='status' &&
      (event.text==='context.compacting'||event.text==='context.compacted')) pending.timer.refresh();
    if(!entry.view.webContents.isDestroyed())entry.view.webContents.send('appearance-shell:progress',{requestId,event});
  }

  private imageScopeCurrent(entry: Entry, request: AppearanceImageRequest): boolean {
    const state = entry.appearance?.state;
    return !!state && appearanceConversation(state).chatId === request.chatId && (request.pendingId
      ? Boolean(state.composer?.items.some(item => item.id === request.pendingId && item.kind === 'image'))
      : Boolean(state.messages.some(message => message.id === request.messageId && message.variantIndex === request.variantIndex)));
  }

  private async loadAppearanceImage(id: string, url: URL): Promise<Response> {
    const entry = this.entries.get(id), state = entry?.appearance?.state;
    const blocked = () => new Response('', { status: 404 });
    if (!entry || !state || entry.imageRequests.size >= 64) return blocked();
    const request: AppearanceImageRequest = { id, requestId: randomUUID(), chatId: Number(url.searchParams.get('chatId')),
      messageId: Number(url.searchParams.get('messageId')), variantIndex: Number(url.searchParams.get('variantIndex')),
      url: url.searchParams.get('url') ?? '', width: Number(url.searchParams.get('width')),
      ...(url.searchParams.has('pendingId') ? { pendingId: url.searchParams.get('pendingId')! } : {}) };
    if (!Number.isSafeInteger(request.chatId) || !Number.isSafeInteger(request.messageId) || (!request.pendingId && request.messageId === 0)
        || request.pendingId && (!/^[a-zA-Z0-9-]{1,100}$/.test(request.pendingId) || request.url !== 'pending:' + request.pendingId)
        || !Number.isSafeInteger(request.variantIndex) || request.variantIndex < 0 || !this.imageScopeCurrent(entry, request)
        || !request.url || request.url.length > 8192 || !Number.isSafeInteger(request.width)
        || request.width !== 0 && (request.width < 64 || request.width > 1600)) return blocked();
    const controller = new AbortController();
    let resolve!: (url: string | null) => void;
    const resolved = new Promise<string | null>(done => { resolve = done; });
    entry.imageRequests.set(request.requestId, { request, controller, resolve });
    const timeout = setTimeout(() => { controller.abort(); resolve(null); }, 20000);
    try {
      entry.owner.send('interactive-preview:appearance-image', request);
      const source = await resolved;
      if (!source || controller.signal.aborted || !this.imageScopeCurrent(entry, request)) return blocked();
      while (entry.imageLoads.size >= 4) await Promise.race(entry.imageLoads);
      if (controller.signal.aborted) return blocked();
      let release!: () => void;
      const loading = new Promise<void>(done => { release = done; });
      entry.imageLoads.add(loading);
      try {
        const embedded = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]*)$/i.exec(source);
        const response = embedded ? new Response(Buffer.from(embedded[2], 'base64'), { headers: { 'Content-Type': embedded[1] } })
          : await net.fetch(source, { signal: controller.signal, credentials: 'omit' });
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
        const limit = 16 * 1024 * 1024;
        if (!response.ok || !/^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(mime)
            || Number(response.headers.get('content-length')) > limit) { controller.abort(); return blocked(); }
        const reader = response.body?.getReader();
        if (!reader) return blocked();
        const chunks: Uint8Array[] = []; let size = 0;
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          size += value.byteLength;
          if (size > limit) { await reader.cancel(); return blocked(); }
          chunks.push(value);
        }
        if (!this.imageScopeCurrent(entry, request) || controller.signal.aborted) return blocked();
        return new Response(Buffer.concat(chunks), { headers: { 'Content-Type': mime, 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' } });
      } finally { release(); entry.imageLoads.delete(loading); }
    } catch { return blocked(); }
    finally { clearTimeout(timeout); entry.imageRequests.delete(request.requestId); }
  }

  destroy(): void { for (const id of [...this.entries.keys()]) this.remove(id); }

  private emit(entry: Entry, phase: InteractiveStatus['phase'], detail: Pick<InteractiveStatus, 'contentHeight' | 'escape' | 'reset' | 'confirmations' | 'visible'|'hovered'|'reason'|'detail'|'stack'> = {}): void {
    if (!entry.owner.isDestroyed()) entry.owner.send('interactive-preview:status', {
      id: entry.id, phase:phase==='ready'&&entry.appearance&&!entry.ready?'loading':phase,
      // A load-time visibility event may not reach the owner. Ready must carry a complete snapshot.
      ...(entry.appearance ? { confirmations: Boolean(entry.appearance.handlesConfirmations),visible:phase==='failed'||phase==='stopped'?false:Boolean(entry.runtimeVisible) } : {}), ...detail,
    } satisfies InteractiveStatus);
  }

  private remove(id: string, phase?: InteractiveStatus['phase'], crash = false,reason?:InteractiveStatus['reason']): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    entry.peer?.dispose();
    this.customTools.delete(id);
    for(const [requestId,pending] of this.customCalls)if(pending.entryId===id){clearTimeout(pending.timer);pending.reject(Error('theme_tool_unavailable'));this.customCalls.delete(requestId);}
    this.tools?.release(id);
    entry.widgetSlots?.release();
    for (const pending of entry.imageRequests.values()) { pending.controller.abort(); pending.resolve(null); }
    for (const pending of entry.documentRequests.values()) {
      clearTimeout(pending.timer);
      if (!entry.owner.isDestroyed()) entry.owner.send('interactive-preview:appearance-cancel',{id,request:pending.request});
    }
    clearInterval(entry.timer); clearTimeout(entry.deadline);
    entry.cleanup();
    if (phase) this.emit(entry, phase,{reason,detail:entry.failureDetail,stack:entry.failureStack});
    if (!entry.host.isDestroyed()) entry.host.contentView.removeChildView(entry.clip);
    if ((entry.thumbnail || entry.inspection) && !entry.host.isDestroyed()) entry.host.destroy();
    const contents = entry.view.webContents;
    const isolated = entry.isolated;
    if (!contents.isDestroyed()) {
      if (crash) contents.forcefullyCrashRenderer();
      contents.close({ waitForBeforeUnload: false });
    }
    isolated.protocol.unhandle(INTERACTIVE_SCHEME);
    isolated.removeAllListeners('will-download');
    void isolated.clearStorageData().catch(() => {});
    void isolated.clearCache().catch(() => {});
    void isolated.closeAllConnections().catch(() => {});
  }
}
