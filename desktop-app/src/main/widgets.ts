import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CUSTOM_TOOL_GUIDANCE } from './theme-custom-tools-documentation';
import { DESKTOP_LAYERS, EXTENSION_CHOICES } from './extension-documentation';
import { LocalAppearanceStore, fingerprint as draftVersion } from './local-appearance';
import { newAppearance, type AppearanceProfile } from './appearance-schema';
import { isDeepStrictEqual } from 'node:util';
import { overlayOnly, withWidgetLayout, type WidgetProfile } from './widget-effects';
import { buildEmbeddedWidget, runtimeWidgetProfile, widgetCardError } from './embedded-widgets';
import { ThemeStorage } from './theme-storage';
import { WIDGET_SHAPES, WIDGET_MIN_SIZE, DEFAULT_WIDGET_SIZE, normalizeWidgetShape, widgetPreset, type WidgetShape } from './widget-shape';
export type WidgetInstance = {
  id: string;
  projectId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed: boolean;
  overlayOnly?: boolean;
  placement: 'floating' | 'panel' | 'top' | 'composer-left' | 'composer-right' | 'desktop' | 'tray' | 'taskbar';
  chrome?: 'standard' | 'minimal';
  sizing?: 'content' | 'fixed';
  shape?: WidgetShape;
  dockPosition?:number;
};
export type WidgetSnapshot = {
  directory: string;
  projects: Array<{ id: string; name: string; error?: string; pending?: boolean; installed?: boolean }>;
  instances: WidgetInstance[];
  profiles: WidgetProfile[];
};
export type WidgetDraftPreview = { profile: WidgetProfile; version: string };
export const widgetStorageId = (scope: string, id: string) =>
  'widget-' +
  createHash('sha256')
    .update(scope + '\0' + id)
    .digest('hex')
    .slice(0, 40);
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const builtinWidgets = [
  {
    id: 'clock',
    name: 'Часы',
    defaultSize: { width: 280, height: 160 },
    legacyDrafts: [
      'c929145633bd3818837b0ac11c1ad2dc414efde40d01e72cbca5ca5ae6eb8ce5',
      '2b9fc84fe7b68ac6a8e16def87e9edf443db58ad4f7da609e160bb24e791fad1',
    ],
    source: `import React from 'react';
import { defineWidget, useClock, useWidget, WidgetMetric, WidgetRow, WidgetSurface } from '@chatter/ui';

export default defineWidget({
  controller() {
    return { timestamp: useClock().getTime() };
  },
  view({ timestamp }) {
    const now = new Date(timestamp);
    const layout = useWidget()?.layout;
    const width = layout?.width ?? 280;
    const compact = width < 180 || layout?.placement === 'top';
    const time = now.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      ...(compact ? {} : { second: '2-digit' }),
    });
    const date = now.toLocaleDateString(undefined, {
      weekday: compact ? 'short' : 'long',
      day: 'numeric',
      month: 'short',
    });

    return (
      <WidgetSurface aria-label="Часы">
        <WidgetRow>
          <WidgetMetric label="Время" value={<time dateTime={now.toISOString()}>{time}</time>} />
          {width >= 180 && <WidgetMetric label="Дата" value={date} />}
        </WidgetRow>
      </WidgetSurface>
    );
  },
});
`,
  },
  {
    id: 'smart-home',
    name: 'Умный дом',
    defaultSize: { width: 340, height: 300 },
    legacyDrafts: [
      'd06d1478c6ebfdd996f64f6a11df35cf9914b4a1822f92eb9444ec3961de3ec3',
      '5ce91653beff21eeddb20ea039f74fe46fa2f82f83f33406009e395c2e1d4d40',
      'e9ed3b861631a1b82d9ad559fcdf508f3457bb36bce4b6fed442b34b73a12548',
      'ef5cec7f597ee5d884fc586a70da0b64d60ad2e2578f76f1ceec38da0fd00722',
    ],
    source: `import React from 'react';
import {
  Button, Select, Toggle, WidgetMetric, WidgetRow, WidgetSurface,
  defineWidget, useTool, useToolResource, useThemeStorage, useWidget,
} from '@chatter/ui';

type Reading = {
  type: string;
  state?: { instance: string; value: boolean | number | string };
  parameters?: { unit?: string };
};
type DeviceOption = { id: string; name: string };
type Device = DeviceOption & { capabilities?: (Reading | string)[]; properties?: Reading[] };
type ToolStatus = { status?: string; error?: { message?: string } };
const labels: Record<string, string> = { humidity: 'Влажность', temperature: 'Температура' };

export default defineWidget({
  controller() {
    const [id, setId, storage] = useThemeStorage('deviceId', '');
    const catalog = useToolResource<{ devices?: DeviceOption[] }>('get_smart_devices', {}, { scope: 'account' });
    const state = useToolResource<ToolStatus & { device?: Device; stale?: boolean }>(
      'get_smart_devices', { device_id: id }, { scope: 'account', enabled: Boolean(id) && storage.ready, intervalMs: 60000 },
    );
    const action = useTool<ToolStatus | string>('control_smart_home', { scope: 'account' });
    const device = state.data?.device?.id === id ? state.data.device : undefined;
    const capabilities = device?.capabilities ?? [];
    const power = capabilities.find(item => (typeof item === 'string' ? item : item.type).endsWith('on_off'));
    const isOn = typeof power === 'object' && typeof power.state?.value === 'boolean' ? power.state.value : undefined;
    const readings = [
      ...(device?.properties ?? []),
      ...capabilities.filter((item): item is Reading => typeof item === 'object' && item !== power),
    ].filter(item => item.state);
    const devices = catalog.data?.devices ?? [];
    const options = devices.map(item => ({ value: item.id, label: item.name }));
    if (device && !options.some(item => item.value === id)) options.push({ value: id, label: device.name });

    async function setPower(next: boolean) {
      const result = await action.run({ device_id: id, action: next ? 'on' : 'off' });
      if (result.ok && (typeof result.value === 'string'
        ? result.value.startsWith('Success:') : result.value?.status === 'success')) state.refresh();
    }

    const feedback = storage.error || action.error
      || (typeof action.data === 'string' && !action.data.startsWith('Success:') ? action.data : undefined)
      || (action.data && typeof action.data === 'object' && action.data.status && action.data.status !== 'success'
        ? action.data.error?.message ?? 'Команда не подтверждена' : undefined)
      || state.error || state.data?.error?.message || catalog.error;

    return {
      id, options, readings, feedback, isOn, setPower, power: Boolean(power),
      setId: (value: string) => setId(value), ready: storage.ready,
      loading: catalog.loading, running: action.running, stale: state.data?.stale,
    };
  },
  view({ id, options, readings, feedback, isOn, power, setPower, setId, ready, loading, running, stale }) {
    const layout = useWidget()?.layout;
    const inHeader = layout?.placement === 'top';
    const short = inHeader || (layout?.sizing === 'fixed' && layout.height > 0 && layout.height <= 64 && layout.width >= 180);
    const width = layout?.width ?? 340;
    const visibleReadings = short
      ? readings.slice(0, width >= 340 ? 2 : power && width < 240 ? 0 : 1)
      : readings;

    return (
      <WidgetSurface
        aria-label="Умный дом"
        controls={<Select ariaLabel="Устройство" value={id} onChange={setId} options={options}
          placeholder={loading ? 'Загрузка…' : 'Устройство'} disabled={!ready || !options.length} />}
        actions={power && (isOn === undefined
          ? <WidgetRow>
              <Button disabled={running} aria-label="Включить устройство" onClick={() => setPower(true)}>Вкл</Button>
              <Button disabled={running} aria-label="Выключить устройство" onClick={() => setPower(false)}>Выкл</Button>
            </WidgetRow>
          : <Toggle label="Питание" hideLabel={short} disabled={running}
              checked={isOn} onCheckedChange={setPower} />)}
      >
        {visibleReadings.length > 0 && <WidgetRow>{visibleReadings.map((item, index) => {
          const { instance, value } = item.state!;
          const unit = item.parameters?.unit;
          return <WidgetMetric key={item.type + instance + index} label={labels[instance] ?? instance}
            value={typeof value === 'boolean' ? (value ? 'Да' : 'Нет') : value}
            unit={unit === 'unit.percent' ? '%' : unit?.includes('celsius') ? '°C' : undefined} />;
        })}</WidgetRow>}
        {feedback && <small role="alert">{feedback}</small>}
        {!short && !feedback && stale && <small>Показания устарели</small>}
        {!short && !id && !loading && !feedback && !options.length && <small>Устройства не найдены</small>}
      </WidgetSurface>
    );
  },
});
`,
  },
];

