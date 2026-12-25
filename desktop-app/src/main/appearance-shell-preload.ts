/// <reference lib="dom" />
import type { RuntimeResourceEvent } from './runtime-services-types';
import type {ThemeToolPlacement} from './tool-surfaces-types';
import { contextBridge, ipcRenderer } from 'electron';
import type { AppearanceVoiceAction, AppearanceSpeechLevel, AppearanceShellState, AppearanceShellAction, AppearanceDocumentRequest, AppearanceBridgeRequest } from './appearance-shell-types';
import type { ThemeStorageRequest, ThemeStorageSnapshot } from './theme-storage-types';
import type {ThemeAiEvent,ThemeTextAgentOptions,ThemeImageOptions,ThemeAgentResult,ThemeGeneratedImage} from './theme-ai-types';
// Sandboxed preloads cannot require local modules; keep in sync with theme-ai-types.
const THEME_AI_TIMEOUT_MS = 600000;

const storageListeners = new Set<(snapshot: ThemeStorageSnapshot) => void>();
let storageSequence = 0;
const storageRequests = new Map<string, { resolve: (snapshot: ThemeStorageSnapshot) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
ipcRenderer.on('appearance-shell:storage-changed', (_event, snapshot: ThemeStorageSnapshot) => {
  for (const listener of storageListeners) { try { listener(snapshot); } catch {} }
});
ipcRenderer.on('appearance-shell:storage-result', (_event, reply: { requestId: string; snapshot?: ThemeStorageSnapshot; error?: string }) => {
  const pending = storageRequests.get(reply.requestId); if (!pending) return;
  storageRequests.delete(reply.requestId); clearTimeout(pending.timer);
  if (reply.error || !reply.snapshot) pending.reject(new Error(reply.error || 'theme_storage_read_failed'));
  else {
    for (const listener of storageListeners) { try { listener(reply.snapshot); } catch {} }
    pending.resolve(reply.snapshot);
  }
});
const requestThemeStorage = (request: ThemeStorageRequest): Promise<ThemeStorageSnapshot> => new Promise((resolve, reject) => {
  if (storageRequests.size >= 16) { reject(new Error('theme_storage_busy')); return; }
  const requestId = 'storage-' + ++storageSequence;
  const timer = setTimeout(() => { storageRequests.delete(requestId); reject(new Error('theme_storage_timeout')); }, 15000);
  storageRequests.set(requestId, { resolve, reject, timer });
  ipcRenderer.send('appearance-shell:storage', { requestId, request });
});

// This preload exposes only the appearance navigator contract in its isolated renderer.
let toolHandler:((name:string,args:any,context:any)=>unknown)|undefined;
let toolRegistration:string|undefined;
const toolCalls=new Map<string,AbortController>();
ipcRenderer.on('appearance-shell:custom-tool-cancel',(_event,id:string)=>{toolCalls.get(id)?.abort();toolCalls.delete(id);void toolHandler?.('',{},{id,cancelled:true});});
ipcRenderer.on('appearance-shell:custom-tool-call',async(_event,call:any)=>{
 const controller=new AbortController();toolCalls.set(call.id,controller);
 try {
  if(!toolHandler||call.registrationId!==toolRegistration)throw Error('theme_tool_unavailable');
  const result=await toolHandler(call.name,call.args,{chatId:call.chatId,id:call.id});
  if(!controller.signal.aborted)ipcRenderer.send('appearance-shell:custom-tool-result',{id:call.id,result:result??null});
 }catch(error:any){if(!controller.signal.aborted)ipcRenderer.send('appearance-shell:custom-tool-result',{id:call.id,error:String(error?.message||'theme_tool_failed').slice(0,500)});}
 finally{toolCalls.delete(call.id);}
});
let state: AppearanceShellState | undefined;
const conversation=(value:AppearanceShellState|undefined=state)=>value?.conversation??{viewId:'main',chatId:value?.activeChatId??null};
let runtimeReady=false;
const reportReady=()=>{if(runtimeReady)return;runtimeReady=true;ipcRenderer.send('appearance-shell:ready');};
let runtimeVisible=false;
const environmentListeners=new Set<(value:unknown)=>void>();
const environment=()=>({visible:runtimeVisible,scopeId:state?.scopeId,preferences:state?.themeEffects,audio:state?.themeAudio});
let environmentKey='';
const notifyEnvironment=()=>{const value=environment(),key=JSON.stringify(value);if(key===environmentKey)return;environmentKey=key;for(const listener of environmentListeners)try{listener(value);}catch{}};
ipcRenderer.on('appearance-shell:visibility',(_event,value:boolean)=>{runtimeVisible=value===true;notifyEnvironment();});
let assetNames:Set<string>|undefined;
const assetSource=(name:string)=>{
  if(typeof name!=='string'||!name.startsWith('assets/')||!name.split('/').every(part=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)))return '';
  if(!assetNames){try{assetNames=new Set(JSON.parse(document.getElementById('theme-assets')?.textContent||'[]'));}catch{return '';}}
  return assetNames.has(name)?new URL('/_asset/'+name,location.href).href:'';
};
type LocalAsset = { name: string; size: number; url: string };
type LocalAssets = Record<string, LocalAsset> | null;
let localAssets: LocalAssets | undefined = typeof ipcRenderer.invoke === 'function' ? undefined : null;
const assetListeners = new Set<(files: LocalAssets) => void>();
ipcRenderer.on('appearance-shell:local-assets', (_event, files: LocalAssets) => {
  localAssets = files;
  for (const listener of assetListeners) { try { listener(files); } catch {} }
});
const subscribeLocalAssets = (listener: (files: LocalAssets) => void) => {
  if (localAssets !== undefined) listener(localAssets);
  assetListeners.add(listener);
  return () => { assetListeners.delete(listener); };
};
const changeLocalAsset = async (key: string, operation: 'glb' | 'image' | 'hdr' | 'remove'): Promise<boolean> => {
  if (!localAssets || !runtimeVisible) throw Error('asset_unavailable');
  if (!navigator.userActivation.isActive) throw Error('asset_gesture_required');
  const result = await ipcRenderer.invoke('appearance-shell:local-asset', key, operation);
  if (result.error) throw Error(result.error);
  return result.changed;
};
let pasteEpoch = 0;
let pasteBusy = false;
let currentPaste: { event: ClipboardEvent; files: File[]; epoch: number; claimed: boolean } | undefined;
const listeners = new Set<(state: AppearanceShellState) => void>();
let confirmationSubscribers = 0;
let notificationSubscribers = 0;
let speechLevel: AppearanceSpeechLevel | undefined;
const speechLevelListeners = new Set<() => void>();
function ownsSpeechLevel(sample: AppearanceSpeechLevel) {
  const { viewId, chatId } = conversation();
  return Boolean(state?.scopeId && state.scopeId === sample.scopeId && viewId === sample.viewId && chatId === sample.chatId
    && state.speech?.status === 'playing' && state.speech.messageId === sample.messageId
    && Number.isFinite(sample.level) && sample.level >= 0 && sample.level <= 1);
}
ipcRenderer.on('appearance-shell:speech-level', (_event, sample: AppearanceSpeechLevel) => {
  if (!sample || !ownsSpeechLevel(sample) || speechLevel?.level === sample.level) return;
  speechLevel = sample;
  speechLevelListeners.forEach(listener => listener());
});
let navigationSubscribers = 0;
let documentSequence = 0;
const resourceListeners = new Set<(notice: RuntimeResourceEvent) => void>();
ipcRenderer.on('appearance-shell:runtime-resource', (_event, notice: { scopeId: string; event: RuntimeResourceEvent }) => {
  if (!state?.scopeId || notice?.scopeId !== state.scopeId) return;
  for (const listener of [...resourceListeners]) listener(notice.event);
});
const documentRequests = new Map<string, { request: AppearanceBridgeRequest; resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout>; onProgress?:(event:ThemeAiEvent)=>void }>();
ipcRenderer.on('appearance-shell:progress',(_event,reply:{requestId:string;event:ThemeAiEvent})=>{
  const pending=documentRequests.get(reply.requestId);if(pending?.request.method==='ai'||pending?.request.method==='settings')try{pending.onProgress?.(reply.event);}catch{}
});
function cancelSettingsRequest(requestId:string){
  const pending=documentRequests.get(requestId);if(pending?.request.method!=='settings')return false;
  documentRequests.delete(requestId);clearTimeout(pending.timer);
  ipcRenderer.send('appearance-shell:cancel-request',requestId);
  pending.reject(new Error('settings_request_canceled'));return true;
}
function cancelServiceRequest(requestId:string){
  const pending=documentRequests.get(requestId);if(pending?.request.method!=='service')return false;
  documentRequests.delete(requestId);clearTimeout(pending.timer);ipcRenderer.send('appearance-shell:cancel-request',requestId);pending.reject(new Error('runtime_canceled'));return true;
}
function serviceRequest(operation:string,params:object={},key?:string,context?:import('./runtime-services-types').RuntimeServiceContext):Promise<any>{
  if(!state?.scopeId||documentRequests.size>=4)return Promise.reject(new Error('runtime_unavailable'));
  if(context!==undefined&&context!=='account'&&context!=='chat')return Promise.reject(new Error('runtime_bad_params'));
  if(context==='account'&&!state.widget)return Promise.reject(new Error('runtime_unavailable'));
  const resolvedContext = context ?? (state.widget ? 'account' : undefined);
  if(resolvedContext==='chat'&&conversation().chatId==null)return Promise.reject(new Error('runtime_chat_scope_unavailable'));
  if(typeof operation!=='string'||!/^[a-zA-Z0-9_.-]{1,128}$/.test(operation))return Promise.reject(new Error('runtime_bad_params'));
  const requestId=key??'service-'+ ++documentSequence;
  if(typeof requestId!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(requestId)||documentRequests.has(requestId))return Promise.reject(new Error('runtime_bad_params'));
  let checked;try{const encoded=JSON.stringify(params);if(encoded.length>65536)throw Error();checked=JSON.parse(encoded);if(!checked||typeof checked!=='object'||Array.isArray(checked))throw Error();}catch{return Promise.reject(new Error('runtime_bad_params'));}
  const request={method:'service' as const,operation:operation as import('./runtime-services-types').RuntimeOperation,params:checked,scopeId:state.scopeId,requestId,...(resolvedContext===undefined?{}:{context:resolvedContext})};
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{documentRequests.delete(requestId);ipcRenderer.send('appearance-shell:cancel-request',requestId);reject(new Error('runtime_timeout'));},600000);documentRequests.set(requestId,{request,resolve,reject,timer});ipcRenderer.send('appearance-shell:request',request);});
}
function cancelAiRequest(requestId:string){
  const pending=documentRequests.get(requestId);if(pending?.request.method!=='ai')return false;
  documentRequests.delete(requestId);clearTimeout(pending.timer);ipcRenderer.send('appearance-shell:cancel-request',requestId);pending.reject(new Error('ai_canceled'));return true;
}
function aiRequest(operation:'agentSession'|'runAgent'|'generateImage'|'runDecision',params:object,onProgress?: (event:ThemeAiEvent)=>void,key?:string):Promise<any>{
  if(!state?.scopeId||documentRequests.size>=4)return Promise.reject(new Error('ai_unavailable'));
  const requestId=key??'ai-'+ ++documentSequence;
  if(typeof requestId!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(requestId)||documentRequests.has(requestId))return Promise.reject(new Error('ai_invalid_request'));
  let checked:Record<string,unknown>;try{const text=JSON.stringify(params);if(text.length>2*1024*1024)throw Error();checked=JSON.parse(text);}catch{return Promise.reject(new Error('ai_invalid_request'));}
  const request={method:'ai' as const,operation,params:checked,requestId,scopeId:state.scopeId};
  return new Promise((resolve,reject)=>{
    const expire = () => {
      documentRequests.delete(requestId);
      ipcRenderer.send('appearance-shell:cancel-request',requestId);
      reject(new Error('ai_timeout'));
    };
    const pending = {
      request, resolve, reject, timer: setTimeout(expire, THEME_AI_TIMEOUT_MS),
      onProgress(event: ThemeAiEvent) {
        if (event.type === 'status' && (event.text === 'context.compacting' || event.text === 'context.compacted')) {
          clearTimeout(pending.timer);
          pending.timer = setTimeout(expire, THEME_AI_TIMEOUT_MS);
        }
        onProgress?.(event);
      },
    };
    documentRequests.set(requestId,pending);
    ipcRenderer.send('appearance-shell:request',request);
  });
}
ipcRenderer.on('appearance-shell:result', (_event, reply: { requestId: string; result?: unknown; error?: string }) => {
  const pending = documentRequests.get(reply.requestId); if (!pending) return;
  clearTimeout(pending.timer); documentRequests.delete(reply.requestId);
  if (reply.error) pending.reject(new Error(reply.error)); else pending.resolve(reply.result);
});
ipcRenderer.on('appearance-shell:state', (_event, next: AppearanceShellState) => {
  const before = conversation(state), after = conversation(next);
  const surfaceChanged = Boolean(state?.widget) !== Boolean(next.widget);
  if (state?.tools?.scopeId !== next.tools?.scopeId
    || (next.widget && (before.chatId !== after.chatId || before.viewId !== after.viewId))) {
    toolStatuses.clear();
    toolStatusListeners.forEach(listener => listener());
  }
  for(const id of toolStatuses.keys())if(!next.tools?.instances.some(item=>item.id===id&&item.presentation==='theme')){toolStatuses.delete(id);toolStatusListeners.forEach(listener=>listener());}
  if (conversation(next).chatId !== conversation().chatId) { pasteEpoch++; currentPaste = undefined; }
  state = next;
  if (speechLevel && !ownsSpeechLevel(speechLevel)) {
    speechLevel = undefined;
    speechLevelListeners.forEach(listener => listener());
  }
  notifyEnvironment();
  for (const [id, pending] of documentRequests) {
    const request = pending.request;
    if (request.method === 'service') {
      const conversationChanged = before.chatId !== after.chatId || before.viewId !== after.viewId;
      if (surfaceChanged || request.scopeId !== next.scopeId || (request.context !== 'account' && conversationChanged)) {
        clearTimeout(pending.timer);
        documentRequests.delete(id);
        ipcRenderer.send('appearance-shell:cancel-request', id);
        pending.reject(new Error('runtime_scope_changed'));
      }
      continue;
    }
    if(request.method==='ai'){
      if(request.scopeId!==next.scopeId){clearTimeout(pending.timer);documentRequests.delete(id);ipcRenderer.send('appearance-shell:cancel-request',id);pending.reject(new Error('ai_scope_changed'));}
      continue;
    }
    if (request.method === 'settings') {
      const editor=next.settings?.editors?.[request.sectionId]??next.settings?.editor;
      if (editor?.id !== request.editorId || editor.sectionId !== request.sectionId) {
        clearTimeout(pending.timer); documentRequests.delete(id); pending.reject(new Error('settings_scope_changed'));
      }
      continue;
    }
    const file = next.messages.find(message => message.id === request.messageId && message.variantIndex === request.variantIndex)?.attachments?.[request.index];
    if (conversation(next).chatId !== request.chatId || file?.url !== request.url) {
      clearTimeout(pending.timer); documentRequests.delete(id); pending.reject(new Error('attachment_scope_changed'));
    }
  }
  for (const listener of listeners) {
    try {
      listener(next);
    } catch (error) {
      console.error('Appearance shell update failed', error);
    }
  }
});
const send = (action: unknown) => ipcRenderer.send('appearance-shell:action', action);
const chatMenuAction = (id: number, action: string, extra: Record<string, unknown> = {}) => {
  const chat = state?.chats.find(chat => chat.id === id);
  if (!navigator.userActivation.isActive || state?.library?.busy || !chat?.actions?.includes(action as any)) return false;
  if (action === 'move' && extra.folderId !== null && !state?.folders.some(folder => folder.id === extra.folderId)) return false;
  if ((action === 'delete' || action === 'leave') && extra.confirmed !== true) return false;
  send({ type: 'chatMenuAction', id, action, ...extra }); return true;
};
const folderMenuAction = (id: number | null, action: string, extra: Record<string, unknown> = {}) => {
  if (!navigator.userActivation.isActive || state?.library?.busy) return false;
  if (action === 'create' ? !state?.library?.canCreateFolder
      : !state?.folders.find(folder => folder.id === id)?.actions?.includes(action as any)) return false;
  if (action === 'delete' && extra.confirmed !== true) return false;
  send({ type: 'folderMenuAction', id, action, ...extra }); return true;
};
const messageAction = (messageId: number, action: string, extra: Record<string, unknown> = {}) => {
  if (!navigator.userActivation.isActive) return false;
  const message = state?.messages.find(message => message.id === messageId);
  if (!message?.actions.includes(action as any)) return false;
  send({ type: 'messageAction', chatId: conversation().chatId, messageId, variantIndex: message.variantIndex, action, ...extra });
  return true;
};
const speechAction = (action: string) => {
  if (!navigator.userActivation.isActive || !state?.speech?.messageId || state.speech.canControl === false) return false;
  if (action === 'pause' && state.speech.status === 'paused') return false;
  if (action === 'resume' && state.speech.status !== 'paused') return false;
  send({ type: 'speechAction', chatId: conversation().chatId, action });
  return true;
};
const voiceAction = (action: AppearanceVoiceAction['action']) => {
  const voice = state?.voice;
  if (!navigator.userActivation.isActive || !conversation().chatId || !voice) return false;
  const call = voice.call;
  const allowed = call && call.status !== 'idle'
    ? action === 'endCall' || action === (call.muted ? 'unmuteCall' : 'muteCall')
    : !pasteBusy && (
      (action === 'startCall' && call?.canStart && voice.status === 'idle') ||
      (action === 'start' && voice.canStart) ||
      (action === 'stop' && voice.status === 'recording') ||
      (action === 'cancel' && voice.status !== 'idle')
    );
  if (!allowed) return false;
  send({ type: 'voiceAction', chatId: conversation().chatId, action }); return true;
};
const contentAction = (messageId: number, action: string, extra: Record<string, unknown>) => {
  const message = state?.messages.find(message => message.id === messageId);
  if (!navigator.userActivation.isActive || !message) return false;
  send({ type: 'contentAction', chatId: conversation().chatId, messageId, variantIndex: message.variantIndex, action, ...extra });
  return true;
};
const imageSource = (messageId: number, source: string, width: number) => {
  const message = state?.messages.find(message => message.id === messageId);
  if (!message || !conversation().chatId || typeof source !== 'string' || !source || source.length > 8192) return '';
  const url = new URL('/_image', location.href);
  url.search = new URLSearchParams({ chatId: String(conversation().chatId), messageId: String(messageId), variantIndex: String(message.variantIndex),
    url: source, width: String(width) }).toString();
  return url.href;
};
const composerAction = (action: 'choose' | 'remove' | 'clear', id?: string) => {
  if (!navigator.userActivation.isActive || !state || !conversation().chatId || state.sending || state.composer?.busy || pasteBusy) return false;
  if (action === 'choose' ? !state.canSend : action === 'clear' ? !state.composer?.items.length : !state.composer?.items.some(item => item.id === id)) return false;
  send({ type: 'composerAction', chatId: conversation().chatId, action, ...(id ? { id } : {}) }); return true;
};
// Capture files in the isolated world. Do not expose arbitrary clipboard reads, paths or File objects.
window.addEventListener('paste', event => {
  if (!event.isTrusted) return;
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) return;
  const paste = { event, files, epoch: pasteEpoch, claimed: false };
  currentPaste = paste;
  // A microtask can run between DOM listeners; keep the event until dispatch has finished.
  setTimeout(() => { if (currentPaste === paste) currentPaste = undefined; }, 0);
}, true);
const attachPastedFiles = () => {
  const paste = currentPaste;
  if (!paste || !paste.event.eventPhase || paste.claimed || paste.epoch !== pasteEpoch || pasteBusy
      || !state || !conversation().chatId || !state.canSend || state.sending || state.composer?.busy) return false;
  paste.claimed = true; pasteBusy = true;
  const chatId = conversation().chatId;
  // Bound the transport, matching the existing raw-image ceiling. Oversized/unreadable files
  // travel as failed reads so the usual composer error is visible instead of a silent failure.
  void (async () => {
    const files = [];
    let total = 0;
    for (const file of paste.files.slice(0, 256)) {
      if (paste.epoch !== pasteEpoch || conversation().chatId !== chatId) return;
      let bytes: ArrayBuffer | null = null;
      if (file.size <= 50 * 1024 * 1024 - total) {
        total += file.size;
        try { bytes = await file.arrayBuffer(); } catch { /* Report through the shared preparation flow. */ }
      }
      files.push({ name: file.name, type: file.type, bytes });
    }
    if (paste.epoch === pasteEpoch && conversation().chatId === chatId)
      ipcRenderer.send('appearance-shell:paste', { chatId, files });
  })().finally(() => { pasteBusy = false; });
  return true;
};
const documentRequest = (method: AppearanceDocumentRequest['method'], messageId: number, index: number, page?: number, width?: number) => {
  const chatId=conversation().chatId;
  const message = state?.messages.find(message => message.id === messageId), file = message?.attachments?.[index];
  if (!chatId || !message || !file?.url || messageId <= 0 || !Number.isSafeInteger(index) || index < 0 || documentRequests.size >= 4)
    return Promise.reject(new Error('attachment_request_unavailable'));
  const request: AppearanceDocumentRequest = { requestId: String(++documentSequence), method, chatId,
    messageId, variantIndex: message.variantIndex, index, url: file.url, ...(method === 'renderAttachmentPage' ? { page, width } : {}) };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { documentRequests.delete(request.requestId); reject(new Error('attachment_request_timeout')); }, 30000);
    documentRequests.set(request.requestId, { request, resolve, reject, timer }); ipcRenderer.send('appearance-shell:request', request);
  });
};
const settingsAction = (action: 'open'|'openSession' | 'edit' | 'save' | 'discard' | 'reload' | 'run' | 'cancelRequests', sectionId: string, fieldId?: string, value?: unknown) => {
  const settings = state?.settings, editor = action==='open'?settings?.editor:settings?.editors?.[sectionId]??settings?.editor;
  if (!settings?.sections.some(section => section.id === sectionId && section.mode !== 'native')) return false;
  if (action === 'open') {
    if (editor?.busy || editor?.dirty && editor.sectionId !== sectionId) return false;
    send({ type: 'settingsAction', action, sectionId }); return true;
  }
  if(action==='openSession'){send({type:'settingsAction',action,sectionId});return true;}
  if (!editor || editor.sectionId !== sectionId || action!=='cancelRequests'&&(editor.busy || editor.loading)) return false;
  if (action === 'save' && (!navigator.userActivation.isActive || !editor.dirty || editor.fields.some(field => field.error))) return false;
  if (action === 'run' && (!navigator.userActivation.isActive || !editor.actions?.some(command => command.id === fieldId && !command.disabled))) return false;
  if (action === 'reload' && editor.dirty) return false;
  if (action === 'cancelRequests') for (const [id, pending] of documentRequests) {
    if (pending.request.method === 'settings' && pending.request.editorId === editor.id) {
      clearTimeout(pending.timer); documentRequests.delete(id); pending.reject(new Error('settings_request_canceled'));
    }
  }
  if (action === 'edit' && (!editor.fields.some(field => field.id === fieldId) || !(typeof value === 'boolean'
      || typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && value.length <= 500))) return false;
  send({ type: 'settingsAction', action, sectionId, editorId: editor.id, ...(action === 'edit' ? { fieldId, value } : action === 'run' ? { actionId: fieldId } : {}) }); return true;
};
type ToolStatus = { id: string; ready: boolean; error?: string };
const toolStatuses = new Map<string, ToolStatus>(),
  toolStatusListeners = new Set<() => void>();
