import { DEVICE_SCOPE } from './storage-identity';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CUSTOM_TOOL_GUIDANCE } from './theme-custom-tools-documentation';
import { DESIGN_FROM_BRIEF, DESKTOP_LAYERS, EXTENSION_CHOICES } from './extension-documentation';
import { WIDGET_EXAMPLES, WIDGET_GUIDES } from './widget-documentation';
import { LocalAppearanceStore, widgetIcon, fingerprint as draftVersion } from './local-appearance';
import { newAppearance, type AppearanceProfile } from './appearance-schema';
import { isDeepStrictEqual } from 'node:util';
import { overlayOnly, withWidgetLayout, type WidgetProfile } from './widget-effects';
import { buildEmbeddedWidget, runtimeWidgetProfile, widgetCardError } from './embedded-widgets';
import { ThemeStorage } from './theme-storage';
import { builtinClock } from './builtin-clock';
import { builtinSmartHome } from './builtin-smart-home';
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
  projects: Array<{ id: string; name: string; error?: string; pending?: boolean; installed?: boolean; builtin?: boolean; icon?: string }>;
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
const builtinWidgets = [builtinClock, builtinSmartHome];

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
  private readonly examples: Record<string, string>;
  private readonly guides: Record<string, string>;
  private readonly checkedDrafts = new Map<string, AppearanceProfile>();
  private readonly failedUpdates = new Map<string, string>();
  constructor(
    readonly directory: string,
    stateDirectory: string,
    starterDirectory?: string,
  ) {
    const { light, dark, typography, geometry, background, motion } = newAppearance();
    this.projects = new LocalAppearanceStore(directory, { light, dark, typography, geometry, background, motion });
    this.preferences = new ThemeStorage(stateDirectory);
    const examples = { ...WIDGET_EXAMPLES, ...Object.fromEntries(builtinWidgets.map(w => [w.id, w.source])) };
    this.examples = Object.fromEntries(Object.entries(examples).map(([id, source]) =>
      [id, this.projects.writeSdkFile(id + '.tsx', source)]));
    this.guides = Object.fromEntries(Object.entries(WIDGET_GUIDES).map(([id, text]) =>
      [id, this.projects.writeSdkFile('widget-' + id + '.md', text)]));
    this.writeDocs();
    const bundled: AppearanceProfile[] = [];
    for (const widget of builtinWidgets) {
      const { id, name, defaultSize, source } = widget;
      const location = path.join(directory, '.drafts', id);
      const exists = fs.existsSync(location);
      if (exists) this.upgradeBuiltinDraft(widget, location);
      const profile = widgetManifest(id, name);
      const starter = {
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
      };
      if (starterDirectory) bundled.push(starter);
      else if (!exists && !this.projects.wasDeleted(id)) this.projects.writeDraft(starter);
    }
    if (starterDirectory) this.projects.installStarters(starterDirectory, profile => this.validateProject(profile), bundled);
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
    return widgetStorageId(DEVICE_SCOPE, 'layout');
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
  recoverLayout(source: string, target: string, storage: ThemeStorage) {
    const saved = this.preferences.read(widgetStorageId(source, 'layout')).values.instances;
    if (!Array.isArray(saved)) return 0;
    const instances = this.instances(target);
    let count = 0;
    for (const item of saved as unknown as WidgetInstance[]) {
      if (!item || !validId(item.id) || !validId(item.projectId)) continue;
      const existing = instances.find(instance => instance.id === item.id);
      if (existing && existing.projectId !== item.projectId) continue;
      if (!existing) { instances.push(item); count++; }
      count += storage.copyMissing(widgetStorageId(source, item.id), widgetStorageId(target, item.id));
    }
    if (count) this.save(target, instances);
    return count;
  }
  load(scope: string): WidgetSnapshot {
    const snapshot = this.projects.load();
    // Keep incompatible sources and layouts on disk for manual repair. Only a
    // supported saved entry may reach a widget window or a running controller.
    const profiles = new Map<string, WidgetProfile>();
    const catalog = new Map<string, WidgetSnapshot['projects'][number]>();
    const builtins = new Set(snapshot.workspace.profiles.filter(p => p.builtin).map(p => p.id));
    for (const saved of snapshot.appearance.profiles) {
      const profile = runtimeWidgetProfile(saved);
      const error = widgetCardError(profile);
      if (!error) profiles.set(saved.id, profile);
      catalog.set(saved.id, { id: saved.id, name: saved.name, icon: widgetIcon(saved), error, installed: !error, pending: false });
    }
    for (const draft of snapshot.workspace.drafts) {
      try {
        const p = this.projects.readDraft(draft.id);
        const error = isDeepStrictEqual(p, this.checkedDrafts.get(p.id))
          ? this.failedUpdates.get(p.id) : widgetCardError(p);
        const saved = profiles.has(p.id) && snapshot.appearance.profiles.find(item => item.id === p.id);
        catalog.set(p.id, { id: p.id, name: p.name, icon: widgetIcon(saved || p), error, installed: !!saved,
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
      projects: [...catalog.values()].map(item => builtins.has(item.id) ? { ...item, builtin: true } : item),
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
        sdk: { ...sdk, examples: this.examples, guides: this.guides },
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

${DESIGN_FROM_BRIEF}

Before creating a widget, ask the user how they want to use it and wait for their answer unless they have already specified the intended use or explicitly left the choice to you. Ask one short question in their language. Offer relevant options in everyday terms, such as a playful desktop object, a compact Chatter card, or a full workspace pane. Allow a combination or another idea. Leave SDK details and pixel sizes to the implementation.

## Entry and templates

Use read_file on sdk.template for the App.tsx manifest. Give your copy a fresh id and name. For an existing draft preserve its files and entry. Relative guide paths resolve under workspace.directory.

For a card or pane set shell.language to "tsx" and shell.entry to "App.tsx". Import defineWidget from @chatter/ui and export the call directly with both controller and view. A plain card component export, an HTML entry or a card combined with effects.tsx fails validation. To repair an existing project, edit its draft, preview the result and let the user apply it. The saved source and instance layouts remain on disk.

Chatter handles placement, size, dragging and removal. Widget code handles content, navigation and any expand/collapse action inside that content. Chatter scopes styles to the card. Widget code runs as trusted local application code.

## One controller per instance

    import React from 'react'
    import { defineWidget, WidgetSurface } from '@chatter/ui'

    export default defineWidget({
      render: 'controller',
      controller() { return {} },
      view() { return <WidgetSurface /> }
    })

Moving the card between Chatter and the desktop, resizing it, switching chats or changing the active theme keeps its controller alive. A desktop card stays active while Chatter is in the tray. In controller() use space.viewport from useSpace for its current world bounds and space.onDesktop for its placement. No desktop access is needed for either. For a character, road or other drawing between cards, export the same view as WindowOverlay and DesktopOverlay, then check useScene().desktop before starting a trip outside Chatter. See docs/native-effects.md. Requests there require an existing grant. Collapsing or removing the instance stops its controller.

- controller() runs in the isolated shared runtime. Use React hooks and [shared hooks](docs/shared-sdk.md) here. Own timers, subscriptions, requests, selections and shared state in this function. Return JSON values and named actions as top-level fields. The snapshot, including action names, can contain up to 65,536 JSON characters. Each action call has the same limit. Pass JSON arguments, such as a selected ID or event.currentTarget.value. Actions return void to the view. Report results and errors through the next snapshot.
- Prefer render: 'controller' for simple cards. Write this literal directly in defineWidget. React runs both controller() and view() in the isolated runtime, including local components and hooks. Chatter projects their output and handles browser input. A complete tree must fit in 65,536 JSON characters. Use WidgetSurface, WidgetRow, Button, ordinary HTML text, lists, buttons, input, textarea and select. Use className, local CSS, plain style values and useWidget()?.layout (initially undefined). Use onClick, onChange, onInput, onFocus, onBlur, onKeyDown/up and onPointerDown/up. Read currentTarget.value or checked immediately. Input values may be combined within a frame. Events are data, without DOM nodes, preventDefault or pointer capture. Avoid refs, raw HTML, SVG, Canvas, URL styles and other SDK controls in this mode. Keep heavy computations in useWorkerTask or useComputeWorker.
- For direct DOM access, more controls, graphics or libraries that need the visible document, omit render. In this mode view(props) runs once the controller supplies data. Use useWidget() for layout, SDK controls for UI and CSS imports for styling. The view can remount during a move. Keep DOM code and view-only dependencies in components imported for the view. App.tsx module initialization runs in both environments. Controller imports support local modules, react, @chatter/ui, three, gsap and framer-motion.
- Use useThemeStorage in the controller for data needed after reopening. Put useClock, useTool, useToolResource, useToolCatalog, useThemeTools and useChannel in the controller. Read account data with {scope:'account'} or bind operations to the active conversation with {scope:'chat'}. Use refresh() for a manual reread, live:true for published resource changes or intervalMs when polling is needed.
- UI and chat hooks outside the shared SDK belong in view(). Run AI, tools and subscriptions in controller(). Check the tool catalog for permissions, available names and schemas. For work that must continue after Desktop exits, configure a server task once and read its result by task ID.

## Read only what the task needs

Use read_file with the exact path in sdk. The following optional sources demonstrate one mechanism each. Start with the guide when you need an API rule. Open a source only if you need working code.

- sdk.examples.counter — state, an action and editable input across projections.
- sdk.examples.clock — clock faces, adaptive layouts, hover animation and saved preferences.
- sdk.examples["smart-home"] — account tools, device selection, readings and power controls.
- sdk.examples.agent — streaming, cancellation and errors with useAgent.
- sdk.examples.task — choose a scheduled task and read its latest result.

These are bundled references. Write your own files under sdk.draftsDirectory/<new-id>/ and leave the templates and existing drafts untouched.

## Responsive structure and reuse

Chatter owns the rectangle. The widget fills the available width and height and adapts its contents with responsive CSS. The host never resizes a widget to match its rendered contents. There is no mandatory full/mini renderer, no need to ask the host for a format, and no need to make separate apps for the four sizes. Read sdk.guides.layout for presets, docking, container queries, collections, scrolling and accessible controls. Keep the primary content and actions usable at small sizes. Read sdk.components for optional SDK controls and theme variables.

A simple clock can stay in App.tsx. For complex widgets, use components/ for reusable readings, controls, item rows and detail panels. Keep parsing, formatting and non-UI helpers in lib/. Put shared theme tokens and base styles in global.css and import it once.

Read each resource once in controller() and pass values, callbacks and details to children in view(). Keep the same data source across all layouts. Resizing should only change presentation. Reuse the same controls and groups across arrangements.

Use flexbox or grid with gap, wrapping, minmax(0,1fr), flexible tracks and min-width:0/min-height:0. Use project-scoped BEM classes such as .device-card, .device-card__reading, .device-card__controls and .device-card--busy. Keep colors, fonts and spacing tokens in one stylesheet and reuse classes and modifiers. Keep global host controls intact. Custom visuals can reuse SDK behavior and theme tokens.

## Layers and simulations

Create .drafts/<id>/theme.json and the entry file beside it. Match id to the folder. This is the complete minimal manifest for a free-moving object without a card. Omitted theme styling uses Chatter defaults.

    ${JSON.stringify(widgetManifest('marker', 'Marker', 'effects.tsx'))}

For standalone graphics use shell.entry "effects.tsx" and export SharedRuntime and the desired layers. A card can also export named layers directly from App.tsx alongside its default defineWidget. Its controller() is already the shared controller. Read its returned data from useShared()?.state in a layer. Keep controller logic out of view().

Use sdk.guides.spatial for characters, local maps, collisions, crowd navigation and connections. For a specific API read just its section, e.g. read_file({file_path: sdk.nativeEffects, ...sdk.sections.createCrowd}). Use the actual path and numbers in the result. A standalone widget stays independent of themes. Desktop access requires permission and a live desktop test.

${DESKTOP_LAYERS}

## Data, tools and permissions

Use sdk.guides.services for chat, audio, cross-project channels, useToolResource, useAgent and schedule_task. Wait for useThemeStorage readiness before acting on saved choices. Start AI requests only from a user action or an explicitly enabled routine. Check availability and the response status in addition to the tool call result. See docs/runtime-tools.md for schemas, permissions and approvals.

${CUSTOM_TOOL_GUIDANCE}

Additional browser libraries use the same host preparation as shells. See docs/packages.md. get_widget_docs returns packages.builtins and packages.downloadsAllowed. The global download switch is in Settings > Shells.

## Preview and apply

Run suggest_widget({id,checkOnly:true}) for build diagnostics before offering a draft. For standalone effects.tsx this also checks TypeScript against the bundled SDK. Request screenshots separately to check rendering. Call suggest_widget({id}) to offer the draft. Only the user applies it. Installed widgets keep their last applied version. Open previews refresh when draft files change. Cards have size controls and a resize handle.

To inspect the rendered draft yourself, call suggest_widget({id, screenshots:"all"}). Use screenshots:"mini", "strip", "compact" or "full" for one size. Chatter renders a separate hidden instance using the actual DOM widget renderer, current theme and shared SDK; it captures the whole widget viewport. The user's window, zoom, manual preview and installed preferences are untouched. No terminal, localhost server or custom script is needed. Vision-capable models receive the images directly; their tool schema has no question parameter. For non-vision models, question specifies the task for the configured vision helper. wait_ms (0–5000, default 800) allows time for data/animations; a snapshot may still show loading. Build/runtime errors and cancellation return diagnostics. A screenshots request only inspects the draft: it never sends a proposal, even when checkOnly is omitted or false, and never applies it. Real SDK requests use the same workspace controllers and permissions as visible widgets. After checking, call suggest_widget({id}) to offer the draft to the user.

Inspect sizes relevant to the request. The four examples are optional checks. Use the same entry and SDK components for the preview and installed widget. Preview preferences are isolated from installed instance preferences. Normal tool permissions and confirmations still apply to real actions in the preview.

Before offering a complex widget, test its actual draft with inspect_ui: open surface:"widget", inspect the screenshot and element refs, click controls, fill fields and scroll as appropriate. For a pane, try inspect_ui({action:"open",surface:"widget",id:"my-widget",preset:"workspace"}) (960 × 640), then inspect_ui({action:"resize",session_id:"...",width:480,height:720}) to check a split. Width and height can also override a preset on open. Pick mini, strip, compact or full to return to a card. Continue in the same session; use fresh snapshot_id/refs after every action, then close. After editing source, reopen. See docs/testing-ui.md for complete examples, sample data and limits. Compilation alone does not verify interaction or appearance. Tests do not apply the widget.

When a new look was requested, compare the rendered layout, colors, typography and visual hierarchy against the brief. If only the palette changed, revisit the composition before offering the draft.

Optional widget icon: put a square PNG in assets/icon.png (128–256 px, under 8 MiB). Chatter also detects assets/icon.webp and assets/icon.jpg. To reuse an image set "icon": "assets/face.png" in widget.json, preserving preview and other keys. For original art use the chatter-drawing skill. No URLs or SVG. Without an icon Chatter captures a sample preview on upload.

THEMES.md documents the manifest, allowed imports, project limits and local assets. Keep project files and README.md in .drafts/<id>. Chatter manages .saved, .state.json and widget instance storage. Follow the widget entry rules in WIDGETS.md for every widget.

## Editing
Draft edits refresh an open preview but never publish automatically. suggest_widget({id}) offers Preview and Apply; Settings → Extensions → Widgets also shows pending updates. Apply publishes the reviewed version to installed instances, keeping their placement, size and saved preferences. A newly added widget starts with the rectangle selected in preview (Full by default). A changed draft must be reviewed again before it can be applied. Invalid or incomplete drafts keep the current installed version. A runtime error stays within its own widget and offers restart/remove.
`,
    );
  }
}
