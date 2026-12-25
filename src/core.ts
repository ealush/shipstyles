// `shipstyles/core`: style objects to CSS text and class names, for
// libraries that mount their own <style>. ES2020, never touches the DOM.
// Same engine and class registry as the full package.
import { createCore } from './engine.js';
import { sheetIdent } from './ident.js';
import type { createSheetReturn } from './types.js';

export { cx } from './engine.js';
export type { Styles } from './engine.js';

/** What `createSheet` returns. Named, so that a library can export one. */
export type CoreSheet = Pick<createSheetReturn, 'create' | 'getStyle'>;

export function createSheet(name: string): CoreSheet {
  const { create, getStyle } = createCore(sheetIdent(name));
  return { create, getStyle };
}
