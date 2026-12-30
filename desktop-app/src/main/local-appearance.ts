import { usesWallpaper, type WallpaperSelection } from './wallpaper-selection';
import {UI_COMPONENT_TYPES,UI_PRIMITIVE_TYPES,SELECT_CONTROL_TYPES,UI_COMPONENT_EXPORTS} from './ui-components-declarations';
import {RUNTIME_TOOLS_GUIDE} from './runtime-tools-documentation';
import {RUNTIME_SDK_TYPES,RUNTIME_SERVICES_TYPES,RUNTIME_SDK_UI_EXPORTS} from './runtime-sdk-declarations';
import {TOOL_SURFACES_EXAMPLES} from './theme-tool-surfaces-documentation';
import {TOOL_SURFACES_SDK_TYPES,TOOL_SURFACES_TYPES,TOOL_SURFACES_UI_EXPORTS} from './theme-tool-surfaces-sdk-declarations';
import {SETTINGS_INTEGRATIONS_SDK_TYPES,SETTINGS_INTEGRATIONS_CONTRACT_TYPES,SETTINGS_IMPORT_TYPES,SETTINGS_LOCAL_MCP_TYPES,SETTINGS_INTEGRATIONS_UI_EXPORTS} from './theme-settings-integrations-sdk-declarations';
import { APPEARANCE_LABEL_KEYS } from './appearance-shell-types';
import { APPEARANCE_CSS_BYTES } from './appearance-styles';
import { THEME_README, THEME_STYLE_EXAMPLES, THEME_GUIDES, THEME_SETTINGS_EXAMPLES, THEME_CHAT_SDK_EXAMPLES, NATIVE_EFFECT_SECTIONS } from './theme-documentation';
import {SETTINGS_SDK_TYPES,SETTINGS_STORE_TYPES,SETTINGS_SDK_UI_EXPORTS} from './theme-settings-sdk-declarations';
import {CHAT_SDK_TYPES,CHAT_STORE_TYPES,CHAT_SDK_UI_EXPORTS} from './theme-chat-sdk-declarations';
import {EFFECTS_SDK_TYPES,EFFECTS_CONTRACT_TYPES,BEHAVIOR_TYPES} from './theme-effects-sdk-declarations';
import {STORAGE_SDK_TYPES,STORAGE_CONTRACT_TYPES} from './theme-storage-sdk-declarations';
import {AI_SDK_TYPES,AI_CONTRACT_TYPES} from './theme-ai-sdk-declarations';
import {NOTIFICATIONS_SDK_TYPES,NOTIFICATIONS_CONTRACT_TYPES,NOTIFICATIONS_UI_EXPORTS} from './theme-notifications-sdk-declarations';
import { CHANNELS_TYPES } from './theme-channels-declarations';
import {CUSTOM_TOOLS_TYPES} from './theme-custom-tools-declarations';
import {CHAT_SETTINGS_SDK_TYPES} from './theme-chat-settings-sdk-declarations';
import {SESSION_SDK_TYPES, SESSION_CONTRACT_TYPES} from './theme-room-session-declarations';
import {THEME_CHAT_STARTER} from './theme-chat-sdk-examples';
import {THEME_EFFECTS_EXAMPLES} from './theme-effects-documentation';
import {THEME_DND_EXAMPLES} from './theme-dnd-documentation';
import { SETTINGS_REQUEST_DECLARATIONS } from './theme-settings-request-documentation';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { zipSync, unzipSync } from 'fflate';
import { cacheVideo, importVideo, videoResponse } from './video-wallpaper';
import { AppearanceDiagnostics, fieldPath, invalid, keys, record } from './appearance-fields';
import { isWallpaperVideoPath, THEME_ARCHIVE_BYTES } from './appearance-project';
import {
  DEFAULT_APPEARANCE,
  APPEARANCE_CAPABILITIES,
  APPEARANCE_README_MAX_BYTES,
  newAppearance,
  artworkFiles, backgroundKeys, backgrounds,
  parseAppearanceFonts,
  parseAppearanceProfile,
  type AppearanceProfile,
  type AppearanceSettings,
} from './appearance-schema';
import { EFFECT_ENTRY, isEffectModule, isLocalAppearanceImport, resolveAppearanceImport, rejectedShellDiagnostics, isAppearanceFilePath, APPEARANCE_PROJECT_LIMITS, APPEARANCE_ASSET_LIMITS, APPEARANCE_ASSET_MIME, isAppearanceAssetPath, isAppearanceAssetURL } from './appearance-project';

export type AppearanceWorkspace = WallpaperSelection & {
  directory: string;
  draftsDirectory: string;
  documentation: string;
  activeId: string | null;
  /** Native appearance to show when the shell is closed. */
  baseId?: string | null;
  profiles: Array<{
    id: string;
    name: string;
    directory: string;
    draftDirectory: string;
    bytes: number;
    videoBytes?: number;
    hasPrevious: boolean;
    builtin?: boolean;
    wallpaper?: true;
    shell?: boolean;
  }>;
  drafts: Array<{ id: string; directory: string; shell?: boolean; name?: string; hasEffectCode?: boolean; wallpaper?: true }>;
  migrationComplete: boolean;
  migrationErrors: string[];
  issues: string[];
};
export type LocalAppearanceSnapshot = {
  appearance: AppearanceSettings;
  workspace: AppearanceWorkspace;
};
export type DraftChanges = {
  directory: string;
  changes: Array<{ id: string; draft?: AppearanceWorkspace['drafts'][number] }>;
};
type RecordEntry = { current: string; previous?: string; builtin?: boolean };
type Index = WallpaperSelection & {
  version: 1;
  revision: number;
  activeId: string | null;
  baseId?: string | null;
  records: Record<string, RecordEntry>;
  migrationComplete: boolean;
  migrationErrors: string[];
  importedWorkspaces?: string[];
  deletedIds?: string[];
};
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
function profileContent(profile: AppearanceProfile): string {
  const sort = (value: any): any => Array.isArray(value) ? value.map(sort)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])])) : value;
  const { revision: _revision, ...content } = profile;
  return JSON.stringify(sort(content));
}

// Resolve only packaged assets, never an arbitrary URL or executable widget entry.
export function widgetIcon(profile: AppearanceProfile): string | undefined {
  const shell = profile.shell;
  if (!shell?.assets) return;
  let icon: unknown;
  try { icon = JSON.parse(shell.files['widget.json'] ?? '{}')?.icon; }
  catch { /* Optional metadata. Still try the conventional filenames. */ }
  for (const file of [icon, 'assets/icon.png', 'assets/icon.webp', 'assets/icon.jpg']) {
    if (typeof file === 'string' && isAppearanceAssetPath(file) && /\.(png|webp|jpg)$/.test(file)
      && shell.assets[file]) return shell.assets[file];
  }
}

export function fingerprint(profile: AppearanceProfile) {
  return createHash('sha256').update(profileContent(profile)).digest('hex');
}

export type LibraryUpdate = { token: string; copyName?: string };

