import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { unzipSync } from 'fflate';
import * as ts from 'typescript';
import { LocalAppearanceStore } from './local-appearance';
import { EFFECT_ENTRY, type AppearanceCodeDiagnostic } from './appearance-project';

// Compile exactly the reviewed sources. Resolution is confined to the snapshot,
// bundled declarations and TypeScript's standard library, even for reference tags.
export function checkEffects(files: Record<string, string>) {
  const sdk = LocalAppearanceStore.sdkDeclarations();
  const root = '/widget';
  const sources = new Map<string, string>();
  for (const [file, text] of Object.entries({ ...files, ...sdk })) sources.set(root + '/' + file, text);
  const directory = LocalAppearanceStore.libraryTypesDirectory();
  if (!directory) throw Error('widget_typecheck_unavailable');
  const types = unzipSync(readFileSync(path.join(directory, 'types.zip')));
  for (const [file, bytes] of Object.entries(types)) sources.set('/modules/' + file, Buffer.from(bytes).toString('utf8'));
  const { options } = ts.convertCompilerOptionsFromJson({
    ...LocalAppearanceStore.compilerOptions('/modules'), types: [], resolveJsonModule: true,
  }, root);
  const host = ts.createCompilerHost(options);
  const lib = path.resolve(path.dirname(ts.getDefaultLibFilePath(options)));
  const standard = (file: string) => path.resolve(path.dirname(file)) === lib && /^lib[.\w-]*\.d\.ts$/.test(path.basename(file));
  const key = (file: string) => path.posix.resolve(root, file.replaceAll('\\', '/'));
  host.getCurrentDirectory = () => root;
  host.readFile = file => standard(file) ? ts.sys.readFile(file) : sources.get(key(file));
  host.fileExists = file => standard(file) ? ts.sys.fileExists(file) : sources.has(key(file));
  host.directoryExists = () => true;
  host.getDirectories = () => [];
  host.realpath = file => file;
  const program = ts.createProgram([EFFECT_ENTRY, ...Object.keys(sdk)], options, host);
  if (program.getGlobalDiagnostics().length) throw Error('widget_typecheck_unavailable');
  const diagnostics: AppearanceCodeDiagnostic[] = [];
  for (const item of ts.getPreEmitDiagnostics(program)) {
    if (item.category !== ts.DiagnosticCategory.Error || !item.file || item.file.isDeclarationFile) continue;
    const { line, character } = item.file.getLineAndCharacterOfPosition(item.start ?? 0);
    diagnostics.push({ file: path.posix.relative(root, key(item.file.fileName)), line: line + 1, column: character + 1,
      message: ts.flattenDiagnosticMessageText(item.messageText, '\n').slice(0, 1000) });
    if (diagnostics.length === 20) break;
  }
  return diagnostics;
}

process.parentPort?.once('message', ({ data }) => process.parentPort.postMessage(checkEffects(data)));