ipcRenderer.on(
  'appearance-shell:tool-status',
  (_event, value: { toolId: string; ready: boolean; error?: string }) => {
    if (!state?.tools?.instances.some((item) => item.id === value.toolId)) return;
    toolStatuses.set(value.toolId, { id: value.toolId, ready: value.ready, error: value.error });
    toolStatusListeners.forEach((listener) => listener());
  },
);
const toolAction = (
  action: 'open' | 'close' | 'minimize' | 'restore' | 'focus',
  id: string,
  presentation?: 'theme' | 'native' | 'external',
) => {
  if (!navigator.userActivation.isActive || !state?.tools) return false;
  const tool = state.tools.catalog.find((tool) => tool.id === id);
  if (
    action === 'open'
      ? !tool?.available || (presentation === 'theme' && !tool.embedded)
      : !state.tools.instances.some(
          (item) => item.id === id && (action !== 'minimize' || item.presentation === 'theme'),
        )
  )
    return false;
  send({
    type: 'toolAction',
    action,
    ...(action === 'open' ? { toolId: id, ...(presentation ? { presentation } : {}) } : { id }),
  } as AppearanceShellAction);
  return true;
};

// Adding a persistent instance requires its own click or keyboard activation.
let widgetGesture = false;
function armWidgetAction(event: Event) {
  if (!event.isTrusted || !state?.widgetLibrary) return;
  if (event instanceof KeyboardEvent && (event.repeat || !['Enter', ' '].includes(event.key))) return;
  widgetGesture = true;
  setTimeout(() => { widgetGesture = false; }, 0);
}
window.addEventListener('click', armWidgetAction, true);
window.addEventListener('keydown', armWidgetAction, true);
function widgetAction(scopeId: string, projectId: string, action: 'add' | 'preview') {
  if (!widgetGesture || !navigator.userActivation.isActive || !runtimeVisible ||
      !scopeId || state?.scopeId !== scopeId || !state.widgetLibrary || state.widgetLibrary.adding) return false;
  const item = state.widgetLibrary.projects.find(project => project.id === projectId);
  if (!item || item.unavailable || (action === 'add' ? !item.installed : item.installed && !item.pending)) return false;
  widgetGesture = false;
  send({ type: 'widgetAction', scopeId, projectId, action });
  return true;
}

