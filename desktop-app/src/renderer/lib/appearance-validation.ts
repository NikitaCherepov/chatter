import { compileAppearanceProject } from './appearance-project';
import type { AppearanceProfile } from './appearance-schema';
export async function validateAppearanceCode(profile: AppearanceProfile) {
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
    if (result?.error) throw new Error(result.error);
    if (result?.lock) profile.shell.files['package-lock.json'] = result.lock;
  }
}