export function openAppearanceWorkspace(userData: string) {
  const configPath = path.join(userData, 'theme-location.json');
  const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : undefined;
  const directory = config?.directory ?? path.join(userData, 'themes');
  const store = new LocalAppearanceStore(directory);
  if (!config) {
    const oldConfig = path.join(userData, 'theme-locations.json');
    const locations = fs.existsSync(oldConfig) ? Object.values(JSON.parse(fs.readFileSync(oldConfig, 'utf8'))) : [];
    const oldRoot = path.join(userData, 'themes');
    const candidates = new Set<string>(locations.filter((item): item is string => typeof item === 'string').map(item => path.resolve(item)));
    for (const item of fs.readdirSync(oldRoot, { withFileTypes: true })) {
      if (item.isDirectory() && /^[a-f0-9]{24}$/.test(item.name)) candidates.add(path.join(oldRoot, item.name));
    }
    const modified = (folder: string) => {
      try { return fs.statSync(path.join(folder, '.state.json')).mtimeMs; } catch { return 0; }
    };
    for (const folder of [...candidates].filter(item => fs.existsSync(item) && path.resolve(item) !== path.resolve(directory)).sort((a, b) => modified(b) - modified(a)))
      store.importLegacyWorkspace(folder);
    saveAppearanceLocation(userData, directory);
  }
  return store;
}
export function saveAppearanceLocation(userData: string, directory: string) {
  const target = path.join(userData, 'theme-location.json');
  const temporary = target + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify({ directory: path.resolve(directory) }, null, 2));
  fs.renameSync(temporary, target);
}
export function appearanceImageResponse(
  request: { url: string; method: string; headers?: Headers },
  resolve: (host: string) => LocalAppearanceStore | undefined,
  allowFontOrigin?: (origin: string) => boolean,
) {
  try {
    const url = new URL(request.url),
      store = resolve(url.hostname);
    if (!store || request.method !== 'GET' || url.search || url.hash)
      return new Response('', { status: 403 });
    const name = url.pathname.slice(1);
    if (/^[a-f0-9]{64}\.(mp4|webm)$/.test(name))
      return videoResponse(store.videoAsset(name), request.headers?.get('range'));
    if (/^[a-f0-9]{64}\.(ttf|woff2?)$/.test(name)) {
      const origin = request.headers?.get('origin');
      if (!origin || !allowFontOrigin?.(origin)) return new Response(null, { status: 403 });
      const { data, mimeType } = store.readAsset(request.url);
      return new Response(new Uint8Array(data), { headers: {
        'Content-Type': mimeType, 'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': origin, 'Vary': 'Origin',
        'Cache-Control': 'private, max-age=31536000, immutable',
      } });
    }
    const data = store.readImage(name);
    const type = name.endsWith('.jpg') ? 'image/jpeg' : 'image/' + name.split('.').pop();
    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch {
    return new Response('', { status: 404 });
  }
}
export function copyAppearanceWorkspace(store: LocalAppearanceStore, selected: string) {
  const target = path.resolve(selected);
  if (fs.lstatSync(target).isSymbolicLink()) throw new Error('appearance_symlink_not_allowed');
  const sourceReal = fs.realpathSync(store.directory),
    targetReal = fs.realpathSync(target);
  if (sourceReal === targetReal) return store;
  const within = (base: string, child: string) => {
    const relative = path.relative(base, child);
    return (
      relative === '' ||
      (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
    );
  };
  if (within(sourceReal, targetReal) || within(targetReal, sourceReal))
    throw new Error('appearance_directory_overlap');
  if (fs.readdirSync(target).length) {
    if (!['.workspace.json', '.scope.json'].some(name => fs.existsSync(path.join(target, name))))
      throw new Error('appearance_directory_not_empty');
    const existing = new LocalAppearanceStore(target);
    existing.load();
    return existing;
  }
  fs.cpSync(store.directory, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: (source) => {
      if (fs.lstatSync(source).isSymbolicLink()) throw new Error('appearance_symlink_not_allowed');
      return !['node_modules', '.git'].includes(path.basename(source));
    },
  });
  const copy = new LocalAppearanceStore(target);
  copy.load();
  return copy;
}

/** Files are confined to a local workspace. Published snapshots are immutable. */
export class LocalAppearanceStore {
  readonly assetHost: string;
  constructor(readonly directory: string, private readonly appearanceDefaults?: Partial<AppearanceProfile>,
    private readonly inspectOnly = false) {
    if (!inspectOnly) fs.mkdirSync(directory, { recursive: true });
    const marker = ['.workspace.json', '.scope.json'].find(name => fs.existsSync(this.location(name)));
    this.assetHost = marker ? JSON.parse(this.read(marker)).key
      : createHash('sha256').update(path.resolve(directory)).digest('hex').slice(0, 24);
    if (!/^[a-f0-9]{24}$/.test(this.assetHost)) throw new Error('appearance_invalid');
    // The background reader shares the project parser, but never initializes
    // the workspace or populates its media cache while comparing two versions.
    if (inspectOnly) return;
    if (!marker) this.write('.workspace.json', JSON.stringify({ version: 1, key: this.assetHost }));
    this.ensureDirectory('.drafts');
    this.ensureDirectory('.saved');
    this.ensureDirectory('.assets');
    this.writeDocumentation();
  }
  private location(relative: string) {
    const target = path.resolve(this.directory, relative);
    if (
      target !== path.resolve(this.directory) &&
      !target.startsWith(path.resolve(this.directory) + path.sep)
    )
      throw new Error('appearance_invalid_path');
    let current = path.resolve(this.directory);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error('appearance_symlink_not_allowed');
    for (const segment of path.relative(current, target).split(path.sep).filter(Boolean)) {
      current = path.join(current, segment);
      try {
        if (fs.lstatSync(current).isSymbolicLink())
          throw new Error('appearance_symlink_not_allowed');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return target;
  }
  private ensureDirectory(relative: string) {
    const target = this.location(relative);
    fs.mkdirSync(target, { recursive: true });
    return target;
  }
  private write(relative: string, value: string) {
    const target = this.location(relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const descriptor = fs.openSync(target, 'w');
    try {
      fs.writeFileSync(descriptor, value, 'utf8');
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
  }
  private read(relative: string, limit = 1_000_000) {
    const target = this.location(relative);
    if (fs.statSync(target).size > limit)
      throw new Error(limit === APPEARANCE_CSS_BYTES ? 'appearance_css_limit' : 'appearance_file_too_large');
    return fs.readFileSync(target, 'utf8');
  }
  private readonly mediaCache = new Map<string, { stamp: string; name: string }>();
  videoAsset(name: string) {
    if (!/^[a-f0-9]{64}\.(mp4|webm)$/.test(name)) throw Error('appearance_video_invalid');
    return this.location('.assets/' + name);
  }
  async importVideo(file: string) {
    const { name, size } = await importVideo(file, key => this.location('.assets/' + key));
    return { image: 'chatter-theme://' + this.assetHost + '/' + name, size };
  }
  private projectMedia(file: string, saved: boolean, video: boolean) {
    const key = path.basename(file);
    const cachedPath = (name: string) => this.location('.assets/' + name);
    const storedName = video ? /^[a-f0-9]{64}\.(mp4|webm)$/ : /^[a-f0-9]{64}\.(png|jpg|webp|gif)$/;
    if (saved && storedName.test(key) && fs.existsSync(cachedPath(key))) return key;
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) throw Error('appearance_invalid_path');
    if (!video && stat.size > 8 * 1024 * 1024) throw Error('appearance_image_invalid');
    const stamp = [stat.ino, stat.ctimeMs, stat.mtimeMs, stat.size].join(':');
    const cached = this.mediaCache.get(file);
    if (cached?.stamp === stamp && fs.existsSync(cachedPath(cached.name))) return cached.name;
    const name = video ? cacheVideo(file, this.inspectOnly ? undefined : key => this.videoAsset(key))
      : new URL(this.storeImage(fs.readFileSync(file))).pathname.slice(1);
    if (this.mediaCache.size > 256) this.mediaCache.clear();
    this.mediaCache.set(file, { stamp, name });
    return name;
  }
  importImage(base64: string) {
    if (typeof base64 !== 'string' || base64.length > 12_000_000)
      throw new Error('appearance_image_invalid');
    return this.storeImage(Buffer.from(base64, 'base64'));
  }
  private storeImage(data: Buffer) {
    if (!data.length || data.length > 8 * 1024 * 1024) throw new Error('appearance_image_invalid');
    const extension = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? 'png'
      : data[0] === 255 && data[1] === 216
        ? 'jpg'
        : /^GIF8[79]a$/.test(data.subarray(0, 6).toString())
          ? 'gif'
          : data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP'
            ? 'webp'
            : undefined;
    if (!extension) throw new Error('appearance_image_invalid');
    const name = createHash('sha256').update(data).digest('hex') + '.' + extension;
    const target = this.location('.assets/' + name);
    if (!this.inspectOnly && !fs.existsSync(target)) fs.writeFileSync(target, data);
    return 'chatter-theme://' + this.assetHost + '/' + name;
  }
  readImage(name: string) {
    if (!/^[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(name))
      throw new Error('appearance_image_invalid');
    const target = this.location('.assets/' + name);
    if (fs.statSync(target).size > 8 * 1024 * 1024) throw new Error('appearance_image_invalid');
    const data = fs.readFileSync(target);
    if (createHash('sha256').update(data).digest('hex') !== name.split('.')[0])
      throw new Error('appearance_image_invalid');
    return data;
  }
  readAsset(url:string) {
    if(!isAppearanceAssetURL(url)||new URL(url).hostname!==this.assetHost)throw new Error('appearance_asset_unavailable');
    const name=new URL(url).pathname.slice(1),target=this.location('.assets/'+name),stat=fs.lstatSync(target);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>APPEARANCE_ASSET_LIMITS.fileBytes)throw new Error('appearance_asset_invalid');
    const data=fs.readFileSync(target);
    if(createHash('sha256').update(data).digest('hex')!==name.split('.')[0])throw new Error('appearance_asset_invalid');
    return {data,mimeType:APPEARANCE_ASSET_MIME[name.split('.').at(-1)!]};
  }
  private storeAsset(data:Buffer,name:string) {
    if(!isAppearanceAssetPath(name)||!data.length||data.length>APPEARANCE_ASSET_LIMITS.fileBytes)throw new Error('appearance_asset_invalid');
    const file=createHash('sha256').update(data).digest('hex')+'.'+name.split('.').at(-1);
    const target=this.location('.assets/'+file);
    if(!this.inspectOnly && !fs.existsSync(target))fs.writeFileSync(target,data);
    return 'chatter-theme://'+this.assetHost+'/'+file;
  }
  private index(): Index {
    const target = this.location('.state.json');
    if (!fs.existsSync(target))
      return {
        version: 1,
        revision: 0,
        activeId: null,
        records: Object.create(null),
        migrationComplete: false,
        migrationErrors: [],
      };
    const value = JSON.parse(this.read('.state.json')) as Index;
    if (
      value.version !== 1 ||
      !Number.isSafeInteger(value.revision) ||
      value.revision < 0 ||
      !value.records ||
      Array.isArray(value.records) ||
      (value.activeId !== null && !validId(value.activeId)) ||
      (value.baseId != null && !validId(value.baseId)) ||
      (value.wallpaperMode !== undefined && !['mirror', 'span', 'separate'].includes(value.wallpaperMode)) ||
      (value.wallpaperScreens !== undefined && (!value.wallpaperScreens || typeof value.wallpaperScreens !== 'object' ||
        Array.isArray(value.wallpaperScreens) || Object.entries(value.wallpaperScreens).some(([screen, id]) =>
          !/^-?\d{1,16}$/.test(screen) || (id !== null && id !== '' && !validId(id))))) ||
      (value.wallpaperId != null && !validId(value.wallpaperId)) ||
      (value.deletedIds !== undefined && (!Array.isArray(value.deletedIds) || value.deletedIds.some(id => !validId(id))))
    )
      throw new Error('appearance_index_invalid');
    for (const [id, record] of Object.entries(value.records)) {
      if (
        !validId(id) ||
        !record ||
        !this.isSnapshot(id, record.current) ||
        (record.previous !== undefined && !this.isSnapshot(id, record.previous))
      )
        throw new Error('appearance_index_invalid');
    }
    value.records = Object.assign(Object.create(null), value.records);
    // Older workspaces stored only the foreground profile.
    const active = value.activeId && value.records[value.activeId];
    if (active && value.baseId === undefined && this.projectInfo(active.current)?.shell)
      value.baseId = null;
    return value;
  }
  private projectInfo(directory: string) {
    try {
      const { name, shell, wallpaper } = JSON.parse(this.read(directory + '/theme.json'));
      return {
        shell: Boolean(shell),
        ...(wallpaper === true && { wallpaper: true as const }),
        name: typeof name === 'string' ? name.trim().slice(0, 80) || undefined : undefined,
        ...(!shell && fs.existsSync(this.location(directory + '/' + EFFECT_ENTRY)) && { hasEffectCode: true }),
      };
    }
    catch { return undefined; } // Incomplete drafts must still be listed for repair.
  }
  private isSnapshot(id: string, value: unknown): value is string {
    return (
      typeof value === 'string' && new RegExp('^\\.saved/' + id + '/[a-f0-9-]{36}$').test(value)
    );
  }
  private commit(index: Index) {
    const temporary = '.state-' + randomUUID() + '.json';
    this.write(temporary, JSON.stringify(index, null, 2));
    fs.renameSync(this.location(temporary), this.location('.state.json'));
  }
  private walkProject(directory: string, visit: (name: string) => void) {
    let visited = 0;
    const walk = (folder: string) => {
      for (const item of fs.readdirSync(this.location(directory + (folder ? '/' + folder : '')), {
        withFileTypes: true,
      })) {
        if (item.name.startsWith('.') || item.name === 'node_modules') continue;
        if (++visited > 2048) throw new Error('appearance_project_limit');
        const name = folder ? folder + '/' + item.name : item.name;
        if (item.isSymbolicLink()) throw new Error('appearance_symlink_not_allowed');
        if (item.isDirectory()) {
          if (name.split('/').length > 8) throw new Error('appearance_invalid_path');
          walk(name);
        } else if (item.isFile()) visit(name);
      }
    };
    walk('');
  }

  private projectSources(directory: string) {
    const files: Record<string, string> = {};
    let sourceLength = 0;
    const add = (name: string) => {
      if (Object.keys(files).length >= APPEARANCE_PROJECT_LIMITS.files)
        throw Object.assign(new Error('appearance_project_limit'), {
          diagnostics: [
            {
              file: name,
              line: 1,
              column: 1,
              message: `Theme project exceeds the limit of ${APPEARANCE_PROJECT_LIMITS.files} runtime files.`,
            },
          ],
        });
      files[name] = this.read(
        directory + '/' + name,
        APPEARANCE_PROJECT_LIMITS.sourceLength * 4,
      );
      sourceLength += files[name].length;
      if (sourceLength > APPEARANCE_PROJECT_LIMITS.sourceLength)
        throw Object.assign(new Error('appearance_project_limit'), {
          diagnostics: [
            {
              file: name,
              line: 1,
              column: 1,
              message: `Theme project exceeds the total limit of ${APPEARANCE_PROJECT_LIMITS.sourceLength} source characters.`,
            },
          ],
        });
    };
    return { files, add };
  }

  private readEffectFiles(directory: string) {
    const { files, add } = this.projectSources(directory);
    add(EFFECT_ENTRY);
    if (!/\b(?:import|from)\b/.test(files[EFFECT_ENTRY])) return files;
    // An ordinary theme directory can contain unrelated files. Follow only
    // static imports and re-exports, including type-only dependencies.
    const available: Record<string, string> = {};
    this.walkProject(directory, name => { if (isEffectModule(name)) available[name] = ''; });
    if (Object.keys(available).length <= 1) return files;
    const ts: typeof import('typescript') = require('typescript');
    const project = { entry: EFFECT_ENTRY, files: available };
    const pending = [EFFECT_ENTRY];
    for (const name of pending) {
      if (name.endsWith('.json')) continue;
      const tree = ts.createSourceFile(name, files[name], ts.ScriptTarget.Latest);
      for (const node of tree.statements) {
        if ((!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) ||
          !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue;
        const request = node.moduleSpecifier.text;
        if (!isLocalAppearanceImport(request)) continue;
        let file: string;
        try { file = resolveAppearanceImport(project, name, request); }
        catch { continue; } // The compiler reports the exact importing file, line and column.
        if (Object.hasOwn(files, file)) continue;
        add(file);
        pending.push(file);
      }
    }
    return files;
  }

  draftTime(id: string) {
    const directory = this.draft(id);
    let latest = 0;
    try {
      const root = this.location(directory);
      this.walkProject(directory, name => {
        // SDK declarations and build metadata can change without an author edit.
        if (name.endsWith('.d.ts') || name === 'tsconfig.json' || name === 'package-lock.json') return;
        if (name !== 'README.md' && !isAppearanceFilePath(name) && !isAppearanceAssetPath(name) && !isWallpaperVideoPath(name)) return;
        const file = fs.lstatSync(path.join(root, name), { throwIfNoEntry: false });
        if (file?.isFile()) latest = Math.max(latest, file.mtimeMs);
      });
    } catch { /* Keep partial results for unreadable or unfinished projects. */ }
    return latest;
  }

  private readProject(directory: string, { importedVideos, diagnoseShell = false }: {
    importedVideos?: Set<string>; diagnoseShell?: boolean;
  } = {}): AppearanceProfile {
    let manifest: any;
    try {
      manifest = JSON.parse(this.read(directory + '/theme.json'));
    } catch (error) {
      throw new Error('theme.json: ' + (error as Error).message);
    }
    // README is a separate document on disk, carried in the profile only across app boundaries.
    const issues = new AppearanceDiagnostics();
    record(manifest, '');
    for (const [key, source] of Object.entries({ readme: 'README.md', styles: 'styles.css', effectSource: EFFECT_ENTRY, effectFiles: 'module files', artwork: 'assets/' })) {
      if (manifest[key] === undefined) continue;
      issues.check(() => invalid(key, key, 'a separate ' + source + ' outside theme.json'));
      delete manifest[key];
    }
    if (!manifest.shell && fs.existsSync(this.location(directory + '/styles.css')))
      manifest.styles = this.read(directory + '/styles.css', APPEARANCE_CSS_BYTES);
    if (!manifest.shell && fs.existsSync(this.location(directory + '/' + EFFECT_ENTRY))) {
      const { [EFFECT_ENTRY]: entry, ...modules } = this.readEffectFiles(directory);
      manifest.effectSource = entry;
      if (Object.keys(modules).length) manifest.effectFiles = modules;
    }
    if (fs.existsSync(this.location(directory + '/README.md')))
      manifest.readme = this.read(directory + '/README.md', APPEARANCE_README_MAX_BYTES);
    if (manifest.fonts !== undefined && !manifest.shell) {
      const fonts = issues.check(() => parseAppearanceFonts(manifest.fonts)) ?? {};
      const stored = new Map<string, string>();
      let total = 0;
      for (const [family, file] of Object.entries(fonts)) issues.check(() => {
        const fontPath = fieldPath('fonts', family);
        if (!isAppearanceAssetPath(file)) invalid(fontPath, file, 'a font path under assets/', 'appearance_invalid_path');
        if (!stored.has(file)) {
          const target = this.location(directory + '/' + file);
          if (!fs.existsSync(target)) invalid(fontPath, file, 'an existing font file', 'appearance_font_invalid');
          const stat = fs.lstatSync(target);
          total += stat.size;
          if (!stat.isFile() || stat.size > APPEARANCE_ASSET_LIMITS.fileBytes || total > APPEARANCE_ASSET_LIMITS.totalBytes)
            throw Error('appearance_asset_limit');
          const bytes = fs.readFileSync(target);
          const signature = bytes.toString('latin1', 0, 4);
          const valid = file.endsWith('.woff2') ? signature === 'wOF2' : file.endsWith('.woff')
            ? signature === 'wOFF' : signature === '\x00\x01\x00\x00' || signature === 'true';
          if (!valid || bytes.length < 12) invalid(fontPath, file, 'a valid TTF, WOFF or WOFF2 file', 'appearance_font_invalid');
          stored.set(file, this.storeAsset(bytes, file));
        }
        fonts[family] = stored.get(file)!;
      });
      manifest.fonts = fonts;
    }
    const saved = directory.startsWith('.saved/');
    const media = (file: string, field: string, video = false) => {
      try {
        return 'chatter-theme://' + this.assetHost + '/' + this.projectMedia(this.location(directory + '/' + file), saved, video);
      } catch (error: any) {
        if (error.code === 'ENOENT') invalid(field, file, 'an existing file in the draft', 'appearance_invalid_path');
        if (error.message === 'appearance_image_invalid' || error.message === 'appearance_video_invalid')
          invalid(field, file, video ? 'a valid MP4 or WebM wallpaper' : 'a valid PNG, JPEG, WebP or GIF up to 8 MiB', error.message);
        throw error;
      }
    };
    const videos = new Set<string>();
    for (const key of backgroundKeys) issues.check(() => {
      const background = manifest[key];
      if (background?.type === 'video') {
        const file = background.image;
        if (manifest.shell) invalid(key + '.type', 'video', 'solid, gradient or image for a shell', 'appearance_video_invalid');
        if (typeof file !== 'string' || !isWallpaperVideoPath(file))
          invalid(key + '.image', file, 'a .mp4 or .webm file under assets/', 'appearance_video_invalid');
        videos.add(file);
        background.image = media(file, key + '.image', true);
      } else if (
        typeof background?.image === 'string' &&
        background.image.startsWith('assets/')
      ) {
        const image = background.image;
        if (
          !/^assets\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(png|jpe?g|webp|gif)$/.test(
            image,
          )
        )
          invalid(key + '.image', image, 'a PNG, JPEG, WebP or GIF path under assets/', 'appearance_invalid_path');
        background.image = media(image, key + '.image');
      }
    });
    if (importedVideos &&
        (videos.size !== importedVideos.size || [...videos].some(file => !importedVideos.has(file))))
      throw Error('appearance_invalid_archive');
    if (manifest.shell && typeof manifest.shell === 'object' && !Array.isArray(manifest.shell)) {
      const shell = keys(manifest.shell, 'shell', ['version', 'language', 'scope', 'entry'], issues);
      const { files, add } = this.projectSources(directory);
      const assets:Record<string,string>={};let assetBytes=0;
      this.walkProject(directory, name => {
        if (isAppearanceAssetPath(name)) {
          const stat=fs.statSync(this.location(directory+'/'+name));assetBytes+=stat.size;
          if(Object.keys(assets).length>=APPEARANCE_ASSET_LIMITS.files||stat.size>APPEARANCE_ASSET_LIMITS.fileBytes||assetBytes>APPEARANCE_ASSET_LIMITS.totalBytes)throw new Error('appearance_asset_limit');
          assets[name]=this.storeAsset(fs.readFileSync(this.location(directory+'/'+name)),name);
        } else if (
          name !== 'theme.json' &&
          name !== 'tsconfig.json' &&
          !name.endsWith('.d.ts') &&
          isAppearanceFilePath(name)
        ) {
          add(name);
        }
      });
      manifest.shell = { ...shell, files, ...(Object.keys(assets).length?{assets}:{}) };
    }
    const profile = issues.check(() => this.parseProject(manifest));
    // Valid shells go through the normal preview compiler. For rejected drafts only,
    // inspect the same in-memory files before returning the manifest errors.
    const entry = manifest.shell?.entry;
    if (diagnoseShell && issues.failed && manifest.shell?.files && !(typeof entry === 'string' && entry.endsWith('.html'))) {
      issues.add('appearance_build_failed', rejectedShellDiagnostics(manifest.shell.files, entry, require('typescript')));
    }
    issues.finish();
    const files = artworkFiles(profile!);
    if (files.size) {
      const artwork: Record<string, string> = {};
      let bytes = 0;
      for (const file of files) issues.check(() => {
        const pathOnDisk = this.location(directory + '/' + file);
        const stat = fs.lstatSync(pathOnDisk, { throwIfNoEntry: false });
        if (!stat) invalid(file, file, 'an existing decoration in the draft', 'appearance_invalid_path');
        bytes += stat.size;
        if (!stat.isFile() || stat.size > 8 * 1024 * 1024 || bytes > APPEARANCE_ASSET_LIMITS.totalBytes)
          throw Error('appearance_asset_limit');
        artwork[file] = media(file, file);
      });
      issues.finish();
      profile!.artwork = artwork;
    }
    return profile!;
  }
  private writeProject(directory: string, value: AppearanceProfile) {
    const profile = parseAppearanceProfile(value);
    const { readme, styles, effectSource, effectFiles: _effectFiles, artwork: _artwork, ...manifest }: any = structuredClone(profile);
    this.ensureDirectory(directory);
    if (readme !== undefined) this.write(directory + '/README.md', readme);
    if (styles !== undefined) this.write(directory + '/styles.css', styles);
    if (effectSource !== undefined) this.write(directory + '/' + EFFECT_ENTRY, effectSource);
    for (const [file, source] of Object.entries(profile.effectFiles ?? {})) this.write(directory + '/' + file, source);
    if (profile.fonts) {
      this.ensureDirectory(directory + '/assets');
      for (const [family, url] of Object.entries(profile.fonts)) {
        if (!isAppearanceAssetURL(url)) throw Error('appearance_font_invalid');
        const file = 'assets/' + new URL(url).pathname.slice(1);
        const target = this.location(directory + '/' + file);
        if (!fs.existsSync(target)) fs.writeFileSync(target, this.readAsset(url).data);
        manifest.fonts[family] = file;
      }
    }
    const written = new Set<string>();
    for (const key of backgroundKeys) {
      const background = profile[key];
      if (!background?.image.startsWith('chatter-theme:')) continue;
      const image = new URL(background.image);
      if (image.hostname !== this.assetHost) throw new Error('appearance_image_not_found');
      const name = image.pathname.slice(1);
      this.ensureDirectory(directory + '/assets');
      manifest[key].image = 'assets/' + name;
      if (written.has(name)) continue;
      written.add(name);
      const target = this.location(directory + '/assets/' + name);
      if (background.type === 'video') {
        const source = this.videoAsset(name);
        // Saved snapshots are immutable. Editable drafts must have independent bytes.
        if (directory.startsWith('.saved/')) {
          try { fs.linkSync(source, target); }
          catch { fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL); }
        } else fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
      } else fs.writeFileSync(target, this.readImage(name));
    }
    for (const file of artworkFiles(profile)) {
      const url = profile.artwork?.[file];
      if (!url || new URL(url).hostname !== this.assetHost) throw Error('appearance_image_not_found');
      const name = new URL(url).pathname.slice(1);
      const target = this.location(directory + '/' + file);
      this.ensureDirectory(directory + '/' + path.posix.dirname(file));
      if (file === 'assets/' + name && written.has(name)) continue;
      fs.writeFileSync(target, this.readImage(name), { flag: 'wx' });
    }
    if (profile.shell) {
      const { version, language, scope } = profile.shell;
      if (Object.prototype.hasOwnProperty.call(profile.shell.files, 'theme.json'))
        throw new Error('appearance_reserved_file');
      manifest.shell = { version, language, scope, entry: profile.shell.entry };
      for (const [file, source] of Object.entries(profile.shell.files))
        this.write(directory + '/' + file, source);
      for(const [file,url] of Object.entries(profile.shell.assets??{})) {
        const asset=this.readAsset(url),target=this.location(directory+'/'+file);
        fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,asset.data);
      }
    }
    this.write(directory + '/theme.json', JSON.stringify(manifest, null, 2) + '\n');
    if (profile.shell?.language === 'tsx' || profile.effectSource) {
      this.writeSdkDeclarations(directory);
      this.write(
        directory + '/tsconfig.json',
        JSON.stringify(
          {
            compilerOptions: LocalAppearanceStore.compilerOptions(
              path.relative(this.location(directory), this.location('types/node_modules')).split(path.sep).join('/')),
            include: ['**/*.ts', '**/*.tsx', '**/*.jsx'],
          },
          null,
          2,
        ),
      );
    }
  }
  private snapshot(profile: AppearanceProfile) {
    const relative = '.saved/' + profile.id + '/' + randomUUID();
    this.writeProject(relative, profile);
    // Reading back guarantees the published pointer references a complete, valid project.
    this.readProject(relative);
    return relative;
  }
  private pruneSnapshots(id: string, record: RecordEntry) {
    const parent = '.saved/' + id;
    for (const item of fs.readdirSync(this.location(parent), { withFileTypes: true })) {
      const relative = parent + '/' + item.name;
      if (
        item.isDirectory() &&
        this.isSnapshot(id, relative) &&
        relative !== record.current &&
        relative !== record.previous
      )
        fs.rmSync(this.location(relative), { recursive: true, force: true });
    }
  }
  private draft(id: string) {
    if (!validId(id)) throw new Error('appearance_invalid');
    return '.drafts/' + id;
  }
  private ensureDraft(profile: AppearanceProfile) {
    const draft = this.draft(profile.id);
    if (!fs.existsSync(this.location(draft))) this.writeProject(draft, profile);
  }
  importLegacyWorkspace(directory: string) {
    const index = this.index();
    const sourceKey = createHash('sha256').update(path.resolve(directory)).digest('hex').slice(0, 12);
    if (index.importedWorkspaces?.includes(sourceKey)) return;
    try {
      const source = new LocalAppearanceStore(directory), old = source.index();
      const idFor = (id: string) => id.slice(0, 50) + '-' + sourceKey;
      const copyProject = (from: string, to: string, id: string) => {
        if (fs.existsSync(this.location(to))) return;
        const staging = '.importing/' + randomUUID();
        fs.cpSync(source.location(from), this.location(staging), {
          recursive: true, errorOnExist: true, force: false,
          filter: file => {
            if (fs.lstatSync(file).isSymbolicLink()) throw new Error('appearance_symlink_not_allowed');
            return !['node_modules', '.git'].includes(path.basename(file));
          },
        });
        // Preserve unfinished/invalid drafts too; they remain available for repair.
        try {
          const manifest = JSON.parse(this.read(staging + '/theme.json'));
          manifest.id = id;
          this.write(staging + '/theme.json', JSON.stringify(manifest, null, 2));
        } catch (error) { index.migrationErrors.push(to + ': ' + (error as Error).message); }
        this.ensureDirectory(path.dirname(to));
        fs.renameSync(this.location(staging), this.location(to));
      };
      for (const [oldId, record] of Object.entries(old.records)) {
        const id = idFor(oldId);
        const current = '.saved/' + id + '/' + path.basename(record.current);
        copyProject(record.current, current, id);
        const previous = record.previous ? '.saved/' + id + '/' + path.basename(record.previous) : undefined;
        if (previous) copyProject(record.previous!, previous, id);
        if (!index.records[id]) {
          index.records[id] = { current, ...(previous ? { previous } : {}) };
        }
      }
      for (const draft of fs.readdirSync(source.location('.drafts'), { withFileTypes: true }))
        if (draft.isDirectory() && validId(draft.name)) copyProject(source.draft(draft.name), this.draft(idFor(draft.name)), idFor(draft.name));
      if (index.revision === 0) index.activeId = old.activeId && index.records[idFor(old.activeId)] ? idFor(old.activeId) : null;
      index.migrationComplete ||= old.migrationComplete;
      index.migrationErrors.push(...old.migrationErrors);
      (index.importedWorkspaces ??= []).push(sourceKey);
      index.revision++;
    } catch (error) { index.migrationErrors.push(directory + ': ' + (error as Error).message); }
    this.commit(index);
  }
  migrate(
    legacy: unknown,
    images: Record<string, string> = {},
    imageErrors: string[] = [],
  ): LocalAppearanceSnapshot {
    const index = this.index();
    if (index.migrationComplete) return this.load();
    const settings = legacy as Partial<AppearanceSettings> | undefined;
    if (!settings || !Array.isArray(settings.profiles))
      throw new Error('appearance_migration_unavailable');
    if (!fs.existsSync(this.location('.migration-backup.json')))
      this.write('.migration-backup.json', JSON.stringify(legacy, null, 2));
    // Installing the starter gallery must not suppress the legacy theme selection.
    const records = Object.values(index.records);
    const wasEmpty = index.revision === 0 || (!index.activeId && !index.deletedIds?.length &&
      records.length > 0 && records.every(record => record.builtin));
    index.migrationErrors.push(
      ...imageErrors.slice(0, 32).map((error) => String(error).slice(0, 2048)),
    );
    for (const raw of settings.profiles) {
      try {
        const profile = parseAppearanceProfile(raw);
        for (const bg of backgrounds(profile))
          if (Object.prototype.hasOwnProperty.call(images, bg.image)) bg.image = images[bg.image];
        if (index.records[profile.id]) continue;
        index.records[profile.id] = { current: this.snapshot(profile) };
        this.ensureDraft(profile);
      } catch (error) {
        index.migrationErrors.push(
          String((raw as any)?.id ?? 'unknown') + ': ' + (error as Error).message,
        );
      }
    }
    if (wasEmpty && settings.activeId && index.records[settings.activeId])
      index.activeId = settings.activeId;
    index.migrationComplete = true;
    index.revision++;
    this.commit(index);
    return this.load();
  }
  load(): LocalAppearanceSnapshot {
    const index = this.index();
    const profiles: AppearanceProfile[] = [];
    const issues: string[] = [];
    let recovered = false;
    for (const [id, record] of Object.entries(index.records)) {
      try {
        profiles.push(this.readProject(record.current));
      } catch (error) {
        if (!record.previous) {
          issues.push(id + ': ' + (error as Error).message);
          continue;
        }
        try {
          const fallback = this.readProject(record.previous);
          const restored = {
            ...fallback,
            revision: Math.max(fallback.revision, index.revision) + 1,
          };
          profiles.push(restored);
          record.current = this.snapshot(restored);
          issues.push(id + ': appearance_previous_restored');
          recovered = true;
        } catch {
          issues.push(id + ': appearance_snapshot_invalid');
        }
      }
    }
    if (recovered) {
      index.revision++;
      this.commit(index);
    }
    for (const profile of profiles) this.ensureDraft(profile);
    const drafts = fs
      .readdirSync(this.location('.drafts'), { withFileTypes: true })
      .filter((item) => item.isDirectory() && validId(item.name))
      .map(({ name }) => this.draftInfo(name));
    const active = profiles.find(profile => profile.id === index.activeId);
    const baseId = (active && !active.shell ? active : profiles.find(p => p.id === index.baseId && !p.shell))?.id ?? null;
    const activeId = active?.id ?? baseId;
    return {
      appearance: {
        ...DEFAULT_APPEARANCE,
        revision: index.revision,
        activeId,
        profiles,
      },
      workspace: {
        directory: this.directory,
        draftsDirectory: this.location('.drafts'),
        documentation: this.location('THEMES.md'),
        activeId, baseId, wallpaperId: index.wallpaperId, wallpaperMode: index.wallpaperMode, wallpaperScreens: index.wallpaperScreens,
        migrationComplete: index.migrationComplete,
        migrationErrors: index.migrationErrors,
        issues,
        profiles: profiles.map((profile) => ({
          id: profile.id,
          bytes: this.projectBytes(index.records[profile.id].current, profile),
          videoBytes: [...new Set(backgrounds(profile).filter(b => b.type === 'video').map(b => b.image))]
            .reduce((sum, url) => sum + fs.statSync(this.videoAsset(new URL(url).pathname.slice(1))).size, 0) || undefined,
          name: profile.name,
          directory: this.location(index.records[profile.id].current),
          draftDirectory: this.location(this.draft(profile.id)),
          hasPrevious: Boolean(index.records[profile.id].previous),
          ...(index.records[profile.id].builtin && { builtin: true }),
          ...(profile.wallpaper && { wallpaper: true as const }),
          shell: Boolean(profile.shell),
        })),
        drafts,
      },
    };
  }
  writeDependencyLock(id: string, project: import('./appearance-project').AppearanceProject, lock: string) {
    const current = this.readDraft(id);
    if (JSON.stringify(current.shell?.files) !== JSON.stringify(project.files)) throw Error('appearance_draft_changed');
    if (project.files['package-lock.json'] !== lock) this.write(this.draft(id) + '/package-lock.json', lock);
  }
  readDraft(id: string, options?: { diagnoseShell?: boolean }): AppearanceProfile {
    const profile = this.readProject(this.draft(id), options);
    if (profile.id !== id) invalid('id', profile.id, 'the draft folder name ' + id, 'appearance_id_mismatch');
    const current = this.index().records[id];
    // Revision is managed by the application; editing files never needs a revision bump.
    return { ...profile, revision: current ? this.readProject(current.current).revision : 0 };
  }
  private parseProject(value: AppearanceProfile) {
    // Widget drafts may omit theme styling. Validate all explicit fields as usual.
    return parseAppearanceProfile(this.appearanceDefaults && value?.shell ? { ...this.appearanceDefaults, ...value } : value);
  }
  writeDraft(profile: AppearanceProfile) {
    profile = this.parseProject(profile);
    const staging = '.editing/' + randomUUID();
    this.writeProject(staging, profile);
    this.readProject(staging);
    const draft = this.draft(profile.id),
      backup = '.trash/' + profile.id + '-' + randomUUID();
    const exists = fs.existsSync(this.location(draft));
    if (exists) {
      this.ensureDirectory('.trash');
      fs.renameSync(this.location(draft), this.location(backup));
    }
    try {
      fs.renameSync(this.location(staging), this.location(draft));
    } catch (error) {
      if (exists) fs.renameSync(this.location(backup), this.location(draft));
      throw error;
    }
  }
  private projectFiles(profile: AppearanceProfile) {
    const files = new Set(['theme.json', ...Object.keys(profile.shell?.files ?? {}), ...Object.keys(profile.shell?.assets ?? {})]);
    if (profile.readme !== undefined) files.add('README.md');
    if (profile.styles !== undefined) files.add('styles.css');
    if (profile.effectSource !== undefined) files.add(EFFECT_ENTRY);
    for (const file of Object.keys(profile.effectFiles ?? {})) files.add(file);
    for (const url of Object.values(profile.fonts ?? {})) files.add('assets/' + new URL(url).pathname.slice(1));
    for (const bg of backgrounds(profile))
      if (bg.image.startsWith('chatter-theme:')) files.add('assets/' + new URL(bg.image).pathname.slice(1));
    for (const path of Object.keys(profile.artwork ?? {})) files.add(path);
    return files;
  }
  private projectBytes(directory: string, profile: AppearanceProfile) {
    let bytes = 0;
    for (const file of this.projectFiles(profile)) {
      try { bytes += fs.statSync(this.location(directory + '/' + file)).size; }
      catch { /* Missing optional or legacy files have no local size. */ }
    }
    return bytes;
  }
  exportBundle(id: string, options: { allowDraft?: boolean; server?: { revision: number; thumbnail?: string } } = {}): Uint8Array {
    if (!validId(id)) throw new Error('appearance_invalid');
    const record = this.index().records[id];
    const cover = options.server?.thumbnail;
    const thumbnail = typeof cover === 'string' && cover.startsWith('data:image/webp;base64,') && cover.length <= 350_000
      ? Buffer.from(cover.split(',')[1], 'base64') : undefined;
    if (record && options.server) {
      const profile = this.readProject(record.current);
      if (profile.revision !== options.server.revision) throw Error('appearance_conflict');
      // Share only the saved project. SDK declarations and editor configuration are regenerated on import.
      const files = this.projectFiles(profile);
      return this.packDirectory(record.current, files, thumbnail);
    }
    if (record) return this.packDirectory(record.current);
    if (!options.allowDraft) throw new Error('appearance_not_found');
    const profile = this.readDraft(id);
    // Export only project sources and assets, even if the working folder also contains private files.
    const staging = '.exports/' + randomUUID();
    try {
      this.writeProject(staging, profile);
      return this.packDirectory(staging, this.projectFiles(profile), thumbnail);
    } finally {
      fs.rmSync(this.location(staging), { recursive: true, force: true });
    }
  }
  private packDirectory(directory: string, include?: Set<string>, thumbnail?: Buffer): Uint8Array {
    const files: import('fflate').Zippable = {};
    let total = 0, videoBytes = 0;
    const walk = (folder: string) => {
      for (const item of fs.readdirSync(this.location(directory + '/' + folder), {
        withFileTypes: true,
      })) {
        const file = folder ? folder + '/' + item.name : item.name;
        if (item.isSymbolicLink()) throw new Error('appearance_symlink_not_allowed');
        if (item.isDirectory()) {
          walk(file);
          continue;
        }
        if (include && !include.has(file)) continue;
        const target = this.location(directory + '/' + file),
          size = fs.statSync(target).size;
        const video = isWallpaperVideoPath(file);
        if (video) videoBytes += size;
        else total += size;
        if (total + videoBytes + (thumbnail?.length ?? 0) > THEME_ARCHIVE_BYTES) throw Error('appearance_archive_limit');
        if (total > APPEARANCE_ASSET_LIMITS.archiveBytes || Object.keys(files).length >= 1024)
          throw new Error('appearance_asset_limit');
        files[file] = video ? [fs.readFileSync(target), { level: 0 }] : fs.readFileSync(target);
      }
    };
    walk('');
    if (thumbnail?.length) files['preview.webp'] = thumbnail;
    const result = zipSync(files, { level: 6 });
    if (result.length > THEME_ARCHIVE_BYTES) throw Error('appearance_archive_limit');
    return result;
  }
  // Seed the local library once. Executable packages are never activated or replaced on startup.
  installStarters(directory: string, validate?: (profile: AppearanceProfile) => void, bundled: AppearanceProfile[] = []) {
    const sources = new Map<string, () => AppearanceProfile>();
    if (fs.existsSync(directory)) {
      for (const file of fs.readdirSync(directory)) {
        if (!file.endsWith('.zip')) continue;
        const id = file.slice(0, -4);
        // The targeted import only decodes the archive, leaving any existing draft intact.
        sources.set(id, () => this.importBundle(fs.readFileSync(path.join(directory, file)), { targetId: id }));
      }
    }
    for (const profile of bundled) sources.set(profile.id, () => this.parseProject(profile));
    const index = this.index();
    let added = false;
    for (const [id, read] of sources) {
      if (!validId(id) || index.records[id] || index.deletedIds?.includes(id)) continue;
      try {
        const profile = read();
        if (!!profile.shell !== !!this.appearanceDefaults || profile.wallpaper) throw Error('appearance_kind_mismatch');
        if (fs.existsSync(this.location(this.draft(id))) && fingerprint(this.readDraft(id)) !== fingerprint(profile)) continue;
        validate?.(profile);
        const current = this.snapshot({ ...profile, revision: 1 });
        index.records[id] = { current, builtin: true };
        added = true;
      } catch (error) {
        console.warn('[appearance] Skipping starter', id, error);
      }
    }
    if (added) {
      index.revision++;
      this.commit(index);
    }
  }

  importBundle(data: Uint8Array, options: {
    keepAvailableId?: boolean;
    targetId?: string;
    prepareDraft?: (profile: AppearanceProfile) => void;
  } = {}): AppearanceProfile {
    if (!(data instanceof Uint8Array) || data.length > THEME_ARCHIVE_BYTES)
      throw new Error('appearance_invalid');
    let total = 0, videoBytes = 0,
      count = 0;
    const videos = new Set<string>();
    const entries = unzipSync(data, {
      filter: (item) => {
        if (isWallpaperVideoPath(item.name.replace(/^[^/]+\/assets\//, 'assets/'))) {
          if (options.prepareDraft || videos.size >= backgroundKeys.length || videos.has(item.name) || !item.originalSize) throw Error('appearance_invalid_archive');
          videos.add(item.name);
          videoBytes += item.originalSize;
        } else total += item.originalSize;
        if (
          ++count > 1024 ||
          !Number.isSafeInteger(item.originalSize) ||
          total > APPEARANCE_ASSET_LIMITS.archiveBytes ||
          total + videoBytes > THEME_ARCHIVE_BYTES ||
          item.name
            .split('/')
            .some((part) => ['__proto__', 'constructor', 'prototype'].includes(part)) ||
          !/^(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/?$/.test(item.name)
        )
          throw new Error('appearance_invalid_archive');
        return !item.name.endsWith('/');
      },
    });
    const manifests = Object.keys(entries).filter(
      (file) => file === 'theme.json' || file.endsWith('/theme.json'),
    );
    const manifest = Object.prototype.hasOwnProperty.call(entries, 'theme.json')
      ? 'theme.json'
      : manifests.length === 1
        ? manifests[0]
        : undefined;
    if (!manifest) throw new Error('appearance_invalid_archive');
    const prefix = manifest.slice(0, -'theme.json'.length),
      staging = '.imports/' + randomUUID();
    try {
      this.ensureDirectory(staging);
      for (const [file, content] of Object.entries(entries)) {
        if (!file.startsWith(prefix)) throw new Error('appearance_invalid_archive');
        const relative = file.slice(prefix.length);
        const target = this.location(staging + '/' + relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      }
      const profile = this.readProject(staging, { importedVideos: new Set([...videos].map(file => file.slice(prefix.length))) });
      // Updates are validated before saving. Never overwrite the working folder during extraction.
      if (options.targetId !== undefined) {
        if (!validId(options.targetId)) throw Error('appearance_invalid');
        return { ...profile, id: options.targetId, revision: 0 };
      }
      options.prepareDraft?.(profile);
      if (!options.keepAvailableId || this.index().records[profile.id] || fs.existsSync(this.location(this.draft(profile.id))))
        profile.id = randomUUID();
      profile.revision = 0;
      this.writeDraft(profile);
      return profile;
    } finally {
      if (fs.existsSync(this.location(staging)))
        fs.rmSync(this.location(staging), { recursive: true, force: true });
    }
  }
  prepareDraft(id: string, project = false): LocalAppearanceSnapshot {
    const current = this.index().records[id];
    const profile = current ? this.readProject(current.current) : newAppearance(id);
    if (project && !current)
      profile.shell = structuredClone(
        { ...APPEARANCE_CAPABILITIES.shell.project.template, files: THEME_CHAT_STARTER },
      ) as AppearanceProfile['shell'];
    this.ensureDraft(profile);
    return this.load();
  }
  private activate(index: Index, id: string | null, shell: boolean, keepShell: boolean) {
    if (shell) {
      if (index.baseId === undefined) index.baseId = index.activeId;
      if (index.baseId === id) index.baseId = null;
    } else if (keepShell && index.baseId !== undefined && index.activeId !== id) {
      index.baseId = id;
      return;
    } else {
      delete index.baseId;
    }
    index.activeId = id;
  }
  private libraryFiles(id: string) {
    if (!validId(id)) throw Error('appearance_invalid');
    const index = this.index();
    const record = index.records[id];
    const saved = record ? this.readProject(record.current) : undefined;
    let draft: AppearanceProfile | undefined;
    if (fs.existsSync(this.location(this.draft(id)))) {
      try {
        draft = this.readProject(this.draft(id));
        if (draft.id !== id) throw Error('appearance_id_mismatch');
      }
      catch { throw Error('theme_draft_invalid'); }
    }
    const local = saved ?? draft;
    if (!local) throw Error('appearance_not_found');
    const hash = fingerprint(local);
    const working = draft && fingerprint(draft);
    const active = index.activeId === id || !!local.wallpaper && usesWallpaper(index, id);
    const token = JSON.stringify([record?.current, hash, working, active]);
    return { saved, draft, state: { hash, token, active, shell: Boolean(local.shell),
      revision: saved?.revision ?? 0, draftHash: working, editedDraft: !!working && working !== hash } };
  }
  libraryState(id: string) {
    const { state, saved, draft } = this.libraryFiles(id);
    return { ...state, icon: this.appearanceDefaults ? widgetIcon((saved ?? draft)!) : undefined };
  }
  applyLibraryUpdate(profile: AppearanceProfile, apply: boolean, update: LibraryUpdate, draftOnly = false) {
    // Recheck after the dialog, network request and package preparation, including edits outside Chatter.
    const { state, saved, draft } = this.libraryFiles(profile.id);
    if (update.token !== state.token || apply !== state.active || profile.revision !== state.revision ||
        Boolean(profile.shell) !== state.shell || profile.wallpaper !== (saved ?? draft)?.wallpaper) throw Error('appearance_conflict');
    if (update.copyName) {
      const copy = { id: randomUUID(), revision: 0, name: update.copyName.slice(0, 80) };
      if (saved) this.save({ ...saved, ...copy }, false);
      if (draft && (!saved || state.editedDraft)) this.writeDraft({ ...draft, ...copy,
        name: saved && draft.name !== saved.name ? draft.name : copy.name });
      if (this.libraryState(profile.id).token !== update.token) throw Error('appearance_conflict');
    }
    if (!saved || draftOnly) {
      this.writeDraft(profile);
      return this.load();
    }
    return this.save(profile, apply, false, true);
  }
  private chooseWallpaper(index: Index, id: string | null | undefined, displayId?: string) {
    if (displayId !== undefined) {
      if (index.wallpaperMode !== 'separate' || typeof displayId !== 'string' || !/^-?\d{1,16}$/.test(displayId)) throw Error('appearance_invalid');
      // Empty string means automatic. Missing entries inherit the common choice.
      (index.wallpaperScreens ??= {})[displayId] = id === undefined ? '' : id;
    } else {
      index.wallpaperId = id;
    }
  }

  save(profile: AppearanceProfile, apply: boolean, keepShell = false, replaceDraft = false, displayId?: string): LocalAppearanceSnapshot {
    profile = parseAppearanceProfile(profile);
    const index = this.index(),
      previous = index.records[profile.id];
    const current = previous ? this.readProject(previous.current) : null;
    if (current && current.wallpaper !== profile.wallpaper) throw Error('appearance_kind_mismatch');
    let draftBefore: string | undefined;
    let refreshDraft = false;
    try {
      const working = this.readDraft(profile.id);
      draftBefore = profileContent(working);
      refreshDraft = Boolean(current && (replaceDraft || draftBefore === profileContent(current)) && draftBefore !== profileContent(profile));
    } catch { /* An unfinished or invalid external draft must be retained. */ }
    if ((current?.revision ?? 0) !== profile.revision) throw new Error('appearance_conflict');
    if ((index.activeId === profile.id || usesWallpaper(index, profile.id) && profile.wallpaper) && !apply)
      throw new Error('appearance_active_requires_apply');
    const published = { ...profile, revision: (current?.revision ?? 0) + 1 };
    const snapshot = this.snapshot(published);
    index.records[profile.id] = {
      current: snapshot,
      ...(previous ? { previous: previous.current } : {}),
    };
    if (profile.wallpaper) {
      if (apply) {
        if (displayId !== undefined || !usesWallpaper(index, profile.id)) this.chooseWallpaper(index, profile.id, displayId);
      }
    } else if (apply) this.activate(index, profile.id, Boolean(profile.shell), keepShell);
    else if (profile.shell && index.baseId === profile.id) index.baseId = null;
    index.revision++;
    this.commit(index);
    this.ensureDraft(published);
    if (refreshDraft) {
      try {
        if (profileContent(this.readDraft(profile.id)) === draftBefore) this.writeDraft(published);
      } catch { /* The published snapshot is committed; leave any newer draft intact. */ }
    }
    try {
      this.pruneSnapshots(profile.id, index.records[profile.id]);
    } catch {
      /* Publication already committed; cleanup may be retried later. */
    }
    return this.load();
  }
  change(command: any): LocalAppearanceSnapshot {
    if (command?.action === 'save' && command.libraryUpdate)
      return this.applyLibraryUpdate(parseAppearanceProfile(command.profile), command.apply, command.libraryUpdate);
    if (command?.action === 'save' && typeof command.apply === 'boolean')
      return this.save(command.profile, command.apply, command.keepShell === true, false, command.displayId);
    const index = this.index();
    if (command?.revision !== index.revision) throw new Error('appearance_conflict');
    if (command.action === 'wallpaper-layout') {
      if (!['mirror', 'span', 'separate'].includes(command.mode)) throw Error('appearance_invalid');
      index.wallpaperMode = command.mode;
    } else if (command.action === 'wallpaper') {
      if (command.id != null && (!validId(command.id) || !index.records[command.id]))
        throw new Error('appearance_not_found');
      if (command.id != null) {
        const info = this.projectInfo(index.records[command.id].current);
        if (!info || info.shell || !info.wallpaper && !info.hasEffectCode) throw Error('appearance_kind_mismatch');
      }
      this.chooseWallpaper(index, command.id, command.displayId);
    } else if (command.action === 'activate') {
      if (command.id !== null && (!validId(command.id) || !index.records[command.id]))
        throw new Error('appearance_not_found');
      const entry = command.id && this.projectInfo(index.records[command.id].current);
      if (entry?.wallpaper) throw Error('appearance_kind_mismatch');
      this.activate(index, command.id, Boolean(entry?.shell), command.keepShell === true);
    } else if (command.action === 'delete') {
      if (!validId(command.id)) throw new Error('appearance_not_found');
      const draft = this.draft(command.id);
      if (!index.records[command.id] && !fs.existsSync(this.location(draft)))
        throw new Error('appearance_not_found');
      delete index.records[command.id];
      index.deletedIds = [...new Set([...(index.deletedIds ?? []), command.id])];
      if (index.baseId === command.id) index.baseId = null;
      if (index.wallpaperId === command.id) index.wallpaperId = null;
      for (const [screen, id] of Object.entries(index.wallpaperScreens ?? {}))
        if (id === command.id) index.wallpaperScreens![screen] = null;
      if (index.activeId === command.id) {
        index.activeId = index.baseId ?? null;
        delete index.baseId;
      }
      if (fs.existsSync(this.location(draft))) {
        this.ensureDirectory('.trash');
        fs.renameSync(
          this.location(draft),
          this.location('.trash/' + command.id + '-' + randomUUID()),
        );
      }
    } else if (command.action === 'rollback') {
      if (!validId(command.id) || !index.records[command.id]?.previous)
        throw new Error('appearance_not_found');
      const record = index.records[command.id];
      const current = this.readProject(record.current),
        previous = this.readProject(record.previous!);
      return this.save({ ...previous, revision: current.revision }, index.activeId === command.id || !!current.wallpaper && usesWallpaper(index, command.id));
    } else throw new Error('appearance_invalid');
    index.revision++;
    this.commit(index);
    return this.load();
  }
  wasDeleted(id: string): boolean {
    return this.index().deletedIds?.includes(id) ?? false;
  }
  private draftInfo(id: string) {
    const folder = this.draft(id);
    return { id, directory: this.location(folder), ...this.projectInfo(folder) };
  }
  findDraft(id: string) {
    try {
      const draft = this.draftInfo(id);
      if (fs.lstatSync(draft.directory, { throwIfNoEntry: false })?.isDirectory()) return draft;
    } catch { /* Removed, replaced or no longer safe to read. */ }
  }
  draftChanges(ids: string[]): DraftChanges {
    return { directory: this.directory, changes: ids.map(id => ({ id, draft: this.findDraft(id) })) };
  }
  watch(callback: (ids?: string[]) => void) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const changed = new Set<string>();
    let unknown = false;
    const flush = () => {
      const ids = unknown ? undefined : [...changed];
      changed.clear();
      unknown = false;
      callback(ids);
    };
    const watcher = fs.watch(this.location('.drafts'), { recursive: true }, (_, filename) => {
      const id = filename?.split(/[\\/]/, 1)[0];
      if (!id) unknown = true;
      else if (validId(id)) changed.add(id);
      else return;
      clearTimeout(timeout);
      timeout = setTimeout(flush, 180);
    });
    watcher.on('error', () => { clearTimeout(timeout); unknown = true; flush(); });
    return () => {
      clearTimeout(timeout);
      watcher.close();
    };
  }
  writeSdkFile(name: string, source: string) {
    const file = 'docs/' + name;
    this.write(file, source);
    return this.location(file);
  }
  // Return exact read_file paths before the long guide, including in workspaces
  // where directory listing is disabled. Derive line numbers from the same
  // markdown written by writeDocumentation, never from user project files.
  sdkFiles(widget = false) {
    return {
      instructions: 'For an existing draft requested by the user, start with read_file on draftsDirectory/<id>/theme.json. Substitute its folder ID, follow the entry and relative imports. Skip explore_fs and terminal commands. For a new project choose an unused ID and write under draftsDirectory/<id>/. For nativeEffects use the offset and limit in sections. Before edit_file_lines read the target lines with read_file for a fresh file snapshot_id, even after write_file. UI snapshots only identify controls.',
      draftsDirectory: this.location('.drafts'),
      template: this.location('template.json'),
      ...(widget ? { components: this.location('docs/ui-components.md') } : {
        wallpaper: this.location('docs/live-wallpapers.md'),
      }),
      testing: this.location('docs/testing-ui.md'),
      declarations: this.location('chatter-ui.d.ts'),
      nativeEffects: this.location('docs/native-effects.md'),
      sections: NATIVE_EFFECT_SECTIONS,
    };
  }
  documentation(kind?: 'appearance' | 'shell') {
    const file = kind === 'appearance' ? 'docs/appearance.md' : kind === 'shell' ? 'docs/shells.md' : 'THEMES.md';
    const sdk = this.sdkFiles();
    const references = kind === 'appearance' ? {
      guides: { anchors: this.location('docs/theme-anchors.md'), styles: this.location('docs/theme-styles.md') },
      examples: { messageAnchor: this.location('examples/appearance/message-anchor.tsx'), styles: this.location('examples/appearance/selectors.css') },
    } : kind === 'shell' ? {
      template: this.location('templates/component/theme.json'),
      htmlTemplate: this.location('templates/html/theme.json'),
    } : {};
    return { path: this.location(file), readme: this.read(file, 256_000), sdk: { ...sdk, ...references } };
  }
  readDocumentation(): string {
    return this.documentation().readme;
  }
  private writeDocumentation() {
    this.installLibraryTypes();
    this.write('THEMES.md', THEME_README);
    this.ensureDirectory('docs');
    this.write('docs/runtime-tools.md', RUNTIME_TOOLS_GUIDE);
    for(const [name,text]of Object.entries(TOOL_SURFACES_EXAMPLES))this.write('examples/tools/'+name,text);
    for (const [name, text] of Object.entries(THEME_GUIDES)) this.write('docs/' + name, text);
    for (const [name, text] of Object.entries(THEME_STYLE_EXAMPLES)) this.write('examples/appearance/' + name, text);
    for (const [name, text] of Object.entries(THEME_SETTINGS_EXAMPLES)) this.write('examples/settings/' + name, text);
    for (const [name, text] of Object.entries(THEME_CHAT_SDK_EXAMPLES)) this.write('examples/chat/' + name, text);
    for(const [name,text] of Object.entries(THEME_EFFECTS_EXAMPLES))this.write('examples/effects/'+name,text);
    for(const [name,text] of Object.entries(THEME_DND_EXAMPLES))this.write('examples/dnd/'+name,text);
    const { shell: _shell, template: _template, paletteExample: _paletteExample, ...appearance } = APPEARANCE_CAPABILITIES;
    const { template: _materialTemplate, ...materials } = appearance.materials;
    this.write('docs/appearance.json', JSON.stringify({ ...appearance, materials }, null, 2) + '\n');
    this.writeProject('templates/component', {
      ...newAppearance('my-theme'),
      readme: '# My shell\n\nDescribe the visual idea, component structure, supported features and known limitations here.\n\nThe entry and appearance settings are in theme.json. Read docs/shells.md in the workspace for the app API.\n',
      shell: { ...APPEARANCE_CAPABILITIES.shell.project.template, files: THEME_CHAT_STARTER } as AppearanceProfile['shell'],
    });
    this.writeProject('templates/html', {
      ...newAppearance('my-theme'),
      readme: '# My HTML shell\n\nDescribe the visual idea, local scripts/styles, supported features and known limitations here.\n\nThe entry is declared in theme.json. Read docs/shells.md in the workspace for the app API.\n',
      shell: APPEARANCE_CAPABILITIES.shell.template as AppearanceProfile['shell'],
    });
    this.write('template.json', JSON.stringify(newAppearance('my-theme'), null, 2) + '\n');
    this.writeSdkDeclarations('');
    this.refreshDraftDeclarations();
  }
  static compilerOptions(modules: string) {
    return {
      target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react',
      noEmit: true, allowJs: true, skipLibCheck: true, lib: ['ES2022', 'DOM'],
      paths: { '@/*': ['./*'], three: [modules + '/@types/three/build/three.module.d.ts'],
        '*': [modules + '/*', modules + '/@types/*'] },
    };
  }
  static sdkDeclarations(): Record<string, string> {
    return {
      'chatter.d.ts': appearanceDeclarations,
      'chatter-ui.d.ts': appearanceUIDeclarations,
      'runtime-sdk.d.ts': RUNTIME_SDK_TYPES,
      'ui-components.d.ts': UI_COMPONENT_TYPES,
      'ui-primitives.d.ts': UI_PRIMITIVE_TYPES,
      'select-control.d.ts': SELECT_CONTROL_TYPES,
      'runtime-services-types.d.ts': RUNTIME_SERVICES_TYPES,
      'settings-sdk.d.ts': SETTINGS_SDK_TYPES,
      'settings-store.d.ts': SETTINGS_STORE_TYPES,
      'chat-sdk.d.ts': CHAT_SDK_TYPES,
      'chat-store.d.ts': CHAT_STORE_TYPES,
      'effects-sdk.d.ts': EFFECTS_SDK_TYPES,
      'behavior-sdk.d.ts': BEHAVIOR_TYPES,
      'theme-storage-sdk.d.ts': STORAGE_SDK_TYPES,
      'theme-storage-types.d.ts': STORAGE_CONTRACT_TYPES,
      'ai-sdk.d.ts': AI_SDK_TYPES,
      'custom-tools-sdk.d.ts': CUSTOM_TOOLS_TYPES,
      'channels-sdk.d.ts': CHANNELS_TYPES,
      'notifications-sdk.d.ts': NOTIFICATIONS_SDK_TYPES,
      'theme-notifications-types.d.ts': NOTIFICATIONS_CONTRACT_TYPES,
      'chat-settings-sdk.d.ts': CHAT_SETTINGS_SDK_TYPES,
      'room-session-sdk.d.ts': SESSION_SDK_TYPES,
      'room-session-types.d.ts': SESSION_CONTRACT_TYPES,
      'tool-surfaces-sdk.d.ts': TOOL_SURFACES_SDK_TYPES,
      'tool-surfaces-types.d.ts': TOOL_SURFACES_TYPES,
      'settings-integrations-sdk.d.ts': SETTINGS_INTEGRATIONS_SDK_TYPES,
      'settings-integrations-contract.d.ts': SETTINGS_INTEGRATIONS_CONTRACT_TYPES,
      'settings-import-types.d.ts': SETTINGS_IMPORT_TYPES,
      'local-mcp-spec.d.ts': SETTINGS_LOCAL_MCP_TYPES,
      'theme-ai-types.d.ts': AI_CONTRACT_TYPES,
      'theme-effects-types.d.ts': EFFECTS_CONTRACT_TYPES,
    };
  }
  private writeSdkDeclarations(directory: string) {
    for (const [name, source] of Object.entries(LocalAppearanceStore.sdkDeclarations())) {
      const file = path.posix.join(directory, name);
      const target = this.location(file);
      if (fs.existsSync(target) && fs.statSync(target).size === Buffer.byteLength(source)
        && fs.readFileSync(target, 'utf8') === source) continue;
      this.write(file, source);
    }
  }
  private refreshDraftDeclarations() {
    for (const entry of fs.readdirSync(this.location('.drafts'), { withFileTypes: true })) {
      if (!entry.isDirectory() || !validId(entry.name)) continue;
      const directory = this.draft(entry.name);
      try {
        const manifest = JSON.parse(this.read(directory + '/theme.json'));
        if (manifest.shell?.language === 'tsx' || fs.existsSync(this.location(directory + '/' + EFFECT_ENTRY)))
          this.writeSdkDeclarations(directory);
      } catch {
        // An external editor may still be creating this project.
      }
    }
  }
  static libraryTypesDirectory() {
    return [path.join(__dirname, '../theme-libraries'), path.join(__dirname, '../../dist/theme-libraries')]
      .find(folder => fs.existsSync(path.join(folder, 'types.zip')));
  }
  private installLibraryTypes(){
    const source = LocalAppearanceStore.libraryTypesDirectory();
    if(!source)return; // Source-only tests do not need optional build artifacts.
    const data=fs.readFileSync(path.join(source,'types.zip')),digest=createHash('sha256').update(data).digest('hex');
    if(!fs.existsSync(this.location('types/.version'))||this.read('types/.version')!==digest){
      for(const [name,bytes] of Object.entries(unzipSync(data))){
        if(name.includes('\\')||name.split('/').some(part=>!part||part==='..'||part==='.'||part.startsWith('.')))throw new Error('appearance_invalid_library_types');
        const target='types/node_modules/'+name;this.ensureDirectory(path.posix.dirname(target));fs.writeFileSync(this.location(target),bytes);
      }
      this.write('types/.version',digest);
    }
    this.write('docs/libraries.json',fs.readFileSync(path.join(source,'versions.json'),'utf8'));
  }
}

const appearanceDeclarations = `export type MessageAction = 'copy'|'downloadDocx'|'sendTelegram'|'fork'|'edit'|'delete'|'regenerate'|'regenerateHint'|'speak'|'regenerateSpeech'|'activateVariant';
export type ToolCall={id?:string;name:string;label:string;kind:'search'|'note'|'file'|'terminal'|'browser'|'clock'|'avatar'|'tool';target:string;status:'running'|'error'|'returned'|'unknown';internal:boolean;confirmed:boolean;arguments:unknown;resultPreview?:string;children:ToolCall[]};
export type WorkLogStep={type:'message'|'activity';text:string}|{type:'tool';call:ToolCall};
export type DocumentPreview={kind:'pdf'|'docx'|'spreadsheet'|'text'|'unsupported';name:string;mimeType:string;sizeBytes:number;text:string;html?:string;pageCount?:number};
export type DocumentPage={source:string;width:number;height:number;page:number;pageCount:number};
export type TokenUsage={promptTokens:number;completionTokens:number;totalTokens:number;cacheHitTokens:number;cacheMissTokens:number;reasoningTokens:number};
export type MessageInfo={modelName:string|null;providerName:string|null;tokenCount:number|null;tokenCountSource:'provider'|'estimate'|null;usage:TokenUsage|null;performance:{firstTokenLatencyMs:number;generationMs:number;totalMs:number;tokensPerSecond:number}|null};
export type ReasoningLevel='none'|'minimal'|'low'|'medium'|'high'|'xhigh';
export type Models={loading:boolean;busy:boolean;error:string|null;selectedId:string|null;automaticLabel:string;defaultId?:string|null;inherited?:boolean;inheritedLabel?:string;automaticSupportsVision:boolean;contextLimit:number|null;reasoning?:{label:string;selectedLevel:ReasoningLevel|null;defaultLevel?:ReasoningLevel|null;inherited?:boolean;options:{value:ReasoningLevel|null;label:string;disabled?:boolean}[]};items:{id:string;name:string;description:string;supportsVision:boolean;isFree:boolean;contextLength:number|null;averageTokensPerSecond:number|null;intelligenceTier:number|null;priceTier:number|null}[]};
export type ContextSummary={kind:"summary";title:string;content:string;throughTimelineIndex:number;sourceMessageCount:number;tokenCount:number;contextLimit:number;modelName:string|null;providerName:string|null;updatedAt:number};
export type Context={summary:ContextSummary|null;source:"provider"|"local"|null;measurementStale:boolean;showTokens:boolean;limit:number|null;tokens:number|null;cachePercent:number|null;messagesTokens:number|null;reasoningTokens:number|null;systemPromptTokens:number|null;activeMessages:number|null;archivedMessages:number|null;latest:(TokenUsage&{modelName:string|null})|null};
export type DiceMode='normal'|'always_one'|'always_twenty';
export type DiceStatus='idle'|'rolling'|'success'|'crit'|'fail'|'crit_fail';
export type AppearanceDiceMode=DiceMode;
export type AppearanceDiceStatus=DiceStatus;
export type Dice={enabled:boolean;mode:DiceMode;status:DiceStatus;value:number|null;canControl?:boolean};
export type Voice={status:'idle'|'requesting'|'recording'|'transcribing';canStart:boolean;error:string|null;partialText:string;transcript:{id:number;text:string}|null;
  call?:{canStart:boolean;muted:boolean;label:string;status:'idle'|'connecting'|'listening'|'transcribing'|'thinking'|'speaking'|'muted'}};
export type SettingValue=string|number|boolean;
export type SettingsField={id:string;groupId:string;label:string;help:string;type:'select'|'toggle'|'number'|'time'|'text';value:SettingValue;savedValue:SettingValue;dirty:boolean;error:string|null;visible:boolean;options?:{value:string;label:string;disabled?:boolean;language?:string;gender?:string;description?:string;tagline?:string}[];min?:number;max?:number;step?:number;maxLength?:number};
export type SettingsSection={id:string;groupId:string;label:string;mode:'native'|'hybrid'|'fields'};
export type SettingsSearchResult={sectionId:string;key:string;title:string;sectionTitle:string;fieldId:string|null;operationId:string|null;native:boolean};
export type SettingsState={scopeId?:string;groups:{id:string;label:string}[];sections:SettingsSection[];query:string;results:SettingsSearchResult[];hasMoreResults:boolean;editors?:Record<string,NonNullable<SettingsState['editor']>>;editor:{id:string;sectionId:string;loading:boolean;busy:boolean;dirty:boolean;error:string|null;progress?:{phase:string;message?:string;done?:number;total?:number}|null;fields:SettingsField[];groups:{id:string;label:string}[];actions:{id:string;label:string;disabled:boolean;active:boolean}[];requests:SettingsRequestDescriptor[];links:{id:string;label:string;sectionId:string;target:string}[]}|null};
${SETTINGS_REQUEST_DECLARATIONS}
export type Message={timelineIndex:number|null;archived:boolean;agentId?:number|null;agentName?:string|null;authorId?:number|null;authorName?:string|null;isOwn?:boolean;id:number;role:string;content:string;createdAt:number;streaming:boolean;hasSpeech:boolean;reasoningContent:string;workLog:WorkLogStep[];toolStatus:string|null;variantIndex:number;variantCount:number;actions:MessageAction[];editableContent?:string;info:MessageInfo;images:{url:string;type:'user_photo'|'generated'|'external'}[];attachments:{url:string;name:string;filename:string;mimeType:string;sizeBytes:number}[]};
export type MessageContent=Pick<Message,'content'|'reasoningContent'|'workLog'|'toolStatus'|'streaming'|'hasSpeech'|'images'|'attachments'>;
export type ConfirmationNode={type:'text'|'code'|'markdown'|'json'|'email';text:string}|{type:'diff';before:string;after:string}|{type:'group';label?:string;children:ConfirmationNode[]}|{type:'field';fieldId:string}|{type:'action';actionId:string};
export type ConfirmationField={id:string;label:string;type:string;value:string|boolean;disabled:boolean;options?:{value:string;label:string}[]};
export type ConfirmationAction={id:string;label:string;disabled:boolean;group:'primary'|'review'|'permissions'|'content';comment?:boolean};
export type Confirmation={id:string;title:string;summary:string;ready:boolean;revision:number;busy:boolean;customizable:boolean;content:ConfirmationNode[];fields:ConfirmationField[];actions:ConfirmationAction[]};
export type LabelKey=${APPEARANCE_LABEL_KEYS.map(key => JSON.stringify(key)).join('|')};
export type Labels=Record<LabelKey,string>&Partial<Record<string,string>>;
export type ChatMenuAction='rename'|'downloadDocx'|'move'|'setBotHidden'|'delete'|'leave';
export type FolderMenuAction='create'|'rename'|'delete';
export type MenuItem={id:string;label:string;disabled:boolean;dangerous:boolean;requiresConfirmation:boolean};
export type ThemeWidgetInfo = { id:string; projectId:string; name:string; width:number; height:number };
export type ThemeWidgetProject = {id:string;name:string;installed:boolean;pending:boolean;unavailable:boolean};
export type ThemeWidgetLibrary = {
  projects:ThemeWidgetProject[]; loading:boolean; adding:string|null; error:string|null;
  labels:Record<'title'|'add'|'preview'|'update'|'unavailable'|'search'|'nothingFound'|'empty'|'loading',string>;
};
export type ThemeState = {
  widgets?:ThemeWidgetInfo[];
  widgetLibrary?:ThemeWidgetLibrary;
  notifications?:import('./theme-notifications-types').ThemeNotificationsState;
  themeEffects?:import('./theme-effects-types').ThemeEffectsPreferences;
  themeAudio?:import('./theme-effects-types').ThemeAudioState;
  widget?:{instanceId:string;projectId:string;layout:{placement:string;width:number;height:number;sizing?:'content'|'fixed';shape:'auto'|'horizontal'|'vertical'|'square'};palette:Record<string,string>};
  scopeId?:string;
  chats: {id:number;title:string;folderId:number|null;updatedAt:number;isOwner:boolean|null;botHidden:boolean;actions:ChatMenuAction[]}[];
  folders: {id:number;name:string;count:number;actions:('rename'|'delete')[]}[];
  library:{busy:boolean;operation:string|null;error:string|null;canCreateFolder:boolean;filters?:ChatLibraryFilters;filterOptions?:{prompts:{id:number;name:string}[];models:string[]};limits:{chatTitle:number;folderName:number}};
  sections: {folderId:number|null;total:number;loaded:number;hasMore:boolean;loading:boolean}[];
  view:'home'|'conversation';conversation?:{viewId:string;chatId:number|null};/** @deprecated Use conversation.chatId. */activeChatId:number|null;query:string;loading:boolean;
  messages:Message[];
  models:Models;context:Context;voice:Voice;dice?:Dice;
  room?:SettingsChatRoom;
  tools?:import('./tool-surfaces-types').ThemeToolsState;
  settings:SettingsState;
  speech:{messageId:number|null;status:'idle'|'loading'|'playing'|'paused';canControl?:boolean};
  confirmations:Confirmation[];
  messagesLoading:boolean;hasOlderMessages:boolean;olderMessagesLoading:boolean;sending:boolean;generation?:'idle'|'waiting'|'reasoning'|'content';canSend:boolean;attachmentCount:number;
  composerFocused?:boolean;typing?:boolean;lastActivityAt?:number|null;
  composer:{busy:boolean;error:string|null;items:{id:string;kind:'image'|'document';name:string;mimeType:string;sizeBytes:number}[];limits:{maxImageCount:number;maxImageBytes:number;maxDocumentBytes:number;imageFormats:string[];documentExtensions:string[]}};
  locale:string;dark:boolean;palette:{background:string;text:string;accent:string;surface:string};labels:Labels;
};
export interface ThemeAPI {
  notificationAction(id:string,revision:number,action:'dismiss'|'action'|'cancel'):boolean;
  runDecision(options:import('./theme-ai-types').ThemeDecisionOptions,onProgress?:(event:import('./theme-ai-types').ThemeAiEvent)=>void,key?:string):Promise<import('./theme-ai-types').ThemeDecisionResult>;
  agentSession(options:import('./theme-ai-types').ThemeSessionOperation):Promise<import('./theme-ai-types').ThemeAgentHistory | {ok:true}>;
  runAgent(options:import('./theme-ai-types').ThemeTextAgentOptions,onProgress?:(event:import('./theme-ai-types').ThemeAiEvent)=>void,key?:string):Promise<import('./theme-ai-types').ThemeAgentResult>;
  generateImage(options:import('./theme-ai-types').ThemeImageOptions,onProgress?:(event:import('./theme-ai-types').ThemeAiEvent)=>void,key?:string):Promise<import('./theme-ai-types').ThemeGeneratedImage>;
  tools:{list():Promise<{tools:import('./runtime-services-types').RuntimeToolDefinition[]}>;call(operation:string,params?:Record<string,unknown>,key?:string):Promise<any>;cancel(requestId:string):boolean};
    callService(operation:string,params?:Record<string,unknown>,requestId?:string):Promise<unknown>;
  cancelServiceRequest(requestId:string):boolean;
  cancelAiRequest(key:string):boolean;
  assetSource(path:string):string;
  subscribeLocalAssets(listener:(files:Record<string,{name:string;size:number;url:string}>|null)=>void):()=>void;
  changeLocalAsset(key:string,operation:'glb'|'image'|'hdr'|'remove'):Promise<boolean>;
  requestThemeStorage(request:import('./theme-storage-types').ThemeStorageRequest):Promise<import('./theme-storage-types').ThemeStorageSnapshot>;
  subscribeThemeStorage(listener:(snapshot:import('./theme-storage-types').ThemeStorageSnapshot)=>void):()=>void;
  addWidget(scopeId:string,projectId:string):boolean;
  previewWidget(scopeId:string,projectId:string):boolean;
  placeWidgetSurface(placement:import('./tool-surfaces-types').SurfacePlacement):boolean;
  getToolsState():import('./tool-surfaces-types').ThemeToolsState|undefined;
  openTool(id:import('./tool-surfaces-types').ToolKind,options?:{presentation?:'theme'|'native'|'external'}):boolean;
  closeTool(id:import('./tool-surfaces-types').ToolKind):boolean;
  minimizeTool(id:import('./tool-surfaces-types').ToolKind):boolean;
  restoreTool(id:import('./tool-surfaces-types').ToolKind):boolean;
  focusTool(id:import('./tool-surfaces-types').ToolKind):boolean;
  placeToolSurface(placement:import('./tool-surfaces-types').ThemeToolPlacement):boolean;
  getToolSurface(id:string):{id:string;ready:boolean;error?:string}|undefined;
  subscribeToolSurfaces(listener:()=>void):()=>void;
  getThemeEnvironment():{visible:boolean;scopeId?:string;preferences?:import('./theme-effects-types').ThemeEffectsPreferences;audio?:import('./theme-effects-types').ThemeAudioState};
  subscribeThemeEnvironment(listener:(environment:ReturnType<ThemeAPI['getThemeEnvironment']>)=>void):()=>void;
  setThemeEffectsPreferences(patch:Partial<import('./theme-effects-types').ThemeEffectsPreferences>):boolean;
  themeAudio(action:import('./theme-effects-types').ThemeAudioAction['action'],options?:Omit<import('./theme-effects-types').ThemeAudioAction,'type'|'action'>):boolean;
  requestSettings<S extends keyof SettingsRequestContract,O extends keyof SettingsRequestContract[S]>(sectionId:S,operation:O,...args:SettingsRequestParameters<S,O>):Promise<SettingsRequestResult<S,O>>;
  requestSettings<S extends keyof SettingsRequestContract,O extends keyof SettingsRequestContract[S]>(sectionId:S,operation:O,params:SettingsRequestParameters<S,O>[0],onProgress?:(event:{type:'text'|'reasoning'|'status';text:string})=>void,key?:string):Promise<SettingsRequestResult<S,O>>;
  getSettingsSections():SettingsSection[];searchSettings(query:string):boolean;openSettingsSection(sectionId:string):boolean;openSettingsSession(sectionId:string):boolean;
  setSettingValue(sectionId:string,fieldId:string,value:SettingValue):boolean;saveSettingsSection(sectionId:string):boolean;
  discardSettingsSection(sectionId:string):boolean;reloadSettingsSection(sectionId:string):boolean;
  runSettingsAction(sectionId:string,actionId:string):boolean;
  cancelSettingsRequest(requestId:string):boolean;
  cancelSettingsRequests(sectionId:string):boolean;
  setDiceMode(mode:DiceMode):boolean;
  resetModel():boolean;
  resetReasoning():boolean;
  selectModel(id:string|null):boolean;
  selectReasoning(level:ReasoningLevel|null):boolean;
  startVoiceRecording():boolean;stopVoiceRecording():boolean;cancelVoiceRecording():boolean;
  startVoiceCall():boolean;endVoiceCall():boolean;setVoiceCallMuted(muted:boolean):boolean;
  getChatMenu(id:number):MenuItem[];getFolderMenu(id:number):MenuItem[];
  renameChat(id:number,title:string):boolean;downloadChatDocx(id:number):boolean;
  moveChat(id:number,folderId:number|null):boolean;setChatBotHidden(id:number,hidden:boolean):boolean;
  deleteChat(id:number,confirmed:boolean):boolean;leaveChat(id:number,confirmed:boolean):boolean;
  createFolder(name:string):boolean;renameFolder(id:number,name:string):boolean;deleteFolder(id:number,confirmed:boolean):boolean;
  imageSource(messageId:number,url:string,width?:number):string;
  fullImageSource(messageId:number,url:string):string;
  readAttachment(messageId:number,index:number):Promise<DocumentPreview>;
  renderAttachmentPage(messageId:number,index:number,page:number,width?:number):Promise<DocumentPage>;
  chooseAttachments():boolean;attachPastedFiles():boolean;removePendingAttachment(id:string):boolean;clearPendingAttachments():boolean;pendingAttachmentSource(id:string):string;
  openImage(messageId:number,url:string):boolean;downloadImage(messageId:number,url:string):boolean;
  openAttachment(messageId:number,index:number):boolean;downloadAttachment(messageId:number,index:number):boolean;
  openLink(messageId:number,url:string):boolean;copyText(messageId:number,text:string):boolean;
  subscribe(callback:(state:ThemeState)=>void,options?:{navigation?:boolean;confirmations?:boolean;notifications?:boolean}):()=>void;
  openChat(id:number):void;newChat():void;showHome():void;openConversation():void;
  sendMessage(text:string):boolean;stopGeneration():void;loadOlderMessages():void;
  loadMore(folderId:number|null):void;search(query:string,filters?:ChatLibraryFilters):void;attachFiles():boolean;openLibrary():void;openSettings(sectionId?:string,target?:string):boolean;
  copyMessage(id:number):boolean;downloadMessageDocx(id:number):boolean;sendMessageToTelegram(id:number):boolean;
  forkFromMessage(id:number):boolean;editMessage(id:number,text:string,expectedVariantIndex?:number):boolean;openMessageEditor(id:number):boolean;deleteMessage(id:number):boolean;
  regenerateMessage(id:number,hint?:string):boolean;requestRegenerationHint(id:number):boolean;
  activateMessageVariant(id:number,index:number):boolean;speakMessage(id:number):boolean;regenerateSpeech(id:number):boolean;
  getSpeechLevel(messageId:number):number|null;subscribeSpeechLevel(listener:()=>void):()=>void;
  pauseSpeech():boolean;resumeSpeech():boolean;stopSpeech():boolean;reviewConfirmation(id:string):boolean;
  setConfirmationField(id:string,fieldId:string,value:string|boolean):boolean;
  runConfirmationAction(id:string,actionId:string,revision:number,comment?:string):boolean;
}
export type ChatLibraryFilters={promptId?:number|null;model?:string|null;hasFiles?:boolean;hasImages?:boolean};
declare global {interface Window {chatter:ThemeAPI}}
`;

const appearanceUIDeclarations = `declare module '*.css';
declare module '@chatter/ui' {
  /** One controller per installed widget instance. Top-level methods are asynchronous, one-way actions. */
  export type WidgetViewProps<T> = {
    [K in keyof T]: T[K] extends (...args: infer A) => unknown ? (...args: A) => void : T[K]
  };
  export function defineWidget<T extends object>(definition: {
    /** Execute view in the controller. Declarative elements only, no DOM refs. */
    render?: 'controller';
    controller(): T;
    view(props: WidgetViewProps<T>): import('react').ReactNode;
  }): () => import('react').ReactNode;
  /** Shared snapshots and layer events for effects and widget controllers. */
  export function useShared<T = unknown>(): T | null;
  export function getShared<T = unknown>(): T | null;
  export function useEvent<T = unknown>(name: string, handler: (payload: T, source: {surface:number; layer:string}) => void): void;
  export function emit(name: string, payload?: unknown, target?: {surface?:number; layer?:string; chatId?:number}): Promise<number>;
  export type WorldPoint = {x:number; y:number};
  export type WorldRect = WorldPoint & {width:number; height:number};
  /** Effect layer only. Projects world bounds and forwards optional pointer events to the controller. */
  export function WorldView(props:{bounds:WorldRect; interaction?:string; children?:import('react').ReactNode}): import('react').ReactElement | null;
  export type WorldInteraction = WorldPoint & {type:'enter'|'leave'|'down'|'drag'|'up'|'click'|'cancel'; dx:number; dy:number; buttons:number};
  export type CollisionShape = ({type:'rect'} & WorldRect) | ({type:'circle';radius:number} & WorldPoint)
    | {type:'polyline';points:WorldPoint[];width:number} | {type:'polygon';points:WorldPoint[]};
  export type SpaceOptions = {
    width:number; height:number; cellSize?:number; costs?:ArrayLike<number>;
    obstacles?:readonly CollisionShape[]; areas?:readonly {shape:CollisionShape;cost:number}[];
  };
  export type LocalTrip = Pick<TravelOptions,'speed'|'signal'|'acceleration'|'braking'|'curve'|'inertia'|'onMotion'|'gaits'|'strideLength'>
    & { radius?:number; onMove(point:WorldPoint):void };
  export type LocalSurface = Pick<WorldAnchor,'id'|'rect'|'shape'|'objectId'> & {kind:'object'|'display'};
  export type LocalHit = Omit<SurfaceHit,'anchor'> & {anchor:LocalSurface};
  export type LocalSpace = {
    readonly viewport?: WorldRect;
    /** This card is projected onto the desktop. Independent of overlay permission. */
    readonly onDesktop: boolean;
    findPath(from:WorldPoint,to:WorldPoint,radius?:number):WorldPoint[]|null;
    travelTo(from:WorldPoint,to:WorldPoint,options:LocalTrip):Promise<TravelResult>;
    toLocal(point:WorldPoint,view:WorldRect):WorldPoint;
    toWorld(point:WorldPoint,view:WorldRect):WorldPoint;
    project(shape:CollisionShape,view:WorldRect):CollisionShape;
    nearestSurface(probe:Omit<SurfaceProbe,keyof SurfaceFilter> & {kind?:'object'|'display'}):LocalHit|undefined;
    trajectory(probe:Omit<TrajectoryProbe,keyof SurfaceFilter> & {kind?:'object'|'display'}):{
      point:WorldPoint; velocity:WorldPoint; duration:number; hit?:LocalHit};
  };
  /** Private controller geometry. No objects are shared until explicitly published. */
  export function useSpace(options:SpaceOptions):LocalSpace;
  export type WorldObject = {id:string; properties?:Record<string,unknown>; collidable?:boolean}
    & ({bounds:WorldRect;shape?:never}|{shape:CollisionShape;bounds?:never});
  export type WorldAnchor = {
    shape?:CollisionShape;
    id:number; kind:string; rect:WorldRect; contentRect:WorldRect; surface:number; seed:number; hasBackground:boolean;
    windowId?:number; target?:string; active?:boolean; expanded?:boolean; peer?:string; name?:string;
    projectId?:string; instanceId?:string; regionId?:string; properties?:Record<string,unknown>;
    owner?:string; objectId?:string; self?:boolean; collidable?:boolean; visible?:boolean;
  };
  export type WorldWindow = {
    id:number; rect:WorldRect; kind:'main'|'chat'|'widget'|'external'; visible:boolean;
    minimized:boolean; maximized:boolean; z:number; widget?:{name:string; projectId:string; instanceId:string};
  };
  export type WorldQuery = {
    kind?:string; properties?:Record<string,unknown>; excludeSelf?:boolean; visible?:boolean;
    collidable?:boolean; near?:WorldPoint & {radius:number};
  };
  export type WorldWindowHit = Omit<WorldWindow,'kind'> & {
    kind:'window'; windowKind:WorldWindow['kind']; windowId:number; collidable:true;
  };
  export type WorldDisplayHit = {kind:'display'; id:number; rect:WorldRect};
  export type SurfaceAnchor = WorldAnchor | WorldWindowHit | WorldDisplayHit;
  export type SurfaceFilter = Pick<WorldQuery,'kind'|'properties'|'excludeSelf'>;
  export type SurfaceProbe = WorldPoint & SurfaceFilter & {
    searchRadius?:number; sameDisplay?:boolean; avoid?:WorldRect[];
    direction?:'down'|'up'|'left'|'right'; maxDistance?:number; size?:Pick<WorldRect,'width'|'height'>;
  };
  export type SurfaceHit<T extends SurfaceAnchor = SurfaceAnchor> = {
    anchor:T; point:WorldPoint; distance:number; normal:WorldPoint; edge:'top'|'bottom'|'left'|'right';
  };
  export type InteractionLease = {readonly signal:AbortSignal; release():void; interact(payload?:unknown):Promise<unknown>};
  export type TravelGoal = WorldPoint | SurfaceAnchor;
  export type BodyOptions = {
    type?:'dynamic'|'static'|'kinematic'; mass?:number; velocity?:WorldPoint;
    angle?:number; spin?:number; friction?:number; restitution?:number;
  };
  export type PhysicsBody = NetworkPoint & Required<BodyOptions> & {readonly sleeping:boolean};
  export type PhysicsContact = {a:PhysicsBody; b:PhysicsBody; point:WorldPoint; normal:WorldPoint; impulse:number};
  export type Physics = Pick<LinkNetwork,'points'|'links'|'point'|'pin'|'bind'|'link'|'rope'|'clear'> & {
    readonly bodies:readonly PhysicsBody[];
    body(shape:CollisionShape, options?:BodyOptions):PhysicsBody;
    shape(body:PhysicsBody):CollisionShape;
    impulse(point:NetworkPoint, momentum:WorldPoint, at?:WorldPoint):void;
    remove(point:NetworkPoint):void;
    step(dt:number):{contacts:PhysicsContact[]; broken:NetworkLink[]};
  };
  export function createPhysics(options?:{gravity?:WorldPoint; damping?:number; iterations?:number}):Physics;
  export type CrowdOptions = SpaceOptions & {crossings?:readonly {shape:CollisionShape; capacity:number}[]};
  export type CrowdAgent = Readonly<WorldPoint & {radius:number; speed:number;
    status:'idle'|'planning'|'moving'|'queued'|'arrived'|'blocked'}>;
  export type Crowd = {
    readonly agents:readonly CrowdAgent[];
    readonly stats:Readonly<{searches:number; cacheHits:number; replans:number; neighborChecks:number}>;
    add(at:WorldPoint & {radius?:number; speed?:number}):CrowdAgent;
    moveTo(agent:CrowdAgent,to:WorldPoint):void;
    stop(agent:CrowdAgent):void;
    remove(agent:CrowdAgent):void;
    setMap(options:CrowdOptions):void;
    step(dt:number):void;
    clear():void;
  };
  /** Private local navigation. Advance once per frame in seconds. */
  export function createCrowd(options:CrowdOptions):Crowd;
  export type TransitionEndpoint = NetworkSource | (()=>WorldPoint|null|undefined);
  export type RouteTransition = {
    id:string; from:TransitionEndpoint; to:TransitionEndpoint; bidirectional?:boolean;
    sample?:(fraction:number)=>WorldPoint|null;
    speed?:number; available?:(step:RouteStep)=>boolean; cost?:number|((step:RouteStep)=>number);
  };
  export type RouteBuild = {
    /** Planning only. Return an offer for a missing transition, without side effects. */
    propose?:(gap:{from:WorldPoint; to:WorldPoint; source?:SurfaceAnchor; target?:SurfaceAnchor})=>
      {id:string; speed?:number; cost?:number}|null|undefined;
    platform?:(surface:SurfaceAnchor)=>boolean;
    /** Optional fallback presets. Only these produce 'ladder' or 'bridge' steps. */
    ladderHeight?:number; bridgeLength?:number; bridgeRise?:number;
  };
  export type JourneyPlace = WorldPoint | {
    space:LocalSpace; point:WorldPoint; exits:readonly WorldPoint[];
    view?:WorldRect | (()=>WorldRect|undefined);
  };
  export type JourneyOptions = RouteOptions & {signal?:AbortSignal; localSpeed?:number; radius?:number};
  export type JourneyPlan = {departure:WorldPoint[]; route:RouteStep[]; arrival:WorldPoint[]; cost:number};
  export type JourneyPhase = 'departure'|'desktop'|'arrival';
  export type JourneyTravel = JourneyOptions & Omit<TravelOptions,'waypoints'|'turnRadius'> & {
    onMove(screen:WorldPoint, phase:JourneyPhase, local?:WorldPoint):void;
  };
  export type RouteStep = {
    type:'walk'|'jump'|'wallJump'|'crawl'|'fly'|'transition'|'ladder'|'bridge'; from:WorldPoint; to:WorldPoint; velocity:WorldPoint;
    /** A proposed transition must be built before travel. Its transitionId comes from the offer. */
    transitionId?:string; reverse?:boolean; transitionCost?:number; proposed?:boolean;
    edge?:SurfaceHit['edge']; normal?:WorldPoint;
    gravity:number; duration:number; anchor?:SurfaceAnchor;
  };
  export type RouteOptions = SurfaceFilter & {
    /** Existing connections only. Use world.transitions() to discover published paths. */
    transitions?:readonly RouteTransition[];
    size?:Pick<WorldRect,'width'|'height'>; movement?:'platformer'|'crawl'|'fly'|'direct';
    edge?:SurfaceHit['edge']; speed?:number; arcHeight?:number;
    acceleration?:number; braking?:number; inertia?:number; curve?:(t:number)=>number;
    gravity?:number; walkSpeed?:number; maxJumpHeight?:number; maxJumpDistance?:number; maxDrop?:number;
    wallJump?:boolean; allowIntermediateSurfaces?:boolean; cost?:(step:RouteStep)=>number;
  };
  export type MotionFrame = { speed:number; velocity:WorldPoint; gait:string; phase:number; type:RouteStep['type']|'idle' };
  export type TravelOptions = Omit<RouteOptions,'size'> & {
    signal?:AbortSignal; onStep?:(step:RouteStep)=>void;
    waypoints?:readonly WorldPoint[]; turnRadius?:number; dynamicObstacles?:boolean;
    gaits?:Record<string,number>; strideLength?:number; onMotion?:(frame:MotionFrame)=>void;
  };
  export type PerformOptions = Omit<TravelOptions,'turnRadius'|'waypoints'> & {
    radius?:number; duration?:number; payload?:unknown;
    onStart?(target:WorldAnchor,result:unknown):void;
    onEnd?(target:WorldAnchor):void;
  };
  export type PerformResult = 'completed'|'unavailable'|'unreachable'|'cancelled'|'declined';
  export type TravelResult = 'arrived'|'unreachable'|'cancelled'|'unavailable';
  export type NetworkPoint = WorldPoint & {mass:number};
  export type NetworkSource = WorldPoint | Pick<WorldPin,'current'>;
  export type LinkOptions = {length?:number; stiffness?:number; breakRatio?:number};
  export type NetworkLink = Required<LinkOptions> & {a:NetworkPoint; b:NetworkPoint; broken:boolean};
  export type LinkNetwork = {
    readonly points:readonly NetworkPoint[];
    readonly links:readonly NetworkLink[];
    point(at:WorldPoint, mass?:number):NetworkPoint;
    pin(source:NetworkSource):NetworkPoint;
    bind(point:NetworkPoint, source:NetworkSource|null):void;
    impulse(point:NetworkPoint, impulse:WorldPoint):void;
    link(a:NetworkPoint, b:NetworkPoint, options?:LinkOptions):NetworkLink;
    rope(a:NetworkPoint, b:NetworkPoint, options?:LinkOptions & {segments?:number}):NetworkPoint[];
    step(dt:number):NetworkLink[];
    clear():void;
  };
  export type TrajectoryProbe = SurfaceFilter & WorldPoint & {
    velocity:WorldPoint; gravity?:number; duration:number; bounce?:number; size?:Pick<WorldRect,'width'|'height'>;
  };
  export type SpatialHandle = {
    /** Current world bounds, or null until placed. This does not publish the object. */
    bounds(): WorldRect | null;
    travelTo(goal:TravelGoal, options?:TravelOptions):Promise<TravelResult>;
    perform(action:string, options?:PerformOptions):Promise<PerformResult>;
    stopTravel():void;
    attach(windowId:number):boolean;
    detach():void;
    bringToFront():void;
    resetPosition():void;
    visibility():'visible'|'partial'|'hidden';
  };
  export type ProximityEvent = {type:'enter'|'move'; distance:number; direction:WorldPoint}
    | {type:'leave'; distance:null; direction:null};
  export type WorldPin = {
    /** Point at a fraction of a live polyline's length, or null when unavailable. */
    at(fraction:number):WorldPoint|null;
    readonly current:WorldPoint|null;
    readonly status:'attached'|'unavailable'|'removed';
    readonly reason:null|'minimized'|'hidden'|'window-missing'|'display-missing'|'offscreen'|'virtualized'
      |'surface-hidden'|'surface-closed'|'chat-changed'|'object-removed'|'removed';
  };
  export type SpatialObjectProps = {
    /** Opt in to publishing the object's current bounds and public JSON under its id. */
    properties?: WorldObject['properties']; collidable?: boolean;
    /** Published collider in local units relative to this object's top left. */
    shape?: CollisionShape;
    width?:number; height?:number;
    proximity?:number;
    onProximity?:(event:ProximityEvent)=>void;
    id?:string; ref?:import('react').Ref<SpatialHandle>; children?:import('react').ReactNode;
    position?:WorldPoint & Partial<Pick<WorldRect,'width'|'height'>>;
    anchor?:number | {id?:number; kind?:string; windowId?:number; rect:WorldPoint} | null;
    anchorLoss?:'hide'|'hold';
    depth?:'auto'|'desktop'|'window'|'topmost';
    elevation?:'auto'|'attached'|'floating'|'interactive';
    draggable?:boolean; collisions?:SurfaceFilter;
    onCollision?:(hit:SurfaceHit)=>void;
    onInteraction?:(event:WorldInteraction & {id:number; position:WorldPoint})=>void;
  };
  /** WindowOverlay, DesktopOverlay and SettingsOverlay. Position is an offset when anchored. */
  export function SpatialObject(props:SpatialObjectProps): import('react').ReactElement | null;
  /** Use "desktop" in DesktopOverlay to keep monitor-local artwork and its hit zones behind windows.
   * Numeric IDs take window-relative offsets in screen units. Width and height bound all painted content. */
  export function AttachedWindow(props:import('react').PropsWithChildren<{
    windowId?:number | 'desktop'; x?:number; y?:number; width?:number; height?:number; raised?:boolean;
  }>): import('react').ReactElement;
  /** Effect controller only. Pass null to withdraw a previously published object. */
  export function useWorldObject(spec: WorldObject | null): void;
  export function getWorld(): WorldAnchor[];
  export function useWorld(options?: { externalControls?: boolean | { windowId: number } }): WorldAnchor[];
  export function publish(value: unknown): void;
  /** Effect controller only. Coordinates match getWorld(). */
  export const world: {
    publishObject(spec: WorldObject): void;
    removeObject(id: string): void;
    query(query: WorldQuery & {kind:'window'}): WorldWindowHit[];
    query(query: WorldQuery & {kind:'object'}): (WorldAnchor & {objectId:string; owner:string; self:boolean; collidable:boolean})[];
    query(query?: WorldQuery): (WorldAnchor | WorldWindowHit)[];
    attach(anchor: SurfaceAnchor, position?: Partial<WorldPoint>): WorldPin;
    createNetwork(options?:{gravity?:WorldPoint; damping?:number; iterations?:number; shapeMemory?:number}):LinkNetwork;
    /** Bottom-center positions, screen units and seconds. Stops at first contact. */
    trajectory(probe:TrajectoryProbe): {point:WorldPoint; velocity:WorldPoint; duration:number; hit?:SurfaceHit};
    canReach(from:WorldPoint, to:TravelGoal, options?:RouteOptions):boolean;
    /** Planning only. Build the proposed connections before crossing them. */
    planRoute(from:WorldPoint, to:TravelGoal, options?:RouteOptions & {build?:RouteBuild}):RouteStep[]|undefined;
    transitions(query?:Omit<WorldQuery,'kind'|'visible'|'collidable'>):RouteTransition[];
    planJourney(from:JourneyPlace,to:JourneyPlace,options?:JourneyOptions):Promise<JourneyPlan|undefined>;
    travelBetween(from:JourneyPlace,to:JourneyPlace,options:JourneyTravel):Promise<TravelResult>;
    find(target:string, kind?:string): WorldAnchor | undefined;
    waitFor(target:string, options?:{kind?:string; active?:boolean; expanded?:boolean; timeout?:number; signal?:AbortSignal}): Promise<WorldAnchor>;
    regions(widget:WorldAnchor | undefined, regionId?:string): WorldAnchor[];
    at(x:number, y:number, key?:string): WorldAnchor[];
    near(x:number, y:number, radius:number, key?:string): WorldAnchor[];
    nearest(point:WorldPoint, key?:string): WorldAnchor | undefined;
    nearestInteraction(point:WorldPoint, action:string, options?:number | (RouteOptions & {radius?:number; reachable?:boolean})):WorldAnchor | undefined;
    findInteraction(point:WorldPoint, action:string, options?:RouteOptions & {radius?:number; reachable?:boolean; signal?:AbortSignal}):Promise<WorldAnchor | undefined>;
    reserveInteraction(target:WorldAnchor, action:string, options?:{ttl?:number} & ({signal?:AbortSignal; autoRenew?:false} | {signal:AbortSignal; autoRenew:true})):Promise<InteractionLease | undefined>;
    interact(target:WorldAnchor, action:string, payload?:unknown):Promise<unknown>;
    /** Probe from the middle of the leading edge in screen units. Defaults to down. */
    nearestSurface(probe:SurfaceProbe & {kind:'window'}): SurfaceHit<WorldWindowHit> | undefined;
    nearestSurface(probe:SurfaceProbe & {kind:'display'}): SurfaceHit<WorldDisplayHit> | undefined;
    nearestSurface(probe:SurfaceProbe): SurfaceHit | undefined;
    /** Closest exposed edge in screen units. Defaults to external windows and their top edge. */
    nearestWindowEdge(probe:WorldPoint & {windowKind?:WorldWindow['kind']; edge?:SurfaceHit['edge'];
      size?:Pick<WorldRect,'width'|'height'>; maxDistance?:number}): SurfaceHit<WorldWindowHit> | undefined;
    intersect(rect:WorldRect, key?:string): WorldAnchor[];
    windows(): WorldWindow[];
    windowAt(x:number, y:number): WorldWindow | undefined;
    displays(): {id:number; rect:WorldRect; workArea:WorldRect; scale:number}[];
    status(): {desktop:boolean; tracking:boolean};
    moveWindow(id:number, point:WorldPoint): Promise<boolean>;
    resizeWindow(id:number, size:{width:number; height:number}): Promise<boolean>;
    minimizeWindow(id:number): Promise<boolean>;
    maximizeWindow(id:number): Promise<boolean>;
    restoreWindow(id:number): Promise<boolean>;
  };
  export type EffectTarget = {
    target:string; label:string; parent:string|null; available:boolean; actions:('open'|'close')[];
    visible:boolean; active:boolean; expanded?:boolean; anchors:WorldAnchor[];
  };
  export type EffectBranch = EffectTarget & {children:EffectBranch[]};
  /** Effect controller only. */
  export const ui: {
    listTargets():EffectTarget[];
    getTarget(target:string):EffectTarget|undefined;
    tree():EffectBranch[];
    open(target:string):Promise<true>;
    close(target:string):Promise<true>;
    transform(anchor:Pick<WorldAnchor,'surface'|'id'>, pose:{
      x?:number; y?:number; rotation?:number; scale?:number;
      origin?:'center'|'top-left'|'top-right'|'bottom-left'|'bottom-right';
    }):void;
    release(anchor:Pick<WorldAnchor,'surface'|'id'>):void;
  };
  export type EffectMessageEvent = {
    kind:'message'; type:'arrival'|'streamStart'|'complete'; role:'user'|'assistant';
    duration:number; delay:number; anchor:Omit<WorldAnchor,'surface'>;
  };
  export function useMessageEvents(handler:(event:EffectMessageEvent)=>void):void;
  export function useArrival(handler:(event:EffectMessageEvent & {progress:number})=>void):void;
  /** One independent scheduler per owning controller hook. Times in seconds. */
  export type BehaviorOptions = import('./behavior-sdk').BehaviorOptions;
  export type Behavior = ReturnType<typeof import('./behavior-sdk').createBehavior>['api'];
  export function useBehavior(options?: BehaviorOptions): Behavior;
  export function useNeeds(needs: NonNullable<BehaviorOptions['needs']>): Behavior['needs'];
  export function useInteractions(objectId:string, actions:Parameters<typeof useChannel>[1]):
    {interactions:{objectId:string;channel:string;actions:string[]}};
  export type FrameScene = {
    viewport?: {x:number;y:number;width:number;height:number};
    width:number; height:number; surface:number; origin:WorldPoint; cursor:WorldPoint|null;
    /** DesktopWallpaper covers the full monitor. DesktopOverlay covers its work area. */
    view?:WorldPoint & {id:number; scale:number};
    /** True in WindowOverlay when DesktopOverlay is showing spatial projections. */
    desktop?:boolean; visible:boolean; reducedMotion:boolean; intensity:number;
    anchors:Omit<WorldAnchor,'surface'>[]; scrollTop:number; mode:'light'|'dark';
  };
  export function useScene(): FrameScene;
  export function getScene(): FrameScene;
  export function useAnchors(kind?:string): FrameScene['anchors'];
  export function Attached(props:import('react').PropsWithChildren<{anchor?:number|FrameScene['anchors'][number];
    point?:WorldPoint; x?:number; y?:number; content?:boolean}>):import('react').ReactElement|null;
  export function asset(file:string):string|undefined;
  export function useCursor(): WorldPoint | null;
  export function useInteraction(target:import('react').RefObject<Element|null> | (() => WorldRect|null),
    handler:(event:WorldInteraction & {id:number})=>void, proximity?:number,
    onProximity?:(event:ProximityEvent)=>void, passive?:boolean):void;
  export function getInteraction(): (WorldInteraction & {id:number}) | null;
  export function usePointer(handler:(event:WorldPoint & {kind:'pointer'; type:'down'|'up'|'click'|'move'|'leave';
    vx:number; vy:number; button:number; anchor?:FrameScene['anchors'][number]})=>void):void;
  export function useScroll(handler:(event:{kind:'scroll'; top:number; delta:number})=>void):void;
  /** Effect layers only. The optional minimum interval and accumulated dt are seconds. */
  export function useWorkerTask<I,O>(compute:(input:I)=>O|Promise<O>):{
    run:(input:I)=>boolean; busy:boolean; value:O|null; error:string|null;
  };
  export type PixelBatch={ x:number; y:number; width:number; height:number;
    rect(x:number,y:number,width:number,height:number,rgb:number):void;
    clear(rgb:number):void; dot(x:number,y:number,rgb:number,size?:number):void };
  export function usePixelCanvas(draw:(pixels:PixelBatch,scene:FrameScene,dt:number)=>void): import('react').RefObject<HTMLCanvasElement|null>;
  export function useFrame(draw: (scene: FrameScene, dt:number) => void, interval?:number|((scene:FrameScene)=>number)): void;
  /** Only in effects.tsx, named widget effect layers and defineWidget.controller().
   * Never call from a shell App.tsx or widget view(). Pass computed JSON to view().
   * The computation must be self-contained, without closures or imports.
   * Submission returns false while busy, after failure or after unmount. */
  export function useComputeWorker<Input, Output>(compute: (input: Input) => Output | Promise<Output>,
    onResult: (value: Output) => void, onError?: (error: Error) => void): (input: Input, transfer?: Transferable[]) => boolean;
  export function toScreen<T extends WorldPoint>(point:T): T;
  export function fromScreen<T extends WorldPoint>(point:T): T;
  export function toWindow<T extends WorldPoint>(point:T): T;
  export function toLocal<T extends WorldPoint>(point:T): T;
  export type WidgetProperties=import('./runtime-sdk').WidgetProperties;
  export type WidgetRegion=import('./runtime-sdk').WidgetRegion;
  export const useChannel:typeof import('./channels-sdk').useChannel;
  export const channels:typeof import('./channels-sdk').channels;
  export type ChannelSource=import('./channels-sdk').ChannelSource;
  export type ChannelSpec=import('./channels-sdk').ChannelSpec;
  export type ChannelInfo=import('./channels-sdk').ChannelInfo;
  export const useThemeTools:typeof import('./custom-tools-sdk').useThemeTools;
  export type ThemeTool=import('./custom-tools-sdk').ThemeTool;
  export const useChatSettings:typeof import('./chat-settings-sdk').useChatSettings;
  export const useChatRoom:typeof import('./chat-settings-sdk').useChatRoom;
  export const useRoomSession:typeof import('./room-session-sdk').useRoomSession;
  export type RoomSessionState=import('./room-session-sdk').RoomSessionState;
  export type RoomSessionSchema=import('./room-session-sdk').RoomSessionSchema;
  export type RoomRuleContext=import('./room-session-types').RoomRuleContext;
  export type RoomRuleResult=import('./room-session-types').RoomRuleResult;
  export const useRoomInvites:typeof import('./chat-settings-sdk').useRoomInvites;
  export const useRoomInvitation:typeof import('./chat-settings-sdk').useRoomInvitation;
  export type SettingsChatRoom=import('./chatter').SettingsChatRoom;
  export type SettingsRoomAgent=import('./chatter').SettingsRoomAgent;
  export type SettingsRoomPatch=import('./chatter').SettingsRoomPatch;
  export type SettingsRoomAgentPatch=import('./chatter').SettingsRoomAgentPatch;
  export type SettingsRoomInvite=import('./chatter').SettingsRoomInvite;
  export type SettingsRoomInviteInfo=import('./chatter').SettingsRoomInviteInfo;
  export type SettingsChatPreferences=import('./chatter').SettingsChatPreferences;
  export type SettingsChatConfiguration=import('./chatter').SettingsChatConfiguration;
  export type SettingsChatMemory=import('./chatter').SettingsChatMemory;
  export const useDecision:typeof import('./ai-sdk').useDecision;
  export type ThemeDecisionOptions=import('./theme-ai-types').ThemeDecisionOptions;
  export type ThemeDecisionResult=import('./theme-ai-types').ThemeDecisionResult;
  export const useAgentSessions:typeof import('./ai-sdk').useAgentSessions;
  export type ThemeAgentHistory=import('./theme-ai-types').ThemeAgentHistory;
  export type ThemeAgentSession=import('./theme-ai-types').ThemeAgentSession;
  export type ThemeAgentTurn=import('./theme-ai-types').ThemeAgentTurn;
  export const useAgent:typeof import('./ai-sdk').useAgent;
  export const useImageGenerator:typeof import('./ai-sdk').useImageGenerator;
  export type ThemeAgentOptions=import('./theme-ai-types').ThemeAgentOptions;
  export type ThemeTextAgentOptions=import('./theme-ai-types').ThemeTextAgentOptions;
  export type ThemeImageOptions=import('./theme-ai-types').ThemeImageOptions;
  export type ThemeAgentResult=import('./theme-ai-types').ThemeAgentResult;
  export type ThemeGeneratedImage=import('./theme-ai-types').ThemeGeneratedImage;
  export type ThemeAiEvent=import('./theme-ai-types').ThemeAiEvent;
  export const useThemeEffects:typeof import('./effects-sdk').useThemeEffects;
  export const useThemeStorage:typeof import('./theme-storage-sdk').useThemeStorage;
  export type ThemeStorageMeta=import('./theme-storage-sdk').ThemeStorageMeta;
  export type ThemeStorageValue=import('./theme-storage-types').ThemeStorageValue;
  export const useThemeAudio:typeof import('./effects-sdk').useThemeAudio;
  export const assetSource:typeof import('./effects-sdk').assetSource;
  export type LocalAsset={name:string;size:number;url:string};
  export type LocalAssetKind='glb'|'image'|'hdr';
  export function useLocalAsset(key:string):{
    file:LocalAsset|null; ready:boolean; available:boolean; busy:boolean; error:string|null;
    choose(kind:LocalAssetKind):Promise<boolean>; remove():Promise<boolean>;
  };
${SETTINGS_SDK_UI_EXPORTS}
${TOOL_SURFACES_UI_EXPORTS}
  export type ThemeWidgetInfo = import('./chatter').ThemeWidgetInfo;
  export function useWidgets():readonly ThemeWidgetInfo[];
  export type ThemeWidgetProject = import('./chatter').ThemeWidgetProject;
  export type ThemeWidgetLibrary = import('./chatter').ThemeWidgetLibrary;
  export function useWidgetLibrary():{
    projects:readonly ThemeWidgetProject[]; loading:boolean; adding:string|null; error:string|null;
    labels?:ThemeWidgetLibrary['labels']; add(projectId:string):boolean; preview(projectId:string):boolean;
  };
  export function WidgetPicker(props:import('react').HTMLAttributes<HTMLDivElement>):import('react').ReactElement|null;
  export function WidgetViewport(props:import('react').HTMLAttributes<HTMLDivElement> & {instanceId:string;enabled?:boolean}):import('react').ReactElement;
${SETTINGS_INTEGRATIONS_UI_EXPORTS}
${CHAT_SDK_UI_EXPORTS}
${NOTIFICATIONS_UI_EXPORTS}
  export type ImageTarget={chatId:number;messageId:number;variantIndex:number;url:string;source:string;alt:string};
  export type AttachmentTarget={chatId:number;messageId:number;variantIndex:number;index:number;url:string;name:string;mimeType:string;sizeBytes:number};
  export type ChatterStateOptions={navigation?:boolean;confirmations?:boolean;notifications?:boolean};
  export function useChatterState<T>(options:ChatterStateOptions & {select:(state:import('./chatter').ThemeState)=>T}):T|undefined;
  export function useChatterState(options?:ChatterStateOptions):import('./chatter').ThemeState|undefined;
  export type SortableListProps<T>={
    items:readonly T[]; getKey:(item:T)=>string|number; handleLabel:(item:T)=>string;
    renderItem:(item:T,index:number)=>import('react').ReactNode; onReorder:(items:T[])=>void;
    layout?:'list'|'grid'; disabled?:boolean; className?:string;
  };
  export function SortableList<T>(props:SortableListProps<T>):import('react').ReactElement;
  export type VirtualListProps<T>={
    items:readonly T[];
    getKey:(item:T,index:number)=>string|number;
    renderItem:(item:T,index:number)=>import('react').ReactNode;
    getRevision?:(item:T)=>unknown;
    keepMounted?:(item:T)=>boolean;
    listKey?:string|number|null;
    followEnd?:boolean;
    virtualize?:boolean;
    ready?:boolean;
    className?:string;
    style?:import('react').CSSProperties;
  };
  export function VirtualList<T>(props:VirtualListProps<T>):import('react').ReactElement;
  export function MessageList(props:{
    conversation:Pick<ReturnType<typeof useConversation>,'chatId'|'timeline'|'loading'>;
    Message:import('react').ComponentType<{id:number;message:ChatMessage}>;
    Summary?:import('react').ComponentType<{summary:NonNullable<ReturnType<typeof useConversation>['summary']>}>;
    className?:string;
    virtualize?:boolean;
  }):import('react').ReactElement;
${RUNTIME_SDK_UI_EXPORTS}
${UI_COMPONENT_EXPORTS}
  export function Markdown(props:{messageId:number;content:string;className?:string;style?:import('react').CSSProperties;components?:import('react-markdown').Components;onImageClick?:(image:ImageTarget)=>void}):import('react').ReactElement;
  export function Image(props:{messageId:number;url:string;alt?:string;className?:string;style?:import('react').CSSProperties;fullSize?:boolean;onImageClick?:(image:ImageTarget)=>void}):import('react').ReactElement;
  export function MessageImages(props:{message:Pick<import('./chatter').Message,'id'|'images'>;className?:string;onImageClick?:(image:ImageTarget)=>void}):import('react').ReactElement;
  export function Attachments(props:{message:Pick<import('./chatter').Message,'id'|'variantIndex'|'attachments'>;className?:string;onAttachmentClick?:(file:AttachmentTarget)=>void}):import('react').ReactElement;
}
`;
