import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { LocalAppearanceStore } from './local-appearance';
import { newAppearance, type AppearanceProfile } from './appearance-schema';
import * as ts from 'typescript';
import { compileAppearanceProject } from './appearance-project';
import { ThemeStorage } from './theme-storage';
export type WidgetInstance = {
  id: string;
  projectId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed: boolean;
  placement: 'floating' | 'panel' | 'top' | 'composer-left' | 'composer-right';
  chrome?: 'standard' | 'minimal';
  dockPosition?:number;
};
export type WidgetSnapshot = {
  directory: string;
  projects: Array<{ id: string; name: string; error?: string }>;
  instances: WidgetInstance[];
  profiles: AppearanceProfile[];
};
export const widgetStorageId = (scope: string, id: string) =>
  'widget-' +
  createHash('sha256')
    .update(scope + '\0' + id)
    .digest('hex')
    .slice(0, 40);
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const css = `:root{--space:12px;--radius:8px}body{padding:var(--space);font:var(--font-ui,14px/1.5 system-ui);background:var(--bg-primary);color:var(--text-primary)}h2{font-size:inherit;margin:0 0 var(--space)}button,select{padding:8px;border:1px solid var(--border-light);border-radius:var(--radius);background:var(--bg-primary);color:inherit}button{cursor:pointer}main{display:grid;gap:var(--space)}button:disabled{opacity:.5}.big{font-size:2.5em;font-variant-numeric:tabular-nums;white-space:nowrap;letter-spacing:-.03em}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}@media(max-width:160px){.compact{grid-template-columns:1fr}.big{font-size:1.5em}.compact .readings{gap:4px}.compact .readings>div{min-width:0}.compact .controls{flex-wrap:wrap}}@media(max-height:64px){body{padding:0 6px}main{gap:0}.big{font-size:1.3em}small{display:none}.compact .device{display:none}.compact .readings b{font-size:1em}.compact .controls{display:none}}@media(max-height:150px){body{padding:6px 12px}main{gap:4px}.big{font-size:1.75em}}small{color:var(--text-muted)}.device,.readings,.controls{display:flex;align-items:center;gap:8px}.device{justify-content:space-between}.readings{flex-wrap:wrap}.readings>div{display:grid;min-width:70px}.readings b{font-size:1.4em;font-variant-numeric:tabular-nums}.compact{grid-template-columns:1fr auto;gap:4px 10px}.compact .device{grid-column:1/-1}.compact .device strong{font-size:.85em}.compact small{font-size:.75em}.compact .readings b{font-size:1.2em}.compact .controls button{padding:3px 6px}@media(max-height:64px){body{padding:0 6px}.big{font-size:1.3em}.compact .readings b{font-size:1em}.compact{gap:0 6px}}@media(max-width:160px){body{padding:6px}.big{font-size:clamp(14px,18vw,22px)}}`;
const clock = `import React from 'react';import {useClock,useWidget} from '@chatter/ui';import './styles.css';export default function App(){const now=useClock(),widget=useWidget(),narrow=(widget?.layout.width??280)<160;return <main><time className="big">{now.toLocaleTimeString(undefined,narrow?{hour:"2-digit",minute:"2-digit"}:undefined)}</time><small>{now.toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long'})}</small></main>}`;
const home = `import React from 'react';
import {useRuntimeResource,useRuntimeAction,useThemeStorage,useWidget} from '@chatter/ui';
import './styles.css';
const labels:Record<string,string>={humidity:'Влажность',temperature:'Температура',on:'Питание'};
export default function App(){
 const [id,setId]=useThemeStorage('deviceId','');
 const compact=['top','bottom','composer-left','composer-right'].includes(useWidget()?.layout.placement??'');
 const list=useRuntimeResource<any>('get_smart_devices',{}, {enabled:!id});
 const state=useRuntimeResource<any>('get_smart_devices',{device_id:id},{enabled:!!id,intervalMs:60000});
 const action=useRuntimeAction<any>('control_smart_home'),data=state.data,device=data?.device;
 const capabilities=Array.isArray(device?.capabilities)?device.capabilities:[];
 const features=[...(device?.properties??[]),...capabilities.filter((f:any)=>typeof f==='object')];
 const readings=features.filter((f:any)=>f.state&&['number','string','boolean'].includes(typeof f.state.value));
 const power=capabilities.some((f:any)=>typeof f==='string'?f.includes('on_off'):f.type?.endsWith('.on_off'));
 async function control(value:string){const result=await action.run({device_id:id,action:value});if(result.ok)state.refresh();}
 return <main className={compact?'compact':''}>{!id?<><small>Выберите устройство</small><select value="" onChange={e=>setId(e.target.value)}><option value="">Устройство…</option>{(list.data?.devices??[]).map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}</select></>:<>
 <div className="device"><strong>{device?.name??'Умный дом'}</strong><button title="Выбрать другое устройство" onClick={()=>setId('')}>⌄</button></div>
 <div className="readings">{readings.map((f:any,i:number)=><div key={i}><small>{labels[f.state.instance]??f.state.instance}</small><b>{typeof f.state.value==='boolean'?(f.state.value?'Вкл':'Выкл'):String(f.state.value)}{f.parameters?.unit==='unit.percent'?'%':f.parameters?.unit?.includes('celsius')?' °C':''}</b></div>)}</div>
 {state.loading&&<small>Обновляем показания…</small>}{data?.stale&&<small>Нет свежих данных</small>}
 {power&&<div className="controls"><button disabled={action.running} onClick={()=>control('on')}>Вкл</button><button disabled={action.running} onClick={()=>control('off')}>Выкл</button></div>}
 {!compact&&<details><summary>Подробности</summary><pre>{JSON.stringify(device??data??{},null,2)}</pre></details>}
 </>}{(state.error||list.error||action.error||data?.status==='error')&&<small role="alert">{state.error||list.error||action.error||data?.error?.message||'Не удалось обновить устройство'}</small>}{action.data&&<small>{action.data.status==='error'?(action.data.error?.message??'Ошибка устройства'):action.data.message??'Команда отправлена'}</small>}</main>;
}`;
export class WidgetStore {
  readonly projects: LocalAppearanceStore;
  private readonly preferences: ThemeStorage;
  constructor(
    readonly directory: string,
    stateDirectory: string,
  ) {
    this.projects = new LocalAppearanceStore(directory);
    this.preferences = new ThemeStorage(stateDirectory);
    this.writeDocs();
    for (const [id, name, source] of [
      ['clock', 'Часы', clock],
      ['smart-home', 'Умный дом', home],
    ]) {
      const location = path.join(directory, '.drafts', id);
      if (fs.existsSync(location)) continue;
      const profile = newAppearance(id);
      profile.name = name;
      profile.readme =
        '# ' +
        name +
        '\n\nExample widget. Chatter owns its outer window, placement and size. Uses the shared @chatter/ui SDK. Read ../../WIDGETS.md before editing.';
      profile.shell = {
        version: 1,
        scope: 'workspace',
        language: 'tsx',
        entry: 'App.tsx',
        files: {
          'App.tsx': source,
          'styles.css': css,
          'widget.json': JSON.stringify({
            defaultSize: { width: id === 'clock' ? 280 : 340, height: id === 'clock' ? 160 : 300 },
            ...(id==='smart-home'?{preview:{"storage": {"deviceId": "sample-humidifier"}, "tools": {"get_smart_devices": {"device": {"id": "sample-humidifier", "name": "Увлажнитель", "capabilities": [{"type": "devices.capabilities.on_off", "state": {"instance": "on", "value": true}}], "properties": [{"state": {"instance": "humidity", "value": 47}, "parameters": {"unit": "unit.percent"}}, {"state": {"instance": "temperature", "value": 22}, "parameters": {"unit": "unit.temperature.celsius"}}]}, "devices": [{"id": "sample-humidifier", "name": "Увлажнитель", "capabilities": [{"type": "devices.capabilities.on_off", "state": {"instance": "on", "value": true}}], "properties": [{"state": {"instance": "humidity", "value": 47}, "parameters": {"unit": "unit.percent"}}, {"state": {"instance": "temperature", "value": 22}, "parameters": {"unit": "unit.temperature.celsius"}}]}]}}}}:{}),
          }),
        },
      };
      this.projects.writeDraft(profile);
    }
  }
  private scope(scope: unknown) {
    if (typeof scope !== 'string' || !scope || scope.length > 1000)
      throw Error('widget_scope_required');
    return widgetStorageId(scope, 'layout');
  }
  private instances(scope: string): WidgetInstance[] {
    const value = this.preferences.read(this.scope(scope)).values.instances;
    return Array.isArray(value) ? (value as unknown as WidgetInstance[]).map(item=>({...item,placement:(item.placement as string)==='bottom'?'composer-left':item.placement})) : [];
  }
  private save(scope: string, instances: WidgetInstance[]) {
    this.preferences.request(this.scope(scope), {
      operation: 'set',
      key: 'instances',
      value: instances as any,
    });
  }
  load(scope: string): WidgetSnapshot {
    const snapshot = this.projects.load(),
      catalog = new Map(
        snapshot.appearance.profiles.map((p) => [p.id, { id: p.id, name: p.name }]),
      );
    for (const draft of snapshot.workspace.drafts) {
      try {
        const p = this.projects.readDraft(draft.id);
        catalog.set(p.id, { id: p.id, name: p.name });
      } catch (error: any) {
        catalog.set(draft.id, {
          id: draft.id,
          name: draft.id,
          error: String(error.message),
        } as any);
      }
    }
    return {
      directory: this.directory,
      projects: [...catalog.values()],
      instances: this.instances(scope),
      profiles: snapshot.appearance.profiles,
    };
  }
  manage(scope: string, command: any) {
    this.scope(scope);
    if (command?.action === 'load') return this.load(scope);
    if (command?.action === 'docs') {
      const { profiles, ...workspace } = this.load(scope);
      return {
        readme: fs.readFileSync(path.join(this.directory, 'WIDGETS.md'), 'utf8'),
        workspace,
      };
    }
    if (command?.action === 'read-draft') return this.projects.readDraft(command.id);
    if (command?.action === 'install') {
      const profile = this.projects.readDraft(command.projectId);
      if (!profile.shell) throw Error('widget_shell_required');
      if (profile.shell.language !== 'html') {
        const compiled = compileAppearanceProject(
          { entry: profile.shell.entry, files: profile.shell.files },
          ts,
        );
        if (compiled.diagnostics.length)
          throw Error(
            'widget_build_failed: ' + compiled.diagnostics.map((item) => item.message).join('; '),
          );
      }
      this.projects.save(profile, false);
      if (command.updateOnly) return this.load(scope);
      let size: any = {};
      try {
        size = JSON.parse(profile.shell.files?.['widget.json'] ?? '{}').defaultSize ?? {};
      } catch {}
      const instances = this.instances(scope);
      instances.push({
        id: randomUUID(),
        projectId: profile.id,
        name: profile.name,
        x: 360 + (instances.length % 5) * 24,
        y: 150 + (instances.length % 5) * 24,
        width:
          typeof size.width === 'number' && Number.isFinite(size.width)
            ? Math.max(180, size.width)
            : 340,
        height:
          typeof size.height === 'number' && Number.isFinite(size.height)
            ? Math.max(100, size.height)
            : 300,
        collapsed: false,
        placement: 'floating',
      });
      this.save(scope, instances);
      return this.load(scope);
    }
    const instances = this.instances(scope),
      index = instances.findIndex((item) => item.id === command?.id);
    if (index < 0) throw Error('widget_not_found');
    if (command.action === 'remove') instances.splice(index, 1);
    else if (command.action === 'layout') {
      const instance = { ...instances[index] },
        patch = command.patch ?? {};
      for (const field of ['x', 'y', 'width', 'height'] as const)
        if (patch[field] !== undefined) {
          if (typeof patch[field] !== 'number' || !Number.isFinite(patch[field]))
            throw Error('widget_invalid_layout');
          instance[field] =
            field === 'width'
              ? Math.max(180, patch[field])
              : field === 'height'
                ? Math.max(100, patch[field])
                : Math.max(0, patch[field]);
        }
      if (typeof patch.collapsed === 'boolean') instance.collapsed = patch.collapsed;
      if(patch.dockPosition!==undefined){if(typeof patch.dockPosition!=='number'||!Number.isFinite(patch.dockPosition))throw Error('widget_invalid_layout');instance.dockPosition=Math.max(0,Math.min(1,patch.dockPosition));}
      if (['floating', 'panel', 'top', 'composer-left', 'composer-right'].includes(patch.placement))
        instance.placement = patch.placement;
      if (['standard', 'minimal'].includes(patch.chrome)) instance.chrome = patch.chrome;
      instances[index] = instance;
      if (typeof patch.beforeId === 'string' && patch.beforeId !== instance.id) {
        const target = instances.findIndex((item) => item.id === patch.beforeId);
        if (target >= 0) {
          instances.splice(index, 1);
          instances.splice(
            instances.findIndex((item) => item.id === patch.beforeId),
            0,
            instance,
          );
        }
      }
    } else throw Error('widget_bad_command');
    this.save(scope, instances);
    return this.load(scope);
  }
  storageId(scope: string, instanceId: string) {
    if (!this.instances(scope).some((i) => i.id === instanceId)) throw Error('widget_not_found');
    return widgetStorageId(scope, instanceId);
  }
  private writeDocs() {
    fs.writeFileSync(
      path.join(this.directory, 'WIDGETS.md'),
      `# Chatter widgets

Widgets use the existing isolated shell engine. Write a project in .drafts/<id>, then the user adds it in Settings → Widgets. No preview/proposal tool is needed. The app owns title bars, open/collapse, placement, resizing and removal. Author CONTENT ONLY; do not build a second outer window.

Use theme.json with the SAME manifest/file format described in THEMES.md; shell.entry points to App.tsx (or shell.language html and entry index.html). Do not edit .saved, .state.json, or layout/state storage. Projects and per-instance layout/state are separate; a project can have multiple instances. Import @chatter/ui and share components/styles. Keep README.md in each project.

Shared SDK and exact types: chatter.d.ts, settings-sdk.d.ts, ai-sdk.d.ts, docs/*.md. The shared tool API is available to both widgets and full shell themes.

## Application tools
Read docs/runtime-tools.md for the shared tool catalog, hooks, original argument schemas and confirmation behavior. This is the same API as full themes; no widget-specific service adapters.
useWidget() returns instanceId/projectId/layout {placement,width,height}; use this or CSS media queries to adapt the content to a short dock. The host owns all geometry; do not draw your own outer window. useThemeStorage is scoped to EACH widget instance and account.

## Lifetime and automation
These hooks run while the interface is mounted/visible. Collapsing/hiding stops resource polling. There is NO always-on/server script runner or Python executor in this first version. Do not promise work while Chatter is closed. Widgets do not automatically enable LLM jobs, shell tools, or persistent automation. Full shell themes can combine their existing AI hooks explicitly.

## Native design
Use CSS variables --bg-primary, --text-primary, --text-muted, --accent, --border-light and --font-ui; the host supplies them. The host can render content floating, in a side panel, inline in the existing header (top), or in the existing left/right composer gutters (composer-left/composer-right). No extra docking rows are added. Embedded content has no window chrome; width/height come from available space. Narrow layouts hide unavailable gutters; the user can relocate widgets in Settings.  Dragging, animated insertion, reordering and persistence are handled by Chatter. Keep content fluid; avoid fixed outer sizes. Optional widget.json may set {defaultSize:{width:340,height:300}}. The host exposes a small drag/settings toolbar on hover. The persistent arrangement mode is in Settings → Widgets; Escape exits it. There is no global widget launcher. Moving a widget changes its bounds without restarting its renderer. Header placements keep a normalized dockPosition; available width is shared with neighbours using animated insertion. Project limits and asset/import rules are inherited unchanged from THEMES.md.

## Gallery samples
The gallery renders your actual project in a disposable sandbox. It never calls real tools, AI, settings, or persistent storage. Optional widget.json preview:{storage:{key:value},tools:{tool_name:sampleResult}} provides illustrative content. Without samples, tools return null and your normal empty state is shown. These values are examples, never live readings.

## Editing
Changes stay in the draft until the user clicks Update. Update/Add compile first; invalid drafts keep the installed version intact. A runtime error stays within its own widget and offers restart/remove.
`,
    );
  }
}