const sessionListeners = new Set<(reply: import('./room-session-types').RoomSessionReply) => void>();
ipcRenderer.on('appearance-shell:room-session', (_event, reply: import('./room-session-types').RoomSessionReply) => {
  if (!runtimeVisible || state?.scopeId !== reply.scopeId || conversation().chatId !== reply.chatId) return;
  for (const listener of sessionListeners) { try { listener(reply); } catch {} }
});
contextBridge.exposeInMainWorld('chatter', {
  roomSession: (command: import('./room-session-types').RoomSessionCommand) => {
    if (command.action !== 'leave' && (!runtimeVisible || state?.scopeId !== command.scopeId
      || conversation().chatId !== command.chatId || !state?.room?.enabled)) return false;
    ipcRenderer.send('appearance-shell:room-session', command);
    return true;
  },
  subscribeRoomSession: (listener: (reply: import('./room-session-types').RoomSessionReply) => void) => {
    sessionListeners.add(listener);
    return () => { sessionListeners.delete(listener); };
  },
  addWidget: (scopeId: string, projectId: string) => widgetAction(scopeId, projectId, 'add'),
  previewWidget: (scopeId: string, projectId: string) => widgetAction(scopeId, projectId, 'preview'),
  notificationAction:(id:string,revision:number,action:'dismiss'|'action'|'cancel')=>{
    const notifications=state?.notifications,item=notifications?.items.find(n=>n.id===id&&n.revision===revision);
    if(!item||!notifications||!['dismiss','action','cancel'].includes(action))return false;
    if(action==='dismiss'?!item.dismissible:!navigator.userActivation.isActive||!item.actions.some(a=>a.id===action))return false;
    send({type:'notificationAction',scopeId:notifications.scopeId,id,revision,action});return true;
  },
  placeWidgetSurface:(placement:import('./tool-surfaces-types').SurfacePlacement)=>{
    if(!state?.scopeId || placement.scopeId!==state.scopeId ||
      !state.widgets?.some(item=>item.id===placement.id)) return false;
    ipcRenderer.send('appearance-shell:widget-place',placement);
    return true;
  },
  getToolsState:()=>state?.tools,
  openTool:(id:string,options?:{presentation?:'theme'|'native'|'external'})=>toolAction('open',id,options?.presentation),
  closeTool:(id:string)=>toolAction('close',id),minimizeTool:(id:string)=>toolAction('minimize',id),restoreTool:(id:string)=>toolAction('restore',id),focusTool:(id:string)=>toolAction('focus',id),
  getToolSurface:(id:string)=>toolStatuses.get(id),
  subscribeToolSurfaces:(listener:()=>void)=>{toolStatusListeners.add(listener);return()=>{toolStatusListeners.delete(listener);};},
  placeToolSurface:(placement:ThemeToolPlacement)=>{
   if(placement.scopeId!==state?.tools?.scopeId||!state?.tools?.instances.some(item=>item.id===placement.id&&item.presentation==='theme'))return false;
   ipcRenderer.send('appearance-shell:tool-place',placement);return true;
  },
  agentSession:(params:import('./theme-ai-types').ThemeSessionOperation)=>aiRequest('agentSession',params),
  runAgent:(params:ThemeTextAgentOptions,onProgress?:(event:ThemeAiEvent)=>void,key?:string):Promise<ThemeAgentResult>=>aiRequest('runAgent',params,onProgress,key),
  generateImage:(params:ThemeImageOptions,onProgress?:(event:ThemeAiEvent)=>void,key?:string):Promise<ThemeGeneratedImage>=>aiRequest('generateImage',params,onProgress,key),
  runDecision:(params:import('./theme-ai-types').ThemeDecisionOptions,onProgress?:(event:ThemeAiEvent)=>void,key?:string):Promise<import('./theme-ai-types').ThemeDecisionResult>=>aiRequest('runDecision',params,onProgress,key),
  cancelAiRequest,
  callService:serviceRequest,cancelServiceRequest,
  subscribeRuntimeResources: (listener: (event: RuntimeResourceEvent) => void) => {
    resourceListeners.add(listener);
    return () => { resourceListeners.delete(listener); };
  },
  tools:{list:(context?:import('./runtime-services-types').RuntimeServiceContext)=>serviceRequest('tools.list',{},undefined,context),call:serviceRequest,cancel:cancelServiceRequest},
  assetSource, subscribeLocalAssets, changeLocalAsset,
  getThemeEnvironment:environment,
  subscribeThemeEnvironment:(listener:(value:unknown)=>void)=>{environmentListeners.add(listener);listener(environment());return()=>{environmentListeners.delete(listener);};},
  sendChannel: (message: unknown) => ipcRenderer.send('appearance-shell:channel', message),
  listenChannel: (listener: (message: unknown) => void) => {
    ipcRenderer.on('appearance-shell:channel', (_, message) => listener(message));
  },
  registerTools:(definitions:unknown,handler:(name:string,args:any,context:any)=>unknown)=>{
    const registrationId=crypto.randomUUID();toolRegistration=registrationId;toolHandler=handler;
    ipcRenderer.send('appearance-shell:custom-tools',{registrationId,definitions});
    return ()=>{if(toolRegistration!==registrationId)return;toolRegistration=undefined;toolHandler=undefined;
      for(const call of toolCalls.values())call.abort();toolCalls.clear();
      ipcRenderer.send('appearance-shell:custom-tools',{registrationId,definitions:[]});};
  },
  requestThemeStorage,
  subscribeThemeStorage: (listener: (snapshot: ThemeStorageSnapshot) => void) => { storageListeners.add(listener); return () => { storageListeners.delete(listener); }; },
  setThemeEffectsPreferences:(patch:unknown)=>{if(!navigator.userActivation.isActive||!state?.themeEffects)return false;send({type:'themePreferences',patch});return true;},
  themeAudio:(action:string,options:Record<string,unknown>={})=>{
    if(!state?.themeEffects||!['sound','tone','musicPlay','musicPause','musicResume','musicStop','soundsStop'].includes(action))return false;
    if(['musicPlay','musicResume'].includes(action)&&!navigator.userActivation.isActive)return false;
    send({...options,type:'themeAudio',action});return true;
  },
  requestSettings: (sectionId: string, operation: string, params: Record<string, unknown> = {}, onProgress?:(event:ThemeAiEvent)=>void, key?:string) => {
    const editor = state?.settings?.editors?.[sectionId]??state?.settings?.editor, descriptor = editor?.requests?.find(item => item.id === operation);
    const createsUnselectedPrompt = sectionId === 'prompt' && operation === 'createPrompt' && params?.select === false;
    if (!editor || editor.sectionId !== sectionId || editor.loading || editor.busy || !descriptor || documentRequests.size >= 4
        || descriptor.requiresGesture && !createsUnselectedPrompt && !navigator.userActivation.isActive || descriptor.requiresConfirmation && params?.confirmed !== true)
      return Promise.reject(new Error('settings_request_unavailable'));
    let parameters: Record<string, unknown>;
    try { if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error();
      const encoded = JSON.stringify(params); if (encoded.length > 17 * 1024 * 1024) throw new Error(); parameters = JSON.parse(encoded); }
    catch { return Promise.reject(new Error('settings_bad_request')); }
    const requestId = key ?? String(++documentSequence);
    if(typeof requestId!=='string'||!/^[-a-zA-Z0-9_]{1,100}$/.test(requestId)||documentRequests.has(requestId))return Promise.reject(new Error('settings_bad_request'));
    const metadata = { requestId, method: 'settings' as const, sectionId, editorId: editor.id, operation };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { documentRequests.delete(requestId); ipcRenderer.send('appearance-shell:cancel-request', requestId); reject(new Error('settings_request_timeout')); }, THEME_AI_TIMEOUT_MS);
      documentRequests.set(requestId, { request: { ...metadata, params: {} }, resolve, reject, timer, onProgress });
      try { ipcRenderer.send('appearance-shell:request', { ...metadata, params: parameters }); }
      catch { clearTimeout(timer); documentRequests.delete(requestId); reject(new Error('settings_bad_request')); }
    });
  },
  getSettingsSections: () => state?.settings?.sections ?? [],
  searchSettings: (query: string) => {
    if (!state?.settings || typeof query !== 'string' || query.length > 200) return false;
    send({ type: 'settingsAction', action: 'search', query }); return true;
  },
  openSettingsSection: (sectionId: string) => settingsAction('open', sectionId),
  openSettingsSession: (sectionId:string)=>settingsAction('openSession',sectionId),
  setSettingValue: (sectionId: string, fieldId: string, value: unknown) => settingsAction('edit', sectionId, fieldId, value),
  saveSettingsSection: (sectionId: string) => settingsAction('save', sectionId),
  discardSettingsSection: (sectionId: string) => settingsAction('discard', sectionId),
  reloadSettingsSection: (sectionId: string) => settingsAction('reload', sectionId),
  runSettingsAction: (sectionId: string, actionId: string) => settingsAction('run', sectionId, actionId),
  cancelSettingsRequest,
  cancelSettingsRequests: (sectionId: string) => settingsAction('cancelRequests', sectionId),
  resetModel: () => {
    if (!navigator.userActivation.isActive || state?.models?.inherited === undefined || state.models.loading || state.models.busy) return false;
    send({ type: 'selectModel', chatId: conversation().chatId, id: null, inherit: true }); return true;
  },
  resetReasoning: () => {
    if (!navigator.userActivation.isActive || state?.models?.reasoning?.inherited === undefined || state.models.loading || state.models.busy) return false;
    send({ type: 'selectReasoning', chatId: conversation().chatId, level: null, inherit: true }); return true;
  },
  selectModel: (id: string | null) => {
    if (!navigator.userActivation.isActive || !state?.models || state.models.loading || state.models.busy
        || id !== null && !state.models.items.some(model => model.id === id)) return false;
    send({ type: 'selectModel', chatId: conversation().chatId ?? undefined, id }); return true;
  },
  selectReasoning: (level: string | null) => {
    if (!navigator.userActivation.isActive || !state?.models || state.models.loading || state.models.busy
        || !state.models.reasoning?.options.some(option => option.value === level && !option.disabled)) return false;
    send({ type: 'selectReasoning', chatId: conversation().chatId ?? undefined, level }); return true;
  },
  setDiceMode: (mode: 'normal' | 'always_one' | 'always_twenty') => {
    if (!navigator.userActivation.isActive || !state?.dice?.enabled || state.dice.canControl === false
        || !['normal', 'always_one', 'always_twenty'].includes(mode)) return false;
    send({ type: 'setDiceMode', mode }); return true;
  },
  startVoiceRecording: () => voiceAction('start'),
  stopVoiceRecording: () => voiceAction('stop'),
  cancelVoiceRecording: () => voiceAction('cancel'),
  startVoiceCall: () => voiceAction('startCall'),
  endVoiceCall: () => voiceAction('endCall'),
  setVoiceCallMuted: (muted: boolean) => typeof muted === 'boolean' && voiceAction(muted ? 'muteCall' : 'unmuteCall'),
  getChatMenu: (id: number) => (state?.chats.find(chat => chat.id === id)?.actions ?? []).map(action => ({
    id: action, disabled: Boolean(state?.library?.busy), dangerous: action === 'delete' || action === 'leave',
    requiresConfirmation: action === 'delete' || action === 'leave',
    label: action === 'setBotHidden' ? state!.labels[state!.chats.find(chat => chat.id === id)?.botHidden ? 'showInBot' : 'hideFromBot'] ?? action
      : state!.labels[{ rename: 'renameChat', downloadDocx: 'downloadDocx', move: 'moveChat', delete: 'delete', leave: 'leaveChat' }[action] ?? action] ?? action,
  })),
  getFolderMenu: (id: number) => (state?.folders.find(folder => folder.id === id)?.actions ?? []).map(action => ({
    id: action, disabled: Boolean(state?.library?.busy), dangerous: action === 'delete', requiresConfirmation: action === 'delete',
    label: state!.labels[action === 'rename' ? 'renameFolder' : 'deleteFolder'] ?? action,
  })),
  renameChat: (id: number, title: string) => typeof title === 'string' && Boolean(title.trim()) && title.trim().length <= 120 && chatMenuAction(id, 'rename', { title: title.trim() }),
  downloadChatDocx: (id: number) => chatMenuAction(id, 'downloadDocx'),
  moveChat: (id: number, folderId: number | null) => chatMenuAction(id, 'move', { folderId }),
  setChatBotHidden: (id: number, hidden: boolean) => typeof hidden === 'boolean' && chatMenuAction(id, 'setBotHidden', { hidden }),
  deleteChat: (id: number, confirmed: boolean) => chatMenuAction(id, 'delete', { confirmed }),
  leaveChat: (id: number, confirmed: boolean) => chatMenuAction(id, 'leave', { confirmed }),
  createFolder: (name: string) => typeof name === 'string' && Boolean(name.trim()) && name.trim().length <= 80 && folderMenuAction(null, 'create', { name: name.trim() }),
  renameFolder: (id: number, name: string) => typeof name === 'string' && Boolean(name.trim()) && name.trim().length <= 80 && folderMenuAction(id, 'rename', { name: name.trim() }),
  deleteFolder: (id: number, confirmed: boolean) => folderMenuAction(id, 'delete', { confirmed }),
  imageSource: (messageId: number, source: string, width = 560) =>
    imageSource(messageId, source, Math.max(64, Math.min(1600, Math.round(Number(width) || 560)))),
  fullImageSource: (messageId: number, source: string) => imageSource(messageId, source, 0),
  readAttachment: (id: number, index: number) => documentRequest('readAttachment', id, index),
  renderAttachmentPage: (id: number, index: number, page: number, width = 1000) => {
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return Promise.reject(new Error('attachment_page_unavailable'));
    return documentRequest('renderAttachmentPage', id, index, page, Math.max(128, Math.min(1600, Math.round(Number(width) || 1000))));
  },
  chooseAttachments: () => composerAction('choose'),
  attachPastedFiles,
  removePendingAttachment: (id: string) => composerAction('remove', id),
  clearPendingAttachments: () => composerAction('clear'),
  pendingAttachmentSource: (id: string) => {
    if (!state || !conversation().chatId || !state.composer?.items.some(item => item.id === id && item.kind === 'image')) return '';
    const url = new URL('/_image', location.href);
    url.search = new URLSearchParams({ chatId: String(conversation().chatId), messageId: '0', variantIndex: '0', pendingId: id, url: 'pending:' + id, width: '560' }).toString();
    return url.href;
  },
  openImage: (id: number, url: string) => contentAction(id, 'openImage', { url }),
  downloadImage: (id: number, url: string) => contentAction(id, 'downloadImage', { url }),
  openAttachment: (id: number, index: number) => contentAction(id, 'openAttachment', { index }),
  downloadAttachment: (id: number, index: number) => contentAction(id, 'downloadAttachment', { index }),
  openLink: (id: number, url: string) => contentAction(id, 'openLink', { url }),
  copyText: (id: number, text: string) => contentAction(id, 'copyText', { text }),
  subscribe: (listener: (state: AppearanceShellState) => void, options?: { navigation?: boolean; confirmations?: boolean;notifications?:boolean }) => {
    const navigation = options?.navigation === true, confirmations = options?.confirmations === true, notifications=options?.notifications===true;
    if (navigation && ++navigationSubscribers === 1) ipcRenderer.send('appearance-shell:navigation', true);
    if (confirmations && ++confirmationSubscribers === 1) ipcRenderer.send('appearance-shell:confirmations', true);
    if(notifications&&++notificationSubscribers===1)ipcRenderer.send('appearance-shell:notifications',true);
    listeners.add(listener);
    if (state) listener(state);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      listeners.delete(listener);
      if(notifications&&--notificationSubscribers===0)ipcRenderer.send('appearance-shell:notifications',false);
      if (navigation && --navigationSubscribers === 0) ipcRenderer.send('appearance-shell:navigation', false);
      if (confirmations && --confirmationSubscribers === 0) ipcRenderer.send('appearance-shell:confirmations', false);
    };
  },
  openChat: (id: number) => send({ type: 'openChat', id }),
  newChat: () => send({ type: 'newChat' }),
  sendMessage: (text: string) => {
    if (!navigator.userActivation.isActive || !state?.canSend || pasteBusy || typeof text !== 'string' || text.length > 100000 || !text.trim() && !state.attachmentCount) return false;
    send({ type: 'sendMessage', chatId: conversation().chatId, text });
    return true;
  },
  stopGeneration: () => send({ type: 'stopGeneration', chatId: conversation().chatId }),
  loadOlderMessages: () => send({ type: 'loadOlderMessages', chatId: conversation().chatId }),
  openConversation: () => send({ type: 'openConversation' }),
  showHome: () => send({ type: 'home' }),
  attachFiles: () => composerAction('choose'),
  openLibrary: () => send({ type: 'openLibrary' }),
  openSettings: (sectionId?: string, target?: string) => {
    if (sectionId !== undefined && (!navigator.userActivation.isActive || !state?.settings?.sections.some(section => section.id === sectionId))) return false;
    if (target !== undefined && (sectionId === undefined || typeof target !== 'string' || target.length > 200)) return false;
    send({ type: 'openSettings', ...(sectionId === undefined ? {} : { sectionId }), ...(target === undefined ? {} : { target }) }); return true;
  },
  loadMore: (folderId: number | null) => send({ type: 'loadMore', folderId }),
  search: (query: string,filters?:import('./appearance-shell-types').AppearanceChatFilters) => send({ type: 'search', query,...(filters===undefined?{}:{filters}) }),
  copyMessage: (id: number) => messageAction(id, 'copy'),
  downloadMessageDocx: (id: number) => messageAction(id, 'downloadDocx'),
  sendMessageToTelegram: (id: number) => messageAction(id, 'sendTelegram'),
  forkFromMessage: (id: number) => messageAction(id, 'fork'),
  editMessage: (id: number, text: string, variantIndex?: number) => typeof text === 'string' && Boolean(text.trim()) && text.length <= 100000
    && (variantIndex === undefined || state?.messages.find(item => item.id === id)?.variantIndex === variantIndex) && messageAction(id, 'edit', {
    text, ...(variantIndex === undefined ? {} : { variantIndex }),
  }),
  openMessageEditor: (id: number) => messageAction(id, 'edit', { nativeEditor: true }),
  deleteMessage: (id: number) => messageAction(id, 'delete'),
  regenerateMessage: (id: number, hint?: string) => messageAction(id, 'regenerate', hint === undefined ? {} : { hint }),
  requestRegenerationHint: (id: number) => messageAction(id, 'regenerateHint'),
  activateMessageVariant: (id: number, index: number) => messageAction(id, 'activateVariant', { index }),
  speakMessage: (id: number) => messageAction(id, 'speak'),
  regenerateSpeech: (id: number) => messageAction(id, 'regenerateSpeech'),
  getSpeechLevel: (messageId: number) => speechLevel?.messageId === messageId && ownsSpeechLevel(speechLevel) ? speechLevel.level : null,
  subscribeSpeechLevel: (listener: () => void) => {
    speechLevelListeners.add(listener);
    return () => { speechLevelListeners.delete(listener); };
  },
  pauseSpeech: () => speechAction('pause'),
  resumeSpeech: () => speechAction('resume'),
  stopSpeech: () => speechAction('stop'),
  reviewConfirmation: (id: string) => {
    if (!navigator.userActivation.isActive || !state?.confirmations?.some(item => item.id === id)) return false;
    send({ type: 'reviewConfirmation', id });
    return true;
  },
  runConfirmationAction: (id: string, actionId: string, revision: number, comment?: string) => {
    if (!navigator.userActivation.isActive) return false;
    const card = state?.confirmations.find(item => item.id === id);
    if (!card?.ready || !card.customizable || card.busy || card.revision !== revision
        || !card.actions.some(item => item.id === actionId && !item.disabled)) return false;
    send({ type: 'confirmationAction', id, actionId, revision, ...(comment === undefined ? {} : { comment }) });
    return true;
  },
  setConfirmationField: (id: string, fieldId: string, value: string | boolean) => {
    if (!navigator.userActivation.isActive) return false;
    const card = state?.confirmations.find(item => item.id === id);
    if (!card?.ready || !card.customizable || card.busy || !card.fields.some(item => item.id === fieldId && !item.disabled)) return false;
    send({ type: 'confirmationField', id, fieldId, value });
    return true;
  },
  reportError: (message?:unknown,stack?:unknown) => ipcRenderer.send('appearance-shell:failed',{
    message:typeof message==='string'?message.slice(0,500):undefined,
    stack:typeof stack==='string'?stack.slice(0,4000):undefined,
  }),
  reportReady,
});
// A rejected task or event-handler exception does not mean the mounted UI has crashed.
const reportUnhandled=(value:unknown)=>ipcRenderer.send(runtimeReady?'appearance-shell:diagnostic':'appearance-shell:failed',String(value).slice(0,500));
window.addEventListener('error', event => reportUnhandled(event.message));
window.addEventListener('unhandledrejection', event => reportUnhandled(event.reason));
window.addEventListener('load',()=>{if(document.querySelector('meta[name="chatter-theme-language"]')?.getAttribute('content')==='html')reportReady();});
// Observe the modal before theme listeners/browser default actions can close it. A dialog's
// cancel event is distinct from keydown: consuming cancel need not prevent that keydown.
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const modal = document.querySelector('dialog:modal');
  setTimeout(() => {
    if (!modal && !event.defaultPrevented) ipcRenderer.send('appearance-shell:escape');
  }, 0);
}, true);

let widgetPointerInside=false;
const reportWidgetPointer=(inside:boolean)=>{if(widgetPointerInside===inside)return;widgetPointerInside=inside;ipcRenderer.send('appearance-shell:hover',inside);};
window.addEventListener('pointerover',()=>reportWidgetPointer(true),true);
window.addEventListener('pointerout',event=>{if(!event.relatedTarget)reportWidgetPointer(false);},true);
window.addEventListener('blur',()=>reportWidgetPointer(false));
