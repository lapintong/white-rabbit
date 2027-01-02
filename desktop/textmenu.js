// The menu of a right click in a text box: cut, copy, paste and select all. Selected text elsewhere can be copied.
// A right click for which the page has a menu of its own never gets here.
import { tr } from './client/js/i18n.js';

/** The entries for what was clicked, or null if there is nothing to offer. `at` is what Electron tells about the click. */
export function textEntries({ isEditable, editFlags: can = {}, selectionText = '' }) {
  if (!isEditable) return selectionText.trim() ? [{ role: 'copy', label: tr('Copy') }] : null;
  return [
    { role: 'cut', label: tr('Cut'), enabled: !!can.canCut },
    { role: 'copy', label: tr('Copy'), enabled: !!can.canCopy },
    { role: 'paste', label: tr('Paste'), enabled: !!can.canPaste },
    { type: 'separator' },
    { role: 'selectAll', label: tr('Select all'), enabled: can.canSelectAll !== false },
  ];
}
