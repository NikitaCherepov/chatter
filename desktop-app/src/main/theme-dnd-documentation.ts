export const THEME_DND_GUIDE = `# Drag and drop

## Ready-made sorting

Import SortableList from @chatter/ui for reorderable lists or a grid of cards in a React theme
or widget. The host loads dnd-kit when the list mounts. It provides the grip, focus, pointer
threshold, keyboard sorting, cancellation and reduced motion. The body can contain controls.
Supply a stable unique getKey, a localized handleLabel, renderItem and onReorder. The order
belongs to the parent. See examples/dnd/SortableList.tsx. Pass layout="grid" for a responsive
grid, disabled while saving and className for layout overrides. The CSS hooks are
.chatter-sortable, __item, __handle, __body and [data-dragging].
Use useThemeStorage for layout preferences. Reorder local IDs and join them with live data
when rendering. Keep new IDs and discard vanished ones. Use VirtualList for a long read-only
feed. SortableList keeps drop targets mounted. To build custom drop zones use the hooks below.

## Custom interactions

React themes may import @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/modifiers and
@dnd-kit/utilities. These are the same core/modifier/utility packages used by the native app,
plus the sortable helper package. Exact installed versions are in libraries.json. One optional
local bundle shares React and dnd-kit contexts across all four packages. No installation is
needed in a theme. Only these package roots are supported, not internal package subpaths.

Use DndContext/useDraggable/useDroppable/DragOverlay from core for free placement or drop zones.
Use SortableContext/useSortable/arrayMove from sortable for lists and grids. Utilities supplies
CSS.Transform.toString; modifiers supplies constraints such as restrictToWindowEdges or
restrictToVerticalAxis. These are data/hooks, not required cards or layouts. The theme owns all
markup, styles, drag handles, overlays, animation choices and state updates.

## Interaction rules

- Use stable IDs, not array positions. Put listeners/attributes on a dedicated, labelled drag
  handle and setActivatorNodeRef on it. Keep row buttons, inputs, links and text selection usable.
- Give pointer activation a small distance threshold; limit touch-action:none to drag handles
  so the rest of a long list remains scrollable.
- Supply a KeyboardSensor with sortableKeyboardCoordinates for sortable lists. Space starts
  and finishes a keyboard drag, arrows move it and Escape cancels. Localize handle labels and
  announcements/instructions when needed; core accepts accessibility configuration.
- In a sortable list pass items in the same order you render them. Apply arrayMove after a valid
  drop. On cancellation or a missing/removed destination keep the previous order. Use the
  appropriate sorting strategy for list/grid and DragOverlay for complex scrolling containers.
- Respect useThemeEffects().active when adding decorative drop transitions. Functional dragging
  must continue to work when visual effects are disabled.

## Actions and persistence

dnd-kit changes the theme's local UI state only. It does not persist chat order, move a chat to
a folder or save app configuration by itself. To move a chat into a folder call the existing
chat/folder SDK operation after a valid drop and handle its busy/error result. Use real chat and
folder IDs, permissions and available actions from the app; do not invent new bridge commands.
For theme-local sorting decide whether transient order is enough; persistent app actions require
an existing supported API. A drag inside the isolated theme cannot cross into the native UI or
serve as an OS file import. See media.md for attachment selection/paste.

`;

export const THEME_DND_EXAMPLES: Record<string, string> = {
  'SortableList.tsx': `import React from 'react';
import {SortableList as Sortable} from '@chatter/ui';

type Item={id:string;label:string};
export function SortableList({items,onReorder,handleLabel}:{
  items:Item[];onReorder:(items:Item[])=>void;handleLabel:(item:Item)=>string
}){
  return <Sortable items={items} getKey={item=>item.id} handleLabel={handleLabel}
    renderItem={item=><span>{item.label}</span>} onReorder={onReorder}/>;
}
`,
};
