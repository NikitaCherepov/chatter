// Canonical appearance contract. Run scripts/sync-appearance.mjs after editing.
import { EFFECT_ENTRY, EFFECT_MODULES, parseEffectProject, isWallpaperVideoPath, parseAppearanceProject, APPEARANCE_PROJECT_LIMITS, APPEARANCE_PROJECT_MODULES, type AppearanceProject } from './appearance-project.js';
import { APPEARANCE_FONTS, compileAppearanceStyles } from './appearance-styles.js';
import { APPEARANCE_ASSET_LIMITS, isAppearanceAssetPath, isAppearanceAssetURL } from './appearance-project.js';
import { AppearanceDiagnostics, choice, color, fieldPath, fields, invalid, keys, record, scalar } from './appearance-fields.js';
import { decorationFiles, validateNativeEffects, type NativeEffects } from './appearance-effects.js';
export { APPEARANCE_FONTS };
export type Palette = {
  background: string;
  text: string;
  accent: string;
  surface?: string;
  chat?: string;
};
export type AppearanceMaterial = {
  opacity: number;
  blur: number;
  shadow: 'none' | 'soft' | 'medium' | 'strong';
  border: 'none' | 'subtle' | 'defined';
  radius?: number;
};
export const DEFAULT_MATERIAL: AppearanceMaterial = {
  opacity: 1,
  blur: 0,
  shadow: 'none',
  border: 'subtle',
};
export type AppearanceMotion = {
  preset: 'none' | 'fade' | 'slide' | 'custom';
  duration: number;
  distance: number;
  scale: number;
  easing: 'ease-out' | 'ease-in-out' | 'linear';
};

// These are complete motion values, so existing clients can play them too.
export const APPEARANCE_MOTION_PRESETS = {
  none: { preset: 'none', duration: 0, distance: 0, scale: 1, easing: 'ease-out' },
  fade: { preset: 'fade', duration: 160, distance: 0, scale: 1, easing: 'ease-out' },
  slide: { preset: 'slide', duration: 220, distance: 8, scale: 1, easing: 'ease-out' },
  scale: { preset: 'custom', duration: 240, distance: 0, scale: 0.97, easing: 'ease-out' },
} as const satisfies Record<string, AppearanceMotion>;

export function appearanceMotionValues(motion: AppearanceMotion): AppearanceMotion {
  return {
    ...motion,
    distance: motion.preset === 'fade' || motion.preset === 'none' ? 0 : motion.distance,
    scale: motion.preset === 'custom' ? motion.scale : 1,
  };
}

export type AppearanceShell = {
  version: 1;
  language: 'html' | 'tsx';
  scope?: 'navigator' | 'workspace';
} & AppearanceProject;

export type AppearanceProfile = NativeEffects & {
  id: string;
  name: string;
  revision: number;
  /** Standalone desktop background. Never changes the application's theme. */
  wallpaper?: true;
  /** Internal transport for the separate README.md file; never runtime source. */
  readme?: string;
  /** Native themes only. Transport for styles.css, never a field of theme.json. */
  styles?: string;
  /** Optional isolated visual layer from effects.tsx. */
  effectSource?: string;
  effectFiles?: Record<string, string>;
  effectAssets?: string[];
  /** Native font family -> relative asset on disk, content-addressed URL at runtime. */
  fonts?: Record<string, string>;
  light: Palette;
  dark: Palette;
  typography: {
    uiFont: string;
    messageFont: string;
    codeFont: string;
    uiSize: number;
    messageSize: number;
    codeSize: number;
    lineHeight: number;
  };
  geometry: { radius: number; density: number };
  materials?: { panels?: AppearanceMaterial; composer?: AppearanceMaterial };
  shell?: AppearanceShell;
  background: AppearanceBackground;
  backgroundLight?: AppearanceBackground;
  backgroundDark?: AppearanceBackground;
  motion: AppearanceMotion;
};
export type AppearanceBackground = {
  type: 'solid' | 'gradient' | 'image' | 'video';
  color: string;
  color2: string;
  angle: number;
  image: string;
  dim: number;
  position: 'center' | 'top' | 'bottom';
};

