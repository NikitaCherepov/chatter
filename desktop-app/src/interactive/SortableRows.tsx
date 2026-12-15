import * as React from 'react';
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, arrayMove, rectSortingStrategy, verticalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { CSS } from '@dnd-kit/utilities';
import type { Button } from './ui-components';

type Id = string | number;
export type SortableListProps<T> = {
  items: readonly T[];
  getKey: (item: T) => Id;
  handleLabel: (item: T) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
  onReorder: (items: T[]) => void;
  layout?: 'list' | 'grid';
  disabled?: boolean;
  className?: string;
};

type Controls = { animate: boolean; Handle: typeof Button; disabled?: boolean };

function SortableRow({ id, label, animate, disabled, Handle, children }:
  React.PropsWithChildren<Controls & { id: Id; label: string }>) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } =
    useSortable({ id, disabled, transition: animate ? undefined : null });
  return <li ref={setNodeRef} className="chatter-sortable__item" data-item={id}
    data-dragging={isDragging || undefined}
    style={{ transform: CSS.Translate.toString(transform), transition }}>
    <Handle variant="ghost" ref={setActivatorNodeRef} {...attributes} {...listeners}
      className="chatter-sortable__handle" data-drag-handle={id} disabled={disabled} aria-label={label} title={label}>
      <svg viewBox="0 0 12 18" width="12" height="18" fill="currentColor" aria-hidden="true">
        {[3, 9, 15].map(y => <g key={y}><circle cx="3" cy={y} r="1.45"/><circle cx="9" cy={y} r="1.45"/></g>)}
      </svg>
    </Handle>
    <div className="chatter-sortable__body">{children}</div>
  </li>;
}

export function SortableRows<T>({ items, getKey, handleLabel, renderItem, onReorder,
  layout = 'list', className = '', ...controls }: SortableListProps<T> & Controls) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const [sorting, setSorting] = React.useState(false);
  const ids = items.map(getKey);
  const end = ({ active, over }: DragEndEvent) => {
    setSorting(false);
    if (controls.disabled || !over || active.id === over.id) return;
    const from = ids.indexOf(active.id), to = ids.indexOf(over.id);
    if (from >= 0 && to >= 0) onReorder(arrayMove([...items], from, to));
  };
  const grid = layout === 'grid';
  return <DndContext sensors={sensors} collisionDetection={closestCenter}
    modifiers={grid ? undefined : [restrictToVerticalAxis]}
    onDragStart={() => setSorting(true)} onDragCancel={() => setSorting(false)} onDragEnd={end}>
    <SortableContext items={ids} strategy={grid ? rectSortingStrategy : verticalListSortingStrategy}>
      <ul data-chatter-sorting={sorting || undefined}
        className={('chatter-sortable chatter-sortable--' + layout + ' ' + className).trim()}>
        {items.map((item, i) => <SortableRow key={ids[i]} id={ids[i]} label={handleLabel(item)} {...controls}>
          {renderItem(item, i)}
        </SortableRow>)}
      </ul>
    </SortableContext>
  </DndContext>;
}
