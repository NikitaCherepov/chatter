import * as React from 'react';
import { loadLibrary } from './theme-libraries';
import type { SortableRows as Rows } from './SortableRows';

// The widget build substitutes a renderer import for the isolated theme bundle.
export const SortableRows = React.lazy(async () => {
  await loadLibrary('dnd');
  return { default: (window as any).ChatterDnd.SortableRows as typeof Rows };
}) as unknown as typeof Rows;
