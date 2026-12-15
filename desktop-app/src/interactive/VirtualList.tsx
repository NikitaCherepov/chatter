import * as React from 'react';
import { ChatMessagesScroll } from '../renderer/components/ChatMessagesScroll';
import { VirtualRow, VirtualRowsContext, useVirtualRows } from '../renderer/components/VirtualRows';

export type VirtualListProps<T> = {
  items: readonly T[];
  getKey: (item: T, index: number) => string | number;
  renderItem: (item: T, index: number) => React.ReactNode;
  getRevision?: (item: T) => unknown;
  keepMounted?: (item: T) => boolean;
  listKey?: string | number | null;
  followEnd?: boolean;
  virtualize?: boolean;
  ready?: boolean;
  className?: string;
  style?: React.CSSProperties;
};

type RowProps<T> = {
  id: string | number;
  item: T;
  index: number;
  revision: unknown;
  keepMounted?: boolean;
  renderItem: VirtualListProps<T>['renderItem'];
};

function Row<T>({ item, index, renderItem, ...props }: RowProps<T>) {
  return <VirtualRow {...props}>{() => renderItem(item, index)}</VirtualRow>;
}

// A revision identifies the row's data even if a stream recreates its wrapper.
const ListRow = React.memo(Row, (prev, next) =>
  prev.id === next.id && prev.index === next.index && prev.keepMounted === next.keepMounted
  && Object.is(prev.revision, next.revision) && prev.renderItem === next.renderItem
) as typeof Row;

// Regular lists use the same lightweight scroll root as the sidebar.
function ScrollRoot({ className, style, virtualize, children }: React.PropsWithChildren<{
  className: string;
  style?: React.CSSProperties;
  virtualize: boolean;
}>) {
  const root = React.useRef<HTMLDivElement>(null);
  const viewport = useVirtualRows(root, null, virtualize);
  return <div ref={root} className={className} style={style}>
    <div className="chatter-virtual-list__content">
      <VirtualRowsContext.Provider value={viewport}>{children}</VirtualRowsContext.Provider>
    </div>
  </div>;
}

export function VirtualList<T>({
  items, getKey, renderItem, getRevision, keepMounted, listKey = 0, followEnd = false,
  virtualize = true, ready = true, className = '', style,
}: VirtualListProps<T>) {
  const classes = ('chatter-virtual-list ' + className).trim();
  const rows = items.map((item, index) => {
    const key = getKey(item, index);
    return <ListRow key={key} id={key} item={item} index={index} renderItem={renderItem}
      revision={getRevision ? getRevision(item) : item} keepMounted={keepMounted?.(item)} />;
  });

  if (followEnd) return <ChatMessagesScroll
    resetKey={listKey}
    ready={ready}
    virtualize={virtualize}
    className={classes}
    style={style}
    contentClassName="chatter-virtual-list__content chatter-message-list__content"
  >{rows}</ChatMessagesScroll>;

  return <ScrollRoot key={listKey} className={classes} style={style} virtualize={ready && virtualize}>
    {rows}
  </ScrollRoot>;
}