export const backgroundKeys = ['background','backgroundLight','backgroundDark'] as const;
export function backgrounds(profile: AppearanceProfile) {
  return backgroundKeys.map(k => profile[k]).filter((b): b is AppearanceBackground => !!b);
}
export function modeBackground(profile: AppearanceProfile, mode: 'light' | 'dark') {
  return (mode === 'light' ? profile.backgroundLight : profile.backgroundDark) ?? profile.background;
}
export function artworkFiles(profile: AppearanceProfile) {
  const files = decorationFiles(profile, profile.styles?.includes('url(') ? compileAppearanceStyles(profile.styles, 'light', undefined, profile.fonts).assets : undefined);
  for (const file of profile.effectAssets ?? []) files.add(file);
  return files;
}
export type AppearanceSettings = {
  version: 1;
  revision: number;
  activeId: string | null;
  profiles: AppearanceProfile[];
};
export const DEFAULT_APPEARANCE: AppearanceSettings = {
  version: 1,
  revision: 0,
  activeId: null,
  profiles: [],
};
export const APPEARANCE_README_MAX_BYTES = 256 * 1024;
export function newAppearance(id = 'custom'): AppearanceProfile {
  return {
    id,
    name: 'Custom',
    revision: 0,
    light: { background: '#dfe6ef', text: '#0f1d30', accent: '#122d4d' },
    dark: { background: '#101722', text: '#e4ebf3', accent: '#7da6cf' },
    typography: {
      uiFont: 'Inter',
      messageFont: 'Inter',
      codeFont: 'Consolas',
      uiSize: 14,
      messageSize: 14,
      codeSize: 13,
      lineHeight: 1.6,
    },
    geometry: { radius: 8, density: 1 },
    background: {
      type: 'solid',
      color: '#101722',
      color2: '#243348',
      angle: 135,
      image: '',
      dim: 0.25,
      position: 'center',
    },
    motion: { ...APPEARANCE_MOTION_PRESETS.none },
  };
}
const text = (max: number) => (v: unknown, path: string) =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max
    ? v.trim() : invalid(path, v, `a non-empty string up to ${max} characters`);
const revision = scalar(0, 1e9, true);
const font = (value: unknown, path: string) => {
  const name = text(100)(value, path);
  return /^[\p{L}\p{N} _.-]+$/u.test(name) ? name : invalid(path, value, 'a font name using letters, digits, spaces, _, . or -');
};

export function parseAppearanceFonts(value: unknown): Record<string, string> {
  const entries = Object.entries(record(value, 'fonts'));
  if (entries.length > APPEARANCE_ASSET_LIMITS.files)
    invalid('fonts', entries.length, `at most ${APPEARANCE_ASSET_LIMITS.files} fonts`);
  const issues = new AppearanceDiagnostics();
  const fonts: Record<string, string> = {};
  for (const [name, file] of entries) issues.check(() => {
    const path = fieldPath('fonts', name);
    if (font(name, path) !== name || name.includes('  ') || ['__proto__', 'prototype', 'constructor'].includes(name))
      invalid(path, name, 'a non-reserved font name without leading, trailing or repeated spaces');
    if (typeof file !== 'string' || !/\.(ttf|woff2?)$/.test(file) || !(isAppearanceAssetPath(file) || isAppearanceAssetURL(file)))
      invalid(path, file, 'a .ttf, .woff or .woff2 file under assets/');
    fonts[name] = file;
  });
  issues.finish();
  return fonts;
}

export function parseAppearanceMotion(value: unknown): AppearanceMotion {
  return fields(value, 'motion', {
    preset: choice('none', 'fade', 'slide', 'custom'),
    duration: scalar(0, 800),
    distance: scalar(0, 40),
    scale: scalar(0.9, 1),
    easing: choice('ease-out', 'ease-in-out', 'linear'),
  });
}

