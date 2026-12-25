import type { AppearanceShellState } from '../../main/appearance-shell-types';
import type { EffectActions } from './native-effect-actions';
import { closeToolsPanel, getToolLayout, openTool, openToolInLastLayout } from './tools';

export type EffectAction = 'open' | 'close';
export type EffectTarget = {
  target: string; label: string; parent: string | null; available: boolean; actions: EffectAction[];
};

// Only static labels and destinations cross the frame boundary. No chat names,
// search queries, settings values or native element references.
export function effectTargets({ labels, settings, tools }: AppearanceShellState) {
  const targets: EffectTarget[] = [];
  function add(target: string, label: string, parent: string | null, actions: EffectAction[] = [], available = true) {
    targets.push({ target, label, parent, available, actions: available ? actions : [] });
  }
  add('chats', labels.allChats, null);
  add('chats.new', labels.newChat, 'chats');
  add('chats.search', labels.search, 'chats');
  add('settings', labels.settings, null, ['open', 'close']);
  for (const group of settings?.groups ?? [])
    add('settings.group.' + group.id, group.label, 'settings');
  for (const section of settings?.sections ?? [])
    add('settings.' + section.id, section.label, 'settings.group.' + section.groupId, ['open']);
  add('tools', labels.tools ?? 'Tools', null, ['open', 'close']);
  for (const tool of tools?.catalog ?? []) {
    const { mode } = getToolLayout(tool.id);
    add('tools.' + tool.id, tool.title, 'tools', ['open'], tool.available && mode !== 'external' && mode !== 'theme');
  }
  return targets;
}

// Validate against the live native catalog, including after a permission dialog.
export function effectDestination(actions: EffectActions, target: unknown, action: unknown = 'open') {
  if (action !== 'open' && action !== 'close') return;
  if (typeof target !== 'string' || target.length > 100) return;
  const state = actions.current();
  if (!effectTargets(state).some(entry => entry.target === target && entry.actions.includes(action))) return;
  const { inspection } = actions;
  if (action === 'close') {
    if (target === 'settings') return actions.closeSettings;
    if (target === 'tools') return inspection ? () => inspection.action({ type: 'closeToolsPanel' }) : closeToolsPanel;
    return;
  }
  if (target === 'settings') return () => actions.handle({ type: 'openSettings' });
  if (inspection && (target === 'tools' || target.startsWith('tools.')))
    return () => inspection.action({ type: 'openTool', target });
  if (target === 'tools') return () => openTool();
  const section = state.settings?.sections.find(s => 'settings.' + s.id === target);
  if (section) return () => actions.handle({ type: 'openSettings', sectionId: section.id });
  const tool = state.tools?.catalog.find(t => 'tools.' + t.id === target);
  if (tool) return () => openToolInLastLayout(tool.id);
}
