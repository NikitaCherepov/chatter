import { compileAppearanceProject } from './appearance-project';
import type { AppearanceProfile } from './appearance-schema';
export async function validateAppearanceCode(profile: AppearanceProfile) {
  if (profile.effectSource && window.electronAPI?.localAppearance) {
    const result = await window.electronAPI.localAppearance({ action: 'compile-effect', source: profile.effectSource, files: profile.effectFiles });
    if (result?.error) throw Object.assign(new Error(result.error), { diagnostics: result.diagnostics });
    if (profile.wallpaper && !result?.layers?.includes('DesktopWallpaper'))
      throw Object.assign(new Error('appearance_build_failed'), {
        diagnostics: [{ file: 'effects.tsx', message: 'Export DesktopWallpaper for a standalone wallpaper.' }],
      });
  }
  if (!profile.shell || profile.shell.language === 'html') return;
  const compiler = await import('typescript');
  const { diagnostics } = compileAppearanceProject(
    profile.shell,
    compiler.default ?? compiler,
  );
  if (diagnostics.length)
    throw Object.assign(new Error('appearance_build_failed'), { diagnostics });
  if (profile.shell.files['package.json'] && window.electronAPI?.localAppearance) {
    const result = await window.electronAPI.localAppearance({ action: 'prepare-packages', project: profile.shell });
    if (result?.error) throw Object.assign(new Error(result.error), { diagnostics: result.diagnostics });
    if (result?.lock) profile.shell.files['package-lock.json'] = result.lock;
  }
}

export function formatAppearanceDiagnostic(item: { file: string; line?: number; column?: number; message: string }) {
  const location = item.line == null ? item.file : `${item.file}:${item.line}:${item.column}`;
  return location + ' ' + item.message;
}