const builtinDraftFiles = ['App.tsx', 'README.md', 'styles.css', 'theme.json', 'widget.json'];

function widgetManifest(id: string, name: string, entry = 'App.tsx') {
  return {
    id, name,
    shell: { version: 1, scope: 'workspace', language: 'tsx', entry } as const,
  };
}

export class WidgetStore {
  readonly projects: LocalAppearanceStore;
  private readonly preferences: ThemeStorage;
  private readonly checkedDrafts = new Map<string, AppearanceProfile>();
  private readonly failedUpdates = new Map<string, string>();
  constructor(
    readonly directory: string,
    stateDirectory: string,
  ) {
    const { light, dark, typography, geometry, background, motion } = newAppearance();
    this.projects = new LocalAppearanceStore(directory, { light, dark, typography, geometry, background, motion });
    this.preferences = new ThemeStorage(stateDirectory);
    this.writeDocs();
    for (const widget of builtinWidgets) {
      const { id, name, defaultSize, source } = widget;
      const location = path.join(directory, '.drafts', id);
      if (fs.existsSync(location)) {
        this.upgradeBuiltinDraft(widget, location);
        continue;
      }
      if (this.projects.wasDeleted(id)) continue;
      const profile = widgetManifest(id, name);
      this.projects.writeDraft({
        ...newAppearance(id),
        ...profile,
        readme: '# ' + name + '\n\nChatter widget using @chatter/ui. See ../../WIDGETS.md.',
        shell: {
          ...profile.shell,
          files: {
            'App.tsx': source,
            'widget.json': JSON.stringify({ defaultSize }),
          },
        },
      });
    }
    this.inspectDrafts();
  }
  private upgradeBuiltinDraft(widget: (typeof builtinWidgets)[number], directory: string) {
    try {
      const { shell } = this.projects.readDraft(widget.id);
      if (!shell || shell.assets) return;
      if (Object.keys(shell.files).some(file => !builtinDraftFiles.includes(file))) return;
      const contents = builtinDraftFiles.map(file => {
        const source = path.join(directory, file);
        if (file === 'styles.css' && !fs.existsSync(source)) return null;
        const stat = fs.lstatSync(source);
        if (!stat.isFile() || stat.size > 64 * 1024) throw Error('widget_draft_modified');
        return fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
      });
      const fingerprint = createHash('sha256').update(JSON.stringify(contents)).digest('hex');
      if (!widget.legacyDrafts.includes(fingerprint)) return;
      // Replace the known sample entry atomically and leave every other file in place.
      const entry = path.join(directory, 'App.tsx');
      const pending = path.join(directory, '.builtin-' + randomUUID());
      try {
        fs.writeFileSync(pending, widget.source, { flag: 'wx' });
        if (fs.readFileSync(entry, 'utf8').replace(/\r\n/g, '\n') === contents[0])
          fs.renameSync(pending, entry);
      } finally {
        fs.rmSync(pending, { force: true });
      }
    } catch {
      // A custom, incomplete, or inaccessible draft is never replaced.
    }
  }
  private validateProject(profile: AppearanceProfile) {
    if (!profile.shell) throw Error('widget_shell_required');
    if (overlayOnly(profile)) return;
    buildEmbeddedWidget({
      entry: profile.shell.entry,
      files: profile.shell.files,
      assets: profile.shell.assets,
    });
  }
  private inspectDrafts() {
    for (const draft of this.projects.load().workspace.drafts) {
      try {
        const profile = this.projects.readDraft(draft.id);
        if (isDeepStrictEqual(profile, this.checkedDrafts.get(draft.id))) continue;
        this.checkedDrafts.set(draft.id, profile);
        try {
          this.validateProject(profile);
          this.failedUpdates.delete(draft.id);
        } catch (error) {
          this.failedUpdates.set(draft.id, (error as Error).message);
        }
      } catch { /* load() reports incomplete drafts without replacing the saved version. */ }
    }
  }
  preview(id: string, installedOnly = false): WidgetDraftPreview {
    const profile = installedOnly ? this.projects.load().appearance.profiles.find(item => item.id === id) : this.projects.readDraft(id);
    if (!profile) throw Error('widget_not_installed');
    this.validateProject(profile);
    return { profile: runtimeWidgetProfile(profile), version: draftVersion(profile) };
  }
  watch(callback: () => void) {
    return this.projects.watch(() => {
      try {
        this.inspectDrafts();
      } catch (error) {
        console.error('Unable to refresh installed widgets', error);
      }
      callback();
    });
  }
  private scope(scope: unknown) {
    if (typeof scope !== 'string' || !scope || scope.length > 1000)
      throw Error('widget_scope_required');
    return widgetStorageId(scope, 'layout');
  }
  private instances(scope: string): WidgetInstance[] {
    const value = this.preferences.read(this.scope(scope)).values.instances;
    return Array.isArray(value) ? (value as unknown as WidgetInstance[]).map(item=>({...item,sizing:'fixed' as const,shape:normalizeWidgetShape(item.shape),placement:(item.placement as string)==='bottom'?'composer-left':item.placement})) : [];
  }
  private save(scope: string, instances: WidgetInstance[]) {
    this.preferences.request(this.scope(scope), {
      operation: 'set',
      key: 'instances',
      value: instances as any,
    });
  }
  load(scope: string): WidgetSnapshot {
    const snapshot = this.projects.load();
    // Keep incompatible sources and layouts on disk for manual repair. Only a
    // supported saved entry may reach a widget window or a running controller.
    const profiles = new Map<string, WidgetProfile>();
    const catalog = new Map<string, WidgetSnapshot['projects'][number]>();
    for (const saved of snapshot.appearance.profiles) {
      const profile = runtimeWidgetProfile(saved);
      const error = widgetCardError(profile);
      if (!error) profiles.set(saved.id, profile);
      catalog.set(saved.id, { id: saved.id, name: saved.name, error, installed: !error, pending: false });
    }
    for (const draft of snapshot.workspace.drafts) {
      try {
        const p = this.projects.readDraft(draft.id);
        const error = isDeepStrictEqual(p, this.checkedDrafts.get(p.id))
          ? this.failedUpdates.get(p.id) : widgetCardError(p);
        const saved = profiles.has(p.id) && snapshot.appearance.profiles.find(item => item.id === p.id);
        catalog.set(p.id, { id: p.id, name: p.name, error, installed: !!saved,
          pending: !saved || draftVersion(p) !== draftVersion(saved) });
      } catch (error: any) {
        catalog.set(draft.id, {
          id: draft.id,
          name: draft.id,
          error: String(error.message),
        });
      }
    }
    return withWidgetLayout({
      directory: this.directory,
      projects: [...catalog.values()],
      profiles: [...profiles.values()],
    }, this.instances(scope));
  }
  manage(scope: string, command: any) {
    this.scope(scope);
    if (command?.action === 'load') return this.load(scope);
    if (command?.action === 'docs') {
      const { profiles, ...workspace } = this.load(scope);
      const sdk = this.projects.sdkFiles(true);
      return {
        sdk,
        readme: fs.readFileSync(path.join(this.directory, 'WIDGETS.md'), 'utf8'),
        nativeEffects: sdk.nativeEffects,
        declarations: sdk.declarations,
        workspace,
      };
    }
    if (command?.action === 'read-draft') return this.projects.readDraft(command.id);
    if (command?.action === 'library-state') return this.projects.libraryState(command.projectId);
    if (command?.action === 'export-bundle') {
      if (command.server && this.projects.libraryState(command.projectId).token !== command.server.token)
        throw Error('appearance_conflict');
      return this.projects.exportBundle(command.projectId, { allowDraft: true, server: command.server });
    }
    if (command?.action === 'library-update') {
      // Keep every running instance on the reviewed version until the user applies this draft.
      const profile = this.projects.importBundle(command.data, { targetId: command.projectId });
      this.validateProject(profile);
      profile.revision = command.revision;
      this.projects.applyLibraryUpdate(profile, false, command.update, true);
      return { projectId: profile.id };
    }
    if (command?.action === 'import-bundle') {
      const profile = this.projects.importBundle(command.data, {
        keepAvailableId: true,
        prepareDraft: project => {
          this.validateProject(project);
          const names = new Set(this.load(scope).projects.map(item => item.name));
          const base = project.name;
          for (let copy = 2; names.has(project.name); copy++) {
            const suffix = ' (' + copy + ')';
            project.name = base.slice(0, 80 - suffix.length).trimEnd() + suffix;
          }
        },
      });
      return { projectId: profile.id };
    }
    if (command?.action === 'preview') return this.preview(command.projectId);
    if (command?.action === 'delete-project') {
      const id = command.projectId;
      if (!validId(id)) throw Error('widget_not_found');
      const snapshot = this.projects.load();
      // The library is shared by local accounts; remove its instances from every layout.
      const layouts = fs.existsSync(this.preferences.directory)
        ? fs.readdirSync(this.preferences.directory).filter(file => /^widget-[a-f0-9]{40}\.json$/.test(file)).map(file => {
          const storageId = file.slice(0, -5);
          return { storageId, instances: this.preferences.read(storageId).values.instances };
        }) : [];
      this.projects.change({ action: 'delete', id, revision: snapshot.appearance.revision });
      for (const layout of layouts) {
        if (!Array.isArray(layout.instances)) continue;
        const remaining = layout.instances.filter(item => !item || typeof item !== 'object' || Array.isArray(item) || item.projectId !== id);
        if (remaining.length !== layout.instances.length)
          this.preferences.request(layout.storageId, { operation: 'set', key: 'instances', value: remaining });
      }
      this.checkedDrafts.delete(id);
      this.failedUpdates.delete(id);
      return this.load(scope);
    }
    if (command?.action === 'install' || command?.action === 'apply') {
      const saved = this.projects.load().appearance.profiles.find(item => item.id === command.projectId);
      // A stale catalog must never turn “add installed” into publishing a draft.
      const profile = command.installedOnly ? saved : this.projects.readDraft(command.projectId);
      if (!profile) throw Error('widget_not_installed');
      if (command.action === 'apply' && command.version !== draftVersion(profile)) throw Error('widget_draft_changed');
      this.validateProject(profile);
      if (!isDeepStrictEqual(profile, saved)) {
        if (command.action === 'apply' && draftVersion(this.projects.readDraft(profile.id)) !== command.version)
          throw Error('widget_draft_changed');
        this.projects.save(profile, false);
      }
      if (!command.installedOnly) this.failedUpdates.delete(profile.id);
      if (command.updateOnly || command.action === 'apply' && this.instances(scope).some(item => item.projectId === profile.id)) return this.load(scope);
      const initial = command.initialLayout ?? DEFAULT_WIDGET_SIZE;
      const shape = normalizeWidgetShape(WIDGET_SHAPES.includes(initial.shape) ? initial.shape : 'auto');
      const size = {
        width: typeof initial.width === 'number' && Number.isFinite(initial.width) ? Math.max(WIDGET_MIN_SIZE.width, initial.width) : DEFAULT_WIDGET_SIZE.width,
        height: typeof initial.height === 'number' && Number.isFinite(initial.height) ? Math.max(WIDGET_MIN_SIZE.height, initial.height) : DEFAULT_WIDGET_SIZE.height,
      };
      const instances = this.instances(scope);
      instances.push({
        id: randomUUID(),
        projectId: profile.id,
        name: profile.name,
        x: 360 + (instances.length % 5) * 24,
        y: 150 + (instances.length % 5) * 24,
        width: size.width,
        height: size.height,
        sizing: 'fixed',
        shape,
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
              ? Math.max(WIDGET_MIN_SIZE.width, patch[field])
              : field === 'height'
                ? Math.max(WIDGET_MIN_SIZE.height, patch[field])
                : Math.max(0, patch[field]);
        }
      if (patch.sizing !== undefined) {
        if (patch.sizing !== 'content' && patch.sizing !== 'fixed') throw Error('widget_invalid_layout');
        instance.sizing = 'fixed';
      }
      if (patch.shape !== undefined) {
        if (patch.shape !== 'square' && !WIDGET_SHAPES.includes(patch.shape)) throw Error('widget_invalid_layout');
        instance.shape = normalizeWidgetShape(patch.shape);
        const preset = widgetPreset(instance.shape);
        if (patch.width === undefined) instance.width = preset.width;
        if (patch.height === undefined) instance.height = preset.height;
      }
      if (typeof patch.collapsed === 'boolean') instance.collapsed = patch.collapsed;
      if(patch.dockPosition!==undefined){if(typeof patch.dockPosition!=='number'||!Number.isFinite(patch.dockPosition))throw Error('widget_invalid_layout');instance.dockPosition=Math.max(0,Math.min(1,patch.dockPosition));}
      if (['floating', 'panel', 'top', 'composer-left', 'composer-right', 'desktop', 'tray', 'taskbar'].includes(patch.placement))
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
    return command.action === 'layout' ? { instances } : this.load(scope);
  }
  storageId(scope: string, instanceId: string) {
    if (!this.instances(scope).some((i) => i.id === instanceId)) throw Error('widget_not_found');
    return widgetStorageId(scope, instanceId);
  }
  private writeDocs() {
    fs.writeFileSync(path.join(this.directory, 'template.json'), JSON.stringify(widgetManifest('my-widget', 'Widget'), null, 2) + '\n');
    fs.writeFileSync(
      path.join(this.directory, 'WIDGETS.md'),
      `# Chatter widgets · Settings → Extensions → Widgets

${EXTENSION_CHOICES}

Find the requested ID in workspace.projects. To edit a draft, read sdk.draftsDirectory/<id>/theme.json first, then the entry and its relative imports using read_file. No directory listing is needed. Leave unrelated user projects alone. For new work choose a fresh ID and write the manifest and entry directly in sdk.draftsDirectory/<id>/.

## Choosing a simulation API

These are @chatter/ui imports available in defineWidget.controller() for App.tsx cards too. Before writing your own pathfinder, read the matching example with read_file({file_path: sdk.nativeEffects, ...sdk.sections.createCrowd}). Use the actual path and numbers from this result.

- Multiple residents walking around obstacles, queuing or sharing narrow passages: createCrowd. Keep one crowd in the controller, call step(dt) in useFrame (seconds), give agents distinct goals and send compact positions to view(). Choose the queue slots and service rules in your widget.
- One local route or collision map: useSpace. Travel across maps: world.travelBetween. Physical constraints: createPhysics. Ropes, webs and vines: world.createNetwork. Select the corresponding sdk.sections entry.

Before creating a widget, ask the user how they want to use it and wait for their answer unless they have already specified the intended use or explicitly left the choice to you. Ask one short question in their language. Offer relevant options in everyday terms, such as a playful desktop object, a compact Chatter card, or a full workspace pane. Allow a combination or another idea. Leave SDK details and pixel sizes to the implementation.

${DESKTOP_LAYERS}

Create .drafts/<id>/theme.json and the entry file beside it. Match id to the folder. This is the complete minimal manifest for a free-moving object without a card. Omitted theme styling uses Chatter defaults.

    ${JSON.stringify(widgetManifest('marker', 'Marker', 'effects.tsx'))}

Choose the relevant example in nativeEffects. Read that file and declarations using the local paths returned by get_widget_docs. Relative documentation links resolve under workspace.directory.

- Moving object: SpatialObject with draggable handles capture. Use onInteraction for clicks and ref.current?.travelTo(anchor, {movement:'direct', arcHeight:40, speed:700}) for a single hop over other objects. Pass the live message anchor. The SDK tracks it while scrolling and keeps the landing attached. No per-frame publishing or gesture offsets needed.
- Several copies sharing one moving object: let each publish its own SpatialObject with public properties. Choose one controller to draw the shared object for the whole trip. See "One shared prop" in docs/channels.md. Try installing a third copy during motion and removing the first.
- Flexible strands, webs and fabric: world.createNetwork() in SharedRuntime handles constraints, impulses and damping. For a mesh that springs back use {shapeMemory:0.03, damping:10, iterations:2} in local coordinates. Pin fixed edges with net.pin(). Keep the grip clear of toolbar buttons, which have priority over useInteraction. See "Flexible links, ropes and nets".
- For particles flowing out of a window use one SharedRuntime and publish positions. AttachedWindow with an owner id takes offsets from that window and tracks its movement, minimization and occlusion. For particles settling on the desktop, draw in the desktop wrapper using fromScreen in each view. Allow enough space below the emitter when drawing only inside Chatter.

For a card or pane set shell.language to "tsx" and shell.entry to "App.tsx". Import defineWidget from @chatter/ui and export the call directly with both controller and view. A plain card component export, an HTML entry or a card combined with effects.tsx fails validation. To repair an existing project, edit its draft, preview the result and let the user apply it. The saved source and instance layouts remain on disk.

Chatter handles placement, size, dragging and removal. Widget code handles content, navigation and any expand/collapse action inside that content. Chatter scopes styles to the card. Widget code runs as trusted local application code.

${CUSTOM_TOOL_GUIDANCE}

## One controller per instance

For a local map or pixel world use useSpace in controller(). It handles weighted paths, solid shapes, trip cancellation and projection through space.viewport. To share an entrance or a growing vine see [local navigation and collisions](docs/native-effects.md#local-coordinates-paths-and-collision-shapes). Keep the map private. Publish only the points or shapes that other extensions need.
For one trip across maps use world.travelBetween. For connections between anchors use [transitions](docs/native-effects.md#transitions-between-anchors). Discover shared paths with world.transitions(). Offer missing ones with build.propose in world.planRoute. Build only a selected proposal, then replan.
For a moving companion use travelTo with acceleration, braking, gaits and onMotion. For plants and resources use useNeeds. For object actions shared across projects see useInteractions and world.nearestInteraction in docs/native-effects.md.
For autonomous choices, memory and interruptions, use useBehavior in controller() or SharedRuntime. See [autonomous actions](docs/native-effects.md#autonomous-actions-and-reactions). Keep behavior in the controller across view changes.

    import React from 'react'
    import { defineWidget, WidgetSurface } from '@chatter/ui'

    export default defineWidget({
      render: 'controller',
      controller() {
        const [count, setCount] = React.useState(0)
        const [text, setText] = React.useState('')
        return { count, text, increment: () => setCount(n => n + 1), setText: (value: string) => setText(value) }
      },
      view({ count, text, increment, setText }) {
        return <WidgetSurface>
          <button onClick={increment}>{count}</button>
          <input aria-label="Note" defaultValue={text} onChange={event => setText(event.currentTarget.value)} />
        </WidgetSurface>
      }
    })

Moving the card between Chatter and the desktop, resizing it, switching chats or changing the active theme keeps its controller alive. A desktop card stays active while Chatter is in the tray. In controller() use space.viewport from useSpace for its current world bounds and space.onDesktop for its placement. No desktop access is needed for either. For a character, road or other drawing between cards, export the same view as WindowOverlay and DesktopOverlay, then check useScene().desktop before starting a trip outside Chatter. See docs/native-effects.md. Requests there require an existing grant. Collapsing or removing the instance stops its controller.

- controller() runs in the isolated shared runtime. Use React hooks and [shared hooks](docs/shared-sdk.md) here. Own timers, subscriptions, requests, selections and shared state in this function. Return JSON values and named actions as top-level fields. The snapshot, including action names, can contain up to 65,536 JSON characters. Each action call has the same limit. Pass JSON arguments, such as a selected ID or event.currentTarget.value. Actions return void to the view. Report results and errors through the next snapshot.
- Prefer render: 'controller' for simple cards. Write this literal directly in defineWidget. React runs both controller() and view() in the isolated runtime, including local components and hooks. Chatter projects their output and handles browser input. A complete tree must fit in 65,536 JSON characters. Use WidgetSurface, WidgetRow, Button, ordinary HTML text, lists, buttons, input, textarea and select. Use className, local CSS, plain style values and useWidget()?.layout (initially undefined). Use onClick, onChange, onInput, onFocus, onBlur, onKeyDown/up and onPointerDown/up. Read currentTarget.value or checked immediately. Input values may be combined within a frame. Events are data, without DOM nodes, preventDefault or pointer capture. Avoid refs, raw HTML, SVG, Canvas, URL styles and other SDK controls in this mode. Keep heavy computations in useWorkerTask or useComputeWorker.
- For direct DOM access, more controls, graphics or libraries that need the visible document, omit render. In this mode view(props) runs once the controller supplies data. Use useWidget() for layout, SDK controls for UI and CSS imports for styling. The view can remount during a move. Keep DOM code and view-only dependencies in components imported for the view. App.tsx module initialization runs in both environments. Controller imports support local modules, react, @chatter/ui, three, gsap and framer-motion.
- Use useThemeStorage in the controller for data needed after reopening. Put useClock, useTool, useToolResource, useToolCatalog, useThemeTools and useChannel in the controller. Read account data with {scope:'account'} or bind operations to the active conversation with {scope:'chat'}. Use refresh() for a manual reread, live:true for published resource changes or intervalMs when polling is needed.
- UI and chat hooks outside the shared SDK belong in view(). Run AI, tools and subscriptions in controller(). Check the tool catalog for permissions, available names and schemas. For work that must continue after Desktop exits, configure a server task once and read its result by task ID.

## Standalone spatial effects

Keep one SpatialObject mounted with depth="auto", anchorLoss="hold" and a stable id. Use the same view in WindowOverlay and DesktopOverlay for desktop access. Set width and height in screen units. In the controller choose a visible external ledge with world.nearestWindowEdge({x,y,size:{width,height}}) and fly with ref.current?.travelTo(hit.anchor,{movement:'fly'}) when a hit exists. The SDK handles pointer capture, layers and tracking. Direct local CSS imports work in visual layers.

Use inspect_ui({action:"open",surface:"widget",id:"my-widget",preset:"workspace"}) to inspect the effect in a sample chat. Open settings there to try a transition. A quick suggest_widget({id,screenshots:"full"}) also shows the demo. Desktop windows require a live test with permission. Keep the effects entry when testing.

For standalone graphics use shell.entry "effects.tsx" and export SharedRuntime and the desired layers. A card can also export named layers directly from App.tsx alongside its default defineWidget. Its controller() is already the shared controller. Read its returned data from useShared()?.state in a layer. Keep controller logic out of view().

Both use the [native effects SDK](docs/native-effects.md) with the same Background, Foreground, ContentOverlay, SettingsOverlay, WindowOverlay, DesktopOverlay and DesktopWallpaper as themes. For an optional bundled background use DesktopWallpaper with desktop permission. For a separate live wallpaper switch to get_theme_docs. Keep the widget manifest free of wallpaper:true. For a draggable object use SpatialObject in WindowOverlay. Export that component as DesktopOverlay too only when requested. This requires desktop permission. Controllers can also move visible message bubbles via ui.transform and ui.release, one owner per bubble. Put world.query, world.attach and useWorldObject in the controller. Share only public geometry and properties. Use channels for explicit messages to other projects.

## Responsive structure and reuse

A simple clock can stay in App.tsx. For complex widgets, use components/ for reusable readings, controls, item rows and detail panels. Keep parsing, formatting and non-UI helpers in lib/. Put shared theme tokens and base styles in global.css and import it once.

Read each resource once in controller() and pass values, callbacks and details to children in view(). Keep the same data source across all layouts. Resizing should only change presentation. Reuse the same controls and groups across arrangements.

Use flexbox or grid with gap, wrapping, minmax(0,1fr), flexible tracks and min-width:0/min-height:0. Use project-scoped BEM classes such as .device-card, .device-card__reading, .device-card__controls and .device-card--busy. Keep colors, fonts and spacing tokens in one stylesheet and reuse classes and modifiers. Keep global host controls intact. Custom visuals can reuse SDK behavior and theme tokens.

## Copyable starter

Create .drafts/example-clock and add these files. Keep the manifest id equal to the folder name and give the project a user-facing name. For a device picker and toggle, see .drafts/smart-home/App.tsx.

theme.json
\`\`\`json
${JSON.stringify(widgetManifest('example-clock', 'Часы'), null, 2)}
\`\`\`

App.tsx
\`\`\`tsx
${builtinWidgets[0].source.trimEnd()}
\`\`\`

## Choose the intended experience

Start with the user's goal. These are design directions, not required variants or new manifest flags. One defineWidget entry and controller can serve all placements.

- A playful or spatial object can draw freely with the overlay SDK. An overlay-only project needs no card or mini layouts. Check its motion and interactions on the intended surface.
- An everyday Chatter card can use the native components below. Design for the requested job and the sizes where it will be used. For a header or composer, choose one useful reading or action that fits.
- A workspace tool such as a notebook or dashboard can prioritize a resizable pane or a large screen. Use the extra room for lists, editing and details. In a narrow slot a concise summary or a cue to open the workspace can suffice. A full editor in miniature is unnecessary.

Chatter handles docking. The user can drag a card to a workspace edge or corner, choose Move to workspace in its menu, or expand the pane. useWidget()?.layout.placement is "workspace" in a pane. Use actual width and height to decide what fits, including in a narrow split. Keep ongoing work in controller().
For card size use useWidget()?.layout or a ref on your own root. Prefer the widgetViewport container queries below. Check short heights with menus, paused and end states open. Reserve room for actions or switch to a summary when the full scene cannot fit. For timed controls see sdk.testing before changing any timing for a test.

## Layout and controls

To match Chatter's design, use the shared controls below and the theme variables supplied by the host. Custom CSS can use var(--bg-primary), var(--text-primary), var(--accent) and font:var(--font-ui). See [the complete variable list and CSS example](docs/ui-components.md#theme-variables) for supported names and their purpose. These values follow Chatter's current light or dark theme.

- Start with WidgetSurface, WidgetRow and WidgetMetric from @chatter/ui. Put the primary input in WidgetSurface controls and compact actions such as Toggle in actions. The heading title and icon are optional.
- Use Select for choice lists, Button for actions, Toggle for confirmed binary state, and WidgetSlider for ranges. Label controls, including when a short layout hides a visible label. Native controls use the app's typography, colors and focus styles automatically. Share these components across placements and use widget CSS only for project-specific presentation.
Chatter owns the rectangle. The widget fills the available width and height and adapts its contents with responsive CSS. The host never resizes a widget to match its rendered contents. There is no mandatory full/mini renderer, no need to ask the host for a format, and no need to make separate apps for the four sizes.

Card presets in settings, window menus and preview are optional reference sizes:

| Size | Starting rectangle | Design guidance |
| --- | --- | --- |
| Mini | 96 × 72 px | Main useful reading/item and its primary action. Keep labels short. |
| Strip | 280 × 48 px | One horizontal row, concise readings and controls. |
| Compact | 180 × 120 px | Small card with the primary reading and a useful control group. |
| Full | 320 × 240 px initially | Full card with details and navigation. The user can enlarge it freely; there is no widget-specific maximum. |

These are starting rectangles and approximate design targets, not exact CSS breakpoints. Users can stretch widgets and the available screen or dock can constrain the rectangle. For a header card, consider intermediate sizes such as a wide shallow 196 × 64 slot. Judge space by both width and height. Keep essential actions available as labels and secondary details are reduced.

Use flex/grid and responsive container queries to rearrange the same components. Widget CSS media queries are scoped to the widget viewport; the named widgetViewport size container is also available. For example:

\`\`\`css
.device-card { display:flex; flex-direction:column; inline-size:100%; block-size:100%; min-inline-size:0; min-block-size:0; gap:8px; }
.device-card__body { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; flex:1; min-block-size:0; }
.device-card__controls { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
@container widgetViewport (max-height: 64px) and (min-width: 200px) {
  .device-card { flex-direction:row; align-items:center; }
  .device-card__body { display:flex; align-items:center; }
}
@container widgetViewport (max-width: 140px) {
  .device-card__body { grid-template-columns:minmax(0,1fr); }
  .device-card__secondary { display:none; }
}
\`\`\`

- useWidget()?.layout.width and height are read-only actual geometry when JS needs it. Render responsively from those values or CSS queries. Old shape/placement fields remain compatibility metadata, not separate renderers you must implement.
- Do not derive a desired outer size from content or send geometry requests. Legacy widget.json defaultSize/sizing do not control the host rectangle; new widgets start with Chatter's full preset. The SDK reports fixed sizing.
- Fill the assigned rectangle. A long list/body gets its own flexible scroll region; it must not grow or shrink the host. WidgetSurface supplies native styling and simple layout helpers; custom content still needs responsive CSS.
- The same entry and SDK work inside Chatter and on the desktop. Users choose placement and size. Do not branch into a different data implementation for an external window.
- When undocked, the card expands to its floating size. The view adapts to it. Keep in-flight tool requests and current values in controller(). Use useThemeStorage for durable values and await meta.flush() when an action must finish saving before closing.

## Interaction and overflow

- Decide the useful job of each size before writing it. A smaller widget should preserve the main reading or item and the action the user needs. A status badge, refresh control and total count alone are appropriate only when they fulfil the requested purpose. Remove secondary labels and decoration before removing the useful content.
- For a collection, keep every loaded item reachable. In a small preview, show one item with labelled Previous/Next controls and its position among the loaded items. In a full card, normally render the loaded list in a scrollable region. Slicing the array silently is not scrolling. If data is paginated, distinguish loaded items, total items and the current page; a total count is not an unread count unless the source says so.
- Give the actual scrolling region min-height:0 and overflow-y:auto inside a bounded flex/grid layout. Keep headers and primary actions outside it. Avoid competing outer and inner scrollbars. Keep the list bounded by the assigned rectangle; content must never change the host size.
- Controls with the same role in one toolbar should use the same box size and aligned centers. A compact account/device badge can be a single initial with a full-name tooltip and accessible name. Give it a fixed flex basis so it cannot stretch into an empty button. Do not duplicate the initial beside the same name. Keep Select addresses/labels on one line with ellipsis and keep its trigger proportional to adjacent controls.
- Make icon actions recognizable and label them with title and aria-label. Refresh rereads data; Previous/Next changes the displayed item; Expand/Collapse changes the content view. These are distinct actions. Preserve the selected item when returning from its details. Disable navigation at the ends or make wrapping explicit.
- Chatter does not automatically expand arbitrary custom content into a reader. Implement the detail view and an obvious Back/Close action. A dialog or popover may escape the embedded card inside the current application window, but cannot extend beyond a separate Windows window or resize it automatically. Provide a usable reader for that window's available space rather than assuming it has the main chat viewport.

Use SortableList from @chatter/ui for reorderable cards and rows (docs/drag-and-drop.md).
Use VirtualList for long lists. It owns scrolling. Give it flex:1 and min-height:0 under the toolbar.
Use useTools and ToolViewport for existing tools (docs/tool-surfaces.md). The host manages the widget's
workspace placement. A drag inside a widget reorders its own content.

For a collection, use a flex column filling the assigned height, a nonshrinking toolbar, and a body with flex:1, min-height:0 and overflow-y:auto. Share its row component with the small item preview. Do not silently discard items to make them fit.

## Preview and apply

Run suggest_widget({id,checkOnly:true}) for build diagnostics before offering a draft. For standalone effects.tsx this also checks TypeScript against the bundled SDK. Request screenshots separately to check rendering. Call suggest_widget({id}) to offer the draft. Only the user applies it. Installed widgets keep their last applied version. Open previews refresh when draft files change. Cards have size controls and a resize handle.

To inspect the rendered draft yourself, call suggest_widget({id, screenshots:"all"}). Use screenshots:"mini", "strip", "compact" or "full" for one size. Chatter renders a separate hidden instance using the actual DOM widget renderer, current theme and shared SDK; it captures the whole widget viewport. The user's window, zoom, manual preview and installed preferences are untouched. No terminal, localhost server or custom script is needed. Vision-capable models receive the images directly; their tool schema has no question parameter. For non-vision models, question specifies the task for the configured vision helper. wait_ms (0–5000, default 800) allows time for data/animations; a snapshot may still show loading. Build/runtime errors and cancellation return diagnostics. A screenshots request only inspects the draft: it never sends a proposal, even when checkOnly is omitted or false, and never applies it. Real SDK requests use the same workspace controllers and permissions as visible widgets. After checking, call suggest_widget({id}) to offer the draft to the user.

Inspect sizes relevant to the request. The four examples are optional checks. Use the same entry and SDK components for the preview and installed widget. Preview preferences are isolated from installed instance preferences. Normal tool permissions and confirmations still apply to real actions in the preview.

## SDK and files

Read [the component reference](docs/ui-components.md) and the generated chatter-ui.d.ts for the shared controls. In view(), read layout with useWidget() and individual workspace values with useChatterState({select:s=>s.dark}). Keep useConversation() in the component showing the conversation. For long file lists, logs or custom feeds use VirtualList from @chatter/ui with items, getKey and renderItem. For chat history, pass its result to <MessageList conversation={chat} Message={Message}/> from @chatter/ui. Message receives {id,message}. The list loads on demand and virtualizes distant rows by default.
The shared chat and settings controllers use the app's normal permissions, scope checks and action guards. A widget can display useNotifications() and useConfirmations() data while Chatter handles its native notification and approval UI.

Before offering a complex widget, test its actual draft with inspect_ui: open surface:"widget", inspect the screenshot and element refs, click controls, fill fields and scroll as appropriate. For a pane, try inspect_ui({action:"open",surface:"widget",id:"my-widget",preset:"workspace"}) (960 × 640), then inspect_ui({action:"resize",session_id:"...",width:480,height:720}) to check a split. Width and height can also override a preset on open. Pick mini, strip, compact or full to return to a card. Continue in the same session; use fresh snapshot_id/refs after every action, then close. After editing source, reopen. See docs/testing-ui.md for complete examples, sample data and limits. Compilation alone does not verify interaction or appearance. Tests do not apply the widget.

Additional browser libraries use the same host preparation as shells. See docs/packages.md. get_widget_docs returns packages.builtins and packages.downloadsAllowed. The global download switch is in Settings > Shells.

In view(), a d20 indicator can use useDice() from @chatter/ui for enabled/value/status/rolling/mode and setMode()/cycleMode(). It reuses the native chat roll and selector. See docs/chat-sdk.md for states and availability.

In view(), a speech indicator can read useSpeech().status and useSpeechLevel(messageId?) from @chatter/ui. Desktop, taskbar and tray widgets follow the current conversation in the main Chatter window. Render a resting state for null, including with a system voice that provides no audio samples. A silent sample can be zero. Pause, resume and stop are available in the main Chatter window. See [chat SDK](docs/chat-sdk.md).

A visible installed widget is identifiable by name, projectId and instanceId. To publish optional public JSON or local rectangles to a native theme, call useProperties and useRegions inside view() (docs/channels.md).
For an interactive object, set id and properties on SpatialObject to publish its current bounds automatically, including while dragging. For a custom drawing publish via useWorldObject instead. Register useChannel in SharedRuntime. Find a matching object with world.query({ kind: 'object', excludeSelf: true, properties: { habitat: 'pond' } }). When pond?.peer is present, await channels.emit('fishing', 'catch', payload, pond) addresses that exact copy. See docs/channels.md for retries and multiple instances.
The peer on a visible card anchor belongs to its view. If another extension checks that exact peer, send and receive those channel events in the view. A controller channel can have a different peer for the same instanceId.
For direct events between widgets, shells and native themes, use useChannel and channels from @chatter/ui. See [channels](docs/channels.md).
To expose an action to the main chat, use useThemeTools. See [custom tools](docs/custom-tools.md). Place an existing native tool in the widget with ToolViewport. See [native tool surfaces](docs/tool-surfaces.md). For widget-local sound or music, use useThemeAudio with project assets and the app's shared effect preferences. See [effects and audio](docs/effects.md).

### Direct tools and local state

In controller(), use useToolCatalog() to look up original tool names and argument schemas. useTool(name, {scope:'account'}).run(args) performs an account action. useToolResource(name,args,{scope:'account',enabled,intervalMs}) refreshes a read while visible. For a tool bound to the open conversation use {scope:'chat'}. Account permissions and standard confirmations apply. A tool call returns {ok:true,value} or {ok:false,error}. Check the tool-specific status inside value. [Tool reference](docs/runtime-tools.md)

useThemeStorage(key, initial) returns [value, setValue, meta] for JSON saved locally in this widget instance and account. Wait for meta.ready before acting on a saved selection or deciding that data is missing. To cache a local lookup across launches, save its successful value, query inputs and timestamp together; choose the refresh policy the user requested. A server-owned resource already has an authoritative source and can be reread on mount.

### AI inside a widget

Use useAgent() in controller(). It stays active between projections. Return display fields and named start and stop actions. It uses the account's model access and quota. Supply the input and any system instructions explicitly. Render the streamed agent.text and agent.status immediately. agent.reasoning is an optional provider stream. Use agent.stop() to cancel the current request and keep partial output, or agent.clear() to cancel and reset the display. Start requests from a user action or an explicitly enabled routine.

\`\`\`tsx
import React from 'react';
import { Button, WidgetSurface, defineWidget, useAgent } from '@chatter/ui';

export default defineWidget({
  controller() {
    const { ready, running, text, error, run, stop } = useAgent();
    return { ready, running, text, error, stop, start: () => run({
      input: 'Suggest one idea for a short creative writing exercise.',
      systemPrompt: 'Reply in two sentences.', maxTokens: 512,
    }) };
  },
  view(agent) {
    return (
      <WidgetSurface actions={agent.running && <Button onClick={agent.stop}>Stop</Button>}
        controls={<Button disabled={!agent.ready || agent.running}
          onClick={agent.start}>Suggest an exercise</Button>}>
        <div aria-busy={agent.running}>{agent.text}</div>
        {agent.error && agent.error !== 'ai_canceled' && <small role="alert">{agent.error}</small>}
      </WidgetSurface>
    );
  },
});
\`\`\`

agent.run(options, signal?) returns {ok:true,value:{text,aborted,usage}} or {ok:false,error}. For a text-only request you can set name, modelId, reasoningLevel and maxTokens and display streamed text and reasoning. For an agent that needs tools, pass tools (names from the available catalog) and optionally maxLoops (1–50, default 20). Tool runs follow the runtime tool permissions and confirmations and deliver the answer on completion. See docs/ai.md for supported options. One hook runs one request at a time; stop() cancels it.

For predicate probabilities use useDecision().run({input,questions}) with questions as [{id,question}]. For owned images use useImageGenerator().generate({prompt,aspectRatio,references}) and display image.preview.source. These controllers also expose stop() and clear(). [The AI guide](docs/ai.md) and ai-sdk.d.ts define their results, status fields and provider limits.

### Displaying a background task

Use schedule_task once during setup when the work should run on the server. With response_format:"json", a successful call returns task_id and next_run_at (Unix seconds). Keep the ID with useThemeStorage, or choose an existing task from get_my_tasks({response_format:"json"}). A regular chat can use target_chat_id "current_chat" in its own personal conversation. A global widget that sets up delivery supplies a specific personal chat ID or uses target_mode "new_chat". Use get_my_tasks and update_my_task when editing an existing schedule. For a widget-only AI result, choose task_type "ai_instruction", notify_mode "never" and describe the result to save in payload. The scheduler records the final result without posting a chat message. last_success contains the latest successful output even when a later run failed; latest_run reports that failure.

The following component reads the current result and lets the user choose a different task. live:true rereads after a matching server change or reconnection. refresh() reads the result again. Scheduling, executing a task and sending a message are separate actions.

\`\`\`tsx
import React from 'react';
import { Button, Select, WidgetSurface, defineWidget, useThemeStorage, useToolResource } from '@chatter/ui';

type Tasks = { tasks: { id: number; payload: string }[] };
type Result = {
  error?: string;
  latest_run?: { status: 'done' | 'error'; error: string | null } | null;
  last_success?: { result_text: string } | null;
};

export default defineWidget({
  controller() {
    const [id, setId, storage] = useThemeStorage('taskId', '');
    const list = useToolResource<Tasks>('get_my_tasks',
      { status: 'all', limit: 50, response_format: 'json' }, { scope: 'account' });
    const result = useToolResource<Result>('get_task_result', { task_id: Number(id) }, {
      scope: 'account', enabled: storage.ready && Boolean(id), live: true,
    });
    const options = (list.data?.tasks ?? []).map(task => ({
      value: String(task.id), label: task.payload.slice(0, 100),
    }));
    const text = result.data?.last_success?.result_text ?? '';
    return {
      id, options, ready: storage.ready, loading: list.loading, running: result.running,
      setId: (value: string) => setId(value), refresh: result.refresh,
      error: storage.error || result.error || result.data?.error || result.data?.latest_run?.error || list.error,
      pending: result.data?.latest_run === null, text: text.slice(0, 16000), truncated: text.length > 16000,
    };
  },
  view({ id, options, ready, loading, running, setId, refresh, error, pending, text, truncated }) {
    return (
      <WidgetSurface controls={<Select ariaLabel="Задача" placeholder="Выберите задачу"
        options={options} value={id} onChange={setId} disabled={!ready || !options.length} />}
        actions={<Button disabled={!id || running} onClick={refresh}>Обновить</Button>}>
        {text && <div>{text}{truncated && '… (показано начало)'}</div>}
        {error && <small role="alert">{error}</small>}
        {pending && <small>Задача ещё не выполнялась</small>}
        {!loading && !error && !options.length && <small>Сохранённых задач нет</small>}
      </WidgetSurface>
    );
  },
});
\`\`\`

THEMES.md documents the manifest, allowed imports, project limits and local assets. Keep project files and README.md in .drafts/<id>. Chatter manages .saved, .state.json and widget instance storage. Follow the widget entry rules in WIDGETS.md for every widget.

## Editing
Draft edits refresh an open preview but never publish automatically. suggest_widget({id}) offers Preview and Apply; Settings → Extensions → Widgets also shows pending updates. Apply publishes the reviewed version to installed instances, keeping their placement, size and saved preferences. A newly added widget starts with the rectangle selected in preview (Full by default). A changed draft must be reviewed again before it can be applied. Invalid or incomplete drafts keep the current installed version. A runtime error stays within its own widget and offers restart/remove.
`,
    );
  }
}