function parseBackground(value: unknown, path: string, shell = false): AppearanceBackground {
  const b = fields(value, path, {
    type: choice('solid', 'gradient', 'image', 'video'), color, color2: color,
    angle: scalar(0, 360), dim: scalar(0, 0.9), position: choice('center', 'top', 'bottom'),
    image: (v: unknown, key: string) => typeof v === 'string' && v.length <= 2048
      ? v : invalid(key, v, 'a file path or URL up to 2048 characters, or an empty string'),
  });
  const imagePath = path + '.image';
  if (b.type === 'image' && !b.image) invalid(imagePath, b.image, 'a non-empty image path or HTTPS URL');
  const localImage = /^chatter-theme:\/\/[a-f0-9]{24}\/[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(b.image)
    || /^assets\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(png|jpe?g|webp|gif)$/.test(b.image);
  if (b.type === 'video') {
    if (shell) invalid(path + '.type', b.type, 'solid, gradient or image for a shell');
    if (!isWallpaperVideoPath(b.image) && !/^chatter-theme:\/\/[a-f0-9]{24}\/[a-f0-9]{64}\.(mp4|webm)$/.test(b.image))
      invalid(imagePath, b.image, 'a .mp4 or .webm file under assets/');
  } else if (b.image && !localImage && !/^\/api\/v1\/images\/[a-zA-Z0-9_.-]+$/.test(b.image)) {
    const url = URL.canParse(b.image) ? new URL(b.image) : null;
    if (url?.protocol !== 'https:' || url.username || url.password)
      invalid(imagePath, b.image, 'a local image under assets/, /api/v1/images/... or an HTTPS URL without credentials');
  }
  return b;
}

const palette = (value: unknown, path: string): Palette =>
  fields(value, path, { background: color, text: color, accent: color }, { surface: color, chat: color });

function material(value: unknown, path: string): AppearanceMaterial {
  return fields(value, path, {
    opacity: scalar(0.55, 1), blur: scalar(0, 32),
    shadow: choice('none', 'soft', 'medium', 'strong'), border: choice('none', 'subtle', 'defined'),
  }, { radius: scalar(0, 24) });
}

export function parseAppearanceProfile(value: unknown): AppearanceProfile {
  const issues = new AppearanceDiagnostics();
  // Wallpaper authors only need a name, an id and the background or effects.tsx.
  if (value && typeof value === 'object' && 'wallpaper' in value && value.wallpaper === true) {
    const { light, dark, typography, geometry, motion, background } = newAppearance();
    const entry = record(value, '');
    value = { light, dark, typography, geometry, motion, ...entry, background: { ...background, ...record(entry.background ?? {}, 'background') } };
  }
  const v = keys(value, '', [
    'id', 'name', 'revision', 'light', 'dark', 'typography', 'geometry', 'wallpaper',
    ...backgroundKeys, 'effects', 'animations', 'artwork', 'motion', 'materials',
    'shell', 'readme', 'styles', 'fonts', 'effectSource', 'effectFiles', 'effectAssets',
  ], issues);
  const id = issues.check(() => {
    const name = text(64)(v.id, 'id');
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) invalid('id', v.id, 'letters A-Z, a-z, digits, _ or -');
    return name;
  });
  if (v.readme !== undefined) issues.check(() => {
    const size = typeof v.readme === 'string' ? new TextEncoder().encode(v.readme).byteLength : undefined;
    if (size === undefined || size > APPEARANCE_README_MAX_BYTES)
      invalid('readme', size ?? v.readme, `README.md up to ${APPEARANCE_README_MAX_BYTES} bytes`);
  });
  if (v.effectSource !== undefined || v.effectFiles !== undefined) issues.check(() => {
    if (v.shell !== undefined) invalid('effectSource', 'effects.tsx', 'a native theme without shell');
    parseEffectProject(v.effectSource, v.effectFiles);
  });
  const background = issues.check(() => parseBackground(v.background, 'background', v.shell !== undefined));
  if (v.wallpaper !== undefined) issues.check(() => {
    if (v.wallpaper !== true || v.shell !== undefined)
      invalid('wallpaper', v.wallpaper, 'true for a standalone desktop background without a shell');
    if (!v.effectSource && (!background || !['image', 'video'].includes(background.type) || !/^(?:chatter-theme:\/\/|assets\/)/.test(background.image)))
      invalid('background', background?.type, 'a local image, a local video or effects.tsx exporting DesktopWallpaper');
    if (v.backgroundLight !== undefined || v.backgroundDark !== undefined)
      invalid('wallpaper', true, 'a single desktop background or useScene().mode in DesktopWallpaper');
  });
  const override = (key: 'backgroundLight' | 'backgroundDark') => {
    // Inherit positioning and tint, never silently reuse the other wallpaper file.
    if (v[key] === undefined || !background) return;
    return issues.check(() => parseBackground({ ...background, image: '', ...record(v[key], key) }, key));
  };
  const materials = v.materials === undefined ? undefined
    : issues.check(() => fields(v.materials, 'materials', {}, { panels: material, composer: material }));
  let shell: AppearanceShell | undefined;
  const fonts = v.fonts === undefined ? undefined : issues.check(() => parseAppearanceFonts(v.fonts));
  if (v.shell !== undefined) {
    for (const key of ['fonts','styles','backgroundLight','backgroundDark','effects','animations','artwork']) {
      if (v[key] !== undefined) issues.check(() => invalid(key, key, 'a native theme without shell to use this field'));
    }
  }
  const compiled = v.styles !== undefined && (v.fonts === undefined || fonts)
    ? issues.check(() => compileAppearanceStyles(v.styles, 'light', '[data-chat-view]', fonts)) : undefined;
  // A stylesheet failure leaves the available keyframes unknown.
  const frames = compiled || v.styles === undefined ? new Set(compiled?.keyframes.keys()) : undefined;
  issues.check(() => validateNativeEffects(v, frames));
  if (v.shell !== undefined) issues.check(() => {
    const source = keys(v.shell, 'shell', ['version', 'language', 'scope', 'entry', 'files', 'assets'], issues);
    if (source.version !== 1) issues.check(() => invalid('shell.version', source.version, '1'));
    const language = issues.check(() => choice('html', 'tsx')(source.language, 'shell.language'));
    const scope = source.scope === undefined ? undefined
      : issues.check(() => choice('navigator', 'workspace')(source.scope, 'shell.scope'));
    const project = issues.check(() => parseAppearanceProject(source, 'shell.entry'));
    if (!project || !language) return;
    if ((language === 'html') !== project.entry.endsWith('.html'))
      invalid('shell.entry', project.entry, language === 'html' ? 'an .html entry' : 'a JS or TS entry');
    shell = { version: 1, language, ...project, ...(scope && { scope }) };
  });
  const name = issues.check(() => text(80)(v.name, 'name'));
  const version = issues.check(() => revision(v.revision ?? 0, 'revision'));
  const light = issues.check(() => palette(v.light, 'light'));
  const dark = issues.check(() => palette(v.dark, 'dark'));
  const typography = issues.check(() => fields(v.typography, 'typography', {
    uiFont: font, messageFont: font, codeFont: font,
    uiSize: scalar(12, 20), messageSize: scalar(12, 28), codeSize: scalar(11, 24), lineHeight: scalar(1.2, 2),
  }));
  const geometry = issues.check(() => fields(v.geometry, 'geometry', { radius: scalar(0, 24), density: scalar(0.7, 1.4) }));
  const backgroundLight = override('backgroundLight');
  const backgroundDark = override('backgroundDark');
  const motion = issues.check(() => parseAppearanceMotion(v.motion));
  issues.finish();

  // Only inspect references after the nested objects have been validated.
  const files = decorationFiles(v, compiled?.assets);
  if (v.effectAssets !== undefined) {
    if (!v.effectSource || !Array.isArray(v.effectAssets) || v.effectAssets.length > APPEARANCE_ASSET_LIMITS.files)
      invalid('effectAssets', v.effectAssets, 'an image path array for effects.tsx');
    for (const file of v.effectAssets) {
      if (typeof file !== 'string' || !isAppearanceAssetPath(file) || !/\.(png|jpe?g|webp|gif)$/i.test(file))
        invalid('effectAssets', file, 'an image under assets/');
      files.add(file);
    }
  }
  if (files.size > APPEARANCE_ASSET_LIMITS.files)
    invalid('artwork', files.size, `at most ${APPEARANCE_ASSET_LIMITS.files} unique decoration files`);
  if (v.artwork !== undefined) {
    const entries = Object.entries(record(v.artwork, 'artwork'));
    if (entries.length !== files.size) invalid('artwork', entries.length, `${files.size} referenced decoration files`);
    for (const [file, url] of entries) {
      if (!files.has(file) || typeof url !== 'string' || !isAppearanceAssetURL(url) || !/\.(png|jpg|webp|gif)$/.test(url))
        invalid(fieldPath('artwork', file), url, 'a referenced local decoration image');
    }
  }
  return {
    id: id!,
    name: name!,
    ...(v.wallpaper === true ? { wallpaper: true as const } : {}),
    ...(v.readme !== undefined ? { readme: v.readme as string } : {}),
    ...(v.styles !== undefined ? { styles: v.styles as string } : {}),
    ...(v.effectSource !== undefined ? { effectSource: v.effectSource as string } : {}),
    ...(v.effectFiles && Object.keys(v.effectFiles).length ? { effectFiles: { ...v.effectFiles as Record<string, string> } } : {}),
    ...(v.effectAssets !== undefined ? { effectAssets: v.effectAssets as string[] } : {}),
    ...(fonts && Object.keys(fonts).length ? { fonts } : {}),
    ...(shell ? { shell } : {}),
    revision: version!,
    ...(materials !== undefined ? { materials } : {}),
    light: light!,
    dark: dark!,
    typography: typography!,
    geometry: geometry!,
    background: background!,
    ...(backgroundLight && { backgroundLight }),
    ...(backgroundDark && { backgroundDark }),
    ...(v.effects !== undefined && { effects: v.effects }),
    ...(v.animations !== undefined && { animations: v.animations }),
    ...(v.artwork !== undefined && { artwork: v.artwork }),
    motion: motion!,
  };
}
export function parseAppearanceSettings(value: unknown): AppearanceSettings {
  const v = keys(value, '', ['version', 'revision', 'activeId', 'profiles']);
  if (v.version !== 1) invalid('version', v.version, '1');
  if (!Array.isArray(v.profiles)) invalid('profiles', v.profiles, 'an array of profiles');
  const profiles: AppearanceProfile[] = v.profiles.map(parseAppearanceProfile);
  if (new Set(profiles.map((p) => p.id)).size !== profiles.length) invalid('profiles', v.profiles, 'unique profile IDs');
  if (v.activeId !== null && !profiles.some((p) => p.id === v.activeId && !p.wallpaper)) invalid('activeId', v.activeId, 'an existing theme or shell ID or null');
  return {
    version: 1,
    revision: revision(v.revision, 'revision'),
    activeId: v.activeId,
    profiles,
  };
}
export const APPEARANCE_CAPABILITIES = {
  nativeEffects: {
    entry: EFFECT_ENTRY, limits: APPEARANCE_PROJECT_LIMITS, modules: EFFECT_MODULES,
    description: 'Split effects.tsx into local JS, JSX, TS, TSX and JSON modules with static relative or @/ imports. Keep styles.css separate. See docs/native-effects.md.',
  },
  shell: {
    project: {
      description: 'A shell is a file project with entry and files. On disk theme.json stores entry and the app discovers files; files is assembled internally. HTML entries end in .html; React entries use JS/TS/JSX/TSX. All files stay inside one theme. Relative imports support TSX, TS, JSX, JS, CSS (side effects) and JSON. Extra browser packages may be declared in package.json with exact versions; Chatter prepares them when downloads are allowed. The running shell has no package installation, disk or network access. See docs/packages.md.',
      limits: APPEARANCE_PROJECT_LIMITS,
      modules: APPEARANCE_PROJECT_MODULES,
      template: { version: 1, language: 'tsx', scope: 'workspace', entry: 'App.tsx', files: {
        'App.tsx': 'import React from "react";\nimport {useChatterState} from "@chatter/ui";\nimport ChatList from "./components/ChatList";\nimport Conversation from "./components/Conversation";\nimport Confirmations from "./components/Confirmations";\nimport "./global.css";\nimport "./styles.css";\nexport default function App(){const state=useChatterState({navigation:true,confirmations:true});if(!state)return <p>Loading…</p>;return <><Confirmations state={state}/>{state.view==="home"?<ChatList state={state}/>:<Conversation state={state}/>}</>;}',
        'components/ChatList.tsx': 'import React from "react";\nexport default function ChatList({state}){return <main><header><h1>{state.labels.allChats}</h1><button onClick={()=>window.chatter.newChat()}>{state.labels.newChat}</button><button onClick={()=>window.chatter.openLibrary()}>{state.labels.allChats}</button></header><input aria-label={state.labels.search} placeholder={state.labels.search} value={state.query} onChange={event=>window.chatter.search(event.target.value)}/>{state.chats.map(chat=><button className="chat" key={chat.id} onClick={()=>window.chatter.openChat(chat.id)}>{chat.title}</button>)}{state.query.trim().length<3&&state.sections.filter(section=>section.hasMore).map(section=><button key={section.folderId??"unfiled"} disabled={section.loading} onClick={()=>window.chatter.loadMore(section.folderId)}>{state.labels.loadMore}</button>)}</main>;}',
        'components/Conversation.tsx': String.raw`import React from "react";
import Composer from "./Composer";
import MessageActions from "./MessageActions";
import WorkLog from "./WorkLog";
import {Markdown as MessageMarkdown, MessageImages, Attachments} from "@chatter/ui";
export default function Conversation({state}){
  const visible=state.messages.filter(message=>message.content.trim()||message.workLog?.length||message.reasoningContent||message.streaming||message.images?.length||message.attachments?.length);
  const recap=state.context?.summary;
  const recapBefore=recap?(visible.find(message=>message.timelineIndex>recap.throughTimelineIndex)?.id??visible[0]?.id):null;
  return <main><header><button onClick={()=>window.chatter.showHome()}>{state.labels.allChats}</button><button onClick={()=>window.chatter.openConversation()}>…</button></header>
    {state.hasOlderMessages&&<button disabled={state.olderMessagesLoading} onClick={()=>window.chatter.loadOlderMessages()}>{state.labels.loadMore}</button>}
    <section className="messages">{recap&&!visible.length&&<aside aria-label={recap.title}><strong>{recap.title}</strong><p>{recap.content}</p></aside>}{visible.map(message=><React.Fragment key={message.id}>
    {recap&&message.id===recapBefore&&<aside aria-label={recap.title}><strong>{recap.title}</strong><p style={{whiteSpace:'pre-wrap'}}>{recap.content}</p></aside>}
    <article data-role={message.role}>
      {message.reasoningContent&&<details><summary>{state.labels.reasoning}</summary><MessageMarkdown messageId={message.id} content={message.reasoningContent}/></details>}
      <WorkLog message={message} labels={state.labels}/>
      <MessageImages message={message}/><Attachments message={message}/>
      {message.content.trim()&&<MessageMarkdown messageId={message.id} content={message.content}/>}
      {message.streaming&&!message.content.trim()&&!message.workLog?.length&&!message.reasoningContent&&<p role="status">{state.labels.loading}</p>}
      <MessageActions message={message} state={state}/>
    </article></React.Fragment>)}</section><Composer state={state}/></main>;
}`,
        'components/WorkLog.tsx': String.raw`import React from "react";
import {Markdown} from "@chatter/ui";
const value=text=>typeof text==='string'?text:JSON.stringify(text,null,2);
function Tool({call}){
  return <details data-tool-name={call.name} data-status={call.status}>
    <summary><span>{call.label||call.name}</span> {call.target} <span title={call.status}>{{running:'…',returned:'✓',error:'!',unknown:'·'}[call.status]}</span></summary>
    <code>{call.name}</code><pre>{value(call.arguments)}</pre>
    {call.resultPreview&&<pre>{call.resultPreview}</pre>}
    {call.children?.map((child,index)=><Tool key={child.id??index} call={child}/>)}
  </details>;
}
export default function WorkLog({message,labels}){
  const steps=message.workLog??[],current=message.toolStatus;
  const showCurrent=current&&!steps.some(step=>step.type==='activity'&&step.text===current||step.type==='tool'&&step.call.status==='running');
  if(!steps.length&&!current)return null;
  return <details open={message.streaming||undefined} className="work-log"><summary>{labels.workLog}</summary>
    {steps.map((step,index)=>step.type==='tool'?<Tool key={step.call.id??index} call={step.call}/>:step.type==='message'?<Markdown key={index} messageId={message.id} content={step.text}/>:<p key={index}>{step.text}</p>)}
    {showCurrent&&<p role="status">{current}</p>}
  </details>;
}`,
        'components/Confirmations.tsx': String.raw`import React from "react";
import Content from "./ConfirmationContent";
import Actions from "./ConfirmationActions";
function Card({card,state}){
  const [pending,setPending]=React.useState({});
  React.useEffect(()=>setPending(current=>{
    const next={...current};for(const id of Object.keys(next)){const field=card.fields.find(item=>item.id===id);if(!field||field.disabled||field.value===next[id])delete next[id];}
    return Object.keys(next).length===Object.keys(current).length?current:next;
  }),[card.fields]);
  const change=(field,value)=>{if(window.chatter.setConfirmationField(card.id,field.id,value))setPending(current=>({...current,[field.id]:value}));};
  const waiting=Object.keys(pending).length>0;
  return <section className="confirmation"><h2>{card.title}</h2><p>{card.summary}</p>{!card.ready?<p>{state.labels.loading}</p>:<>
    <Content nodes={card.content} card={card} pending={pending} change={change} waiting={waiting}/>
    {['primary','review','permissions'].map(group=><div data-action-group={group} key={group}><Actions card={card} actions={card.actions.filter(action=>action.group===group)} waiting={waiting}/></div>)}
  </>}</section>;
}
export default function Confirmations({state}){return <aside aria-live="polite">{(state.confirmations??[]).map(card=><Card key={card.id} card={card} state={state}/>)}</aside>;}`,
        'components/ConfirmationContent.tsx': String.raw`import React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import Actions from "./ConfirmationActions";
export default function Content({nodes,card,pending,change,waiting}){return <>{nodes.map((node,index)=>{
  if(node.type==='group')return <section key={index}>{node.label&&<strong>{node.label}</strong>}<Content nodes={node.children} card={card} pending={pending} change={change} waiting={waiting}/></section>;
  if(node.type==='diff')return <section key={index}><pre data-diff="before">{node.before}</pre><pre data-diff="after">{node.after}</pre></section>;
  if(node.type==='markdown')return <Markdown key={index} remarkPlugins={[remarkGfm]}>{node.text}</Markdown>;
  if(node.type==='action')return <Actions key={index} card={card} actions={card.actions.filter(action=>action.id===node.actionId)} waiting={waiting}/>;
  if(node.type==='field'){
    const field=card.fields.find(item=>item.id===node.fieldId);if(!field)return null;
    const value=Object.prototype.hasOwnProperty.call(pending,field.id)?pending[field.id]:field.value;
    const props={disabled:field.disabled||card.busy,'aria-label':field.label};
    return <label key={field.id}>{field.label}{field.type==='select'?<select {...props} value={String(value)} onChange={e=>change(field,e.target.value)}>{field.options?.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>:field.type==='textarea'?<textarea {...props} value={String(value)} onChange={e=>change(field,e.target.value)}/>:field.type==='checkbox'?<input {...props} type="checkbox" checked={Boolean(value)} onChange={e=>change(field,e.target.checked)}/>:<input {...props} type={field.type} value={String(value)} onChange={e=>change(field,e.target.value)}/>}</label>;
  }
  return node.type==='text'?<span key={index} style={{whiteSpace:'pre-wrap'}}>{node.text}</span>:<pre key={index}>{node.text}</pre>;
})}</>;}`,
        'components/ConfirmationActions.tsx': String.raw`import React from "react";
function Action({card,action,waiting}){
  const [comment,setComment]=React.useState('');
  const disabled=card.busy||action.disabled||waiting;
  const run=()=>window.chatter.runConfirmationAction(card.id,action.id,card.revision,action.comment?comment:undefined);
  return action.comment?<form onSubmit={event=>{event.preventDefault();if(!disabled&&comment.trim())run();}}><textarea aria-label={action.label} value={comment} disabled={disabled} onChange={event=>setComment(event.target.value)}/><button disabled={disabled||!comment.trim()}>{action.label}</button></form>:<button type="button" disabled={disabled} onClick={run}>{action.label}</button>;
}
export default function Actions({card,actions,waiting}){return <>{actions.map(action=><Action key={action.id} card={card} action={action} waiting={waiting}/>)}</>;}`,
        'components/MessageActions.tsx': String.raw`import React from "react";
export default function MessageActions({message,state}){
  const api=window.chatter,id=message.id,actions=message.actions??[],speech=state.speech??{},current=speech.messageId===id;
  const [editor,setEditor]=React.useState(null),[hint,setHint]=React.useState(null);
  const calls={copy:()=>api.copyMessage(id),downloadDocx:()=>api.downloadMessageDocx(id),sendTelegram:()=>api.sendMessageToTelegram(id),fork:()=>api.forkFromMessage(id),
    edit:()=>setEditor({text:message.editableContent??message.content,variantIndex:message.variantIndex}),delete:()=>api.deleteMessage(id),regenerate:()=>api.regenerateMessage(id),regenerateHint:()=>setHint(''),
    regenerateSpeech:()=>api.regenerateSpeech(id),
    speak:()=>current?speech.status==='paused'?api.resumeSpeech():api.pauseSpeech():api.speakMessage(id)};
  const label=action=>current&&action==='speak'?state.labels[speech.status==='paused'?'resumeSpeech':'pauseSpeech']:state.labels[action];
  return <footer className="message-actions">{actions.filter(action=>calls[action]).map(action=><button type="button" key={action} onClick={calls[action]} aria-label={label(action)}>{label(action)}</button>)}
    {current&&<button onClick={()=>api.stopSpeech()}>{state.labels.stopSpeech}</button>}
    {editor&&<form onSubmit={event=>{event.preventDefault();if(api.editMessage(id,editor.text,editor.variantIndex))setEditor(null);}}><textarea aria-label={state.labels.edit} value={editor.text} onChange={event=>setEditor({...editor,text:event.target.value})}/><button disabled={!editor.text.trim()||editor.variantIndex!==message.variantIndex||!actions.includes('edit')}>{state.labels.save}</button><button type="button" onClick={()=>setEditor(null)}>{state.labels.cancel}</button></form>}
    {hint!==null&&<form onSubmit={event=>{event.preventDefault();if(api.regenerateMessage(id,hint))setHint(null);}}><textarea aria-label={state.labels.regenerateHint} value={hint} onChange={event=>setHint(event.target.value)}/><button disabled={!hint.trim()||!actions.includes('regenerate')}>{state.labels.regenerate}</button><button type="button" onClick={()=>setHint(null)}>{state.labels.cancel}</button></form>}
    {actions.includes('activateVariant')&&<><button disabled={!message.variantIndex} onClick={()=>api.activateMessageVariant(id,message.variantIndex-1)} aria-label={state.labels.previousVariant}>Previous</button><span>{message.variantIndex+1}/{message.variantCount}</span><button disabled={message.variantIndex+1>=message.variantCount} onClick={()=>api.activateMessageVariant(id,message.variantIndex+1)} aria-label={state.labels.nextVariant}>Next</button></>}
  </footer>;
}`,
        'components/Composer.tsx': String.raw`import React from "react";
export default function Composer({state}){
  const [text,setText]=React.useState("");const composer=state.composer??{items:[],busy:false,error:null};
  return <section><ul>{composer.items.map(item=><li key={item.id}>
    {item.kind==='image'&&<img src={window.chatter.pendingAttachmentSource(item.id)} alt={item.name} style={{maxWidth:80,maxHeight:60}}/>}
    {item.name} · {item.sizeBytes} B <button type="button" disabled={composer.busy||state.sending} onClick={()=>window.chatter.removePendingAttachment(item.id)}>Remove</button>
  </li>)}</ul>{composer.busy&&<p role="status">{state.labels.loading}</p>}{composer.error&&<p role="alert">{composer.error}</p>}
  <form onSubmit={event=>{event.preventDefault();if(state.canSend&&(text.trim()||state.attachmentCount)&&window.chatter.sendMessage(text))setText("");}}>
    <button type="button" disabled={!state.canSend||composer.busy} onClick={()=>window.chatter.chooseAttachments()}>Attach files</button>
    <textarea aria-label="Message" value={text} onChange={event=>setText(event.target.value)} onPaste={event=>{if(window.chatter.attachPastedFiles())event.preventDefault();}}/>
    {state.sending?<button type="button" onClick={()=>window.chatter.stopGeneration()}>Stop</button>:<button disabled={!state.canSend||(!text.trim()&&!state.attachmentCount)}>Send</button>}
  </form></section>;
}`,
        'global.css': ':root{--color-bg:#101722;--color-text:#e4ebf3;--color-panel:#182536;--color-border:#445566;--font-ui:system-ui,sans-serif;--font-size-ui:15px;--line-height:1.6}',
        'styles.css': 'body{margin:0;font:var(--font-size-ui)/var(--line-height) var(--font-ui);background:var(--color-bg);color:var(--color-text)}main{max-width:900px;margin:auto;padding:24px}header,form{display:flex;gap:12px;align-items:center}button,input,textarea{padding:12px;border-radius:8px;border:1px solid var(--color-border);background:var(--color-panel);color:inherit}.chat{display:block;width:100%;margin-top:8px;text-align:left}article{padding:12px;margin:12px 0;background:var(--color-panel);border-radius:8px}textarea{flex:1;min-width:0}',
      } },
    },
    description: 'Optional independently coded full-screen UI inside this appearance. scope navigator opens selected chats in the native conversation; scope workspace keeps the shell visible and supplies actual messages and generation state. The shell owns its HTML/CSS/JS or React TSX. React, react-markdown and remark-gfm imports are bundled. No external resources or direct app/OS access.',
    template: { version: 1, language: 'html', entry: 'index.html', files: { 'index.html': '<main id="chats"></main><script>window.chatter.subscribe(state => { document.getElementById("chats").replaceChildren(...state.chats.map(chat => { const button = document.createElement("button"); button.textContent = chat.title; button.onclick = () => window.chatter.openChat(chat.id); return button; })); });</script>' } },
    documentation: 'Read THEMES.md, docs/ and chatter.d.ts in the local theme directory.',
    scopes: ['navigator', 'workspace'],
  },
  version: 1,
  fonts: APPEARANCE_FONTS,
  customFont: 'Installed font names fall back on other devices. For portable native themes add fonts: {"Night Type":"assets/night.woff2"} to theme.json. Use that exact family in typography or styles.css. TTF, WOFF and WOFF2 only.',
  colors:
    'Six-digit hex. light/dark each contain background (application shell), text and accent. Optional surface colors panels, header, composer and settings; optional chat colors the solid conversation backdrop. Omit optional colors for automatic legacy behavior. Text contrast adapts independently in each region.',
  paletteExample: {
    background: '#07111f',
    surface: '#112237',
    chat: '#08192b',
    text: '#d5eaff',
    accent: '#f59542',
  },
  limits: {
    uiSize: [12, 20],
    messageSize: [12, 28],
    codeSize: [11, 24],
    lineHeight: [1.2, 2],
    radius: [0, 24],
    density: [0.7, 1.4],
    duration: [0, 800],
    distance: [0, 40],
    scale: [0.9, 1],
  },
  background: {
    scope:
      'Conversation only. solid follows light/dark.chat or falls back to light/dark.background; gradient/image override that solid color. Never changes the application shell or theme preference.',
    type: ['solid', 'gradient', 'image', 'video'],
    video: 'Use type "video" and image "assets/city.mp4" (local MP4 or WebM, up to 1 GiB). Muted loop, position and dim as for images. No remote video. Prefer H.264 or VP9 for compatibility.',
    image: 'On disk use a relative assets/image.png (PNG/JPEG/WebP/GIF, up to 8 MiB) or an HTTPS URL. Local uploads are managed by the app. Legacy /api/v1/images/file references remain supported for migration.',
    position: ['center', 'top', 'bottom'],
  },
  backgroundLight: 'Optional background override for light mode. Falls back to background.',
  backgroundDark: 'Optional background override for dark mode. Falls back to background.',
  effects: 'Up to 8 image or particle layers. See docs/native-effects.md.',
  animations: 'userMessage supports reveals, masks, keyframes and particles. assistantMessage only decorates replies with particles after completion. For streamStart and complete events see docs/native-effects.md.',
  motion: {
    preset: ['none', 'fade', 'slide', 'custom'],
    easing: ['ease-out', 'ease-in-out', 'linear'],
    presets: APPEARANCE_MOTION_PRESETS,
    description:
      'For a ready-made outgoing message animation, copy one complete value from motion.presets into profile.motion. For custom motion, use preset custom with duration in milliseconds, distance in pixels, starting scale and easing. Only new outgoing messages animate.',
  },
  materials: {
    regions: ['panels', 'composer'],
    template: DEFAULT_MATERIAL,
    limits: { opacity: [0.55, 1], blur: [0, 32], radius: [0, 24] },
    shadow: ['none', 'soft', 'medium', 'strong'],
    border: ['none', 'subtle', 'defined'],
    description:
      'Optional material per region. Omit a region for unchanged legacy styling. Opacity affects fill only; text remains opaque. Fill opacity is applied exactly as requested; only foreground colors adapt for contrast. The editor warns when a varied backdrop may reduce legibility. System reduced-transparency preferences use an opaque fallback. Blur affects content behind the surface, not text. It is only visible over varied content; panels over a flat background may show no visible blur. Optional radius overrides the global radius in this region only. Use the existing preview/confirmation flow.',
  },
  template: newAppearance(),
};
