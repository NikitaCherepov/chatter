import type { AppearanceShellState } from '../../main/appearance-shell-types';
import type { EffectActions } from './native-effect-actions';
import { getToolLayout, openTool, openToolInLastLayout } from './tools';

export type EffectTarget = {
  target: string; label: string; parent: string | null; available: boolean; actions: 'open'[];
};

// Only static labels and destinations cross the frame boundary. No chat names,
// search queries, settings values or native element references.
export function effectTargets({ labels, settings, tools }: AppearanceShellState) {
  const targets: EffectTarget[] = [];
  function add(target: string, label: string, parent: string | null, open = false, available = true) {
    targets.push({ target, label, parent, available, actions: open && available ? ['open'] : [] });
  }
  add('chats', labels.allChats, null);
  add('chats.new', labels.newChat, 'chats');
  add('chats.search', labels.search, 'chats');
  add('settings', labels.settings, null, true);
  for (const group of settings?.groups ?? [])
    add('settings.group.' + group.id, group.label, 'settings');
  for (const section of settings?.sections ?? [])
    add('settings.' + section.id, section.label, 'settings.group.' + section.groupId, true);
  add('tools', labels.tools ?? 'Tools', null, true);
  for (const tool of tools?.catalog ?? []) {
    const { mode } = getToolLayout(tool.id);
    add('tools.' + tool.id, tool.title, 'tools', true, tool.available && mode !== 'external' && mode !== 'theme');
  }
  return targets;
}

// Validate against the live native catalog, including after a permission dialog.
export function effectDestination(actions: EffectActions, target: unknown) {
  if (typeof target !== 'string' || target.length > 100) return;
  const state = actions.current();
  if (!effectTargets(state).some(entry => entry.target === target && entry.actions.includes('open'))) return;
  if (target === 'settings') return () => actions.handle({ type: 'openSettings' });
  if (target === 'tools') return () => openTool();
  const section = state.settings?.sections.find(s => 'settings.' + s.id === target);
  if (section) return () => actions.handle({ type: 'openSettings', sectionId: section.id });
  const tool = state.tools?.catalog.find(t => 'tools.' + t.id === target);
  if (tool) return () => openToolInLastLayout(tool.id);
}
