import { esc } from './ui.js';

// Commas between DN components are natural wrapping points. Escaped commas remain part of the component.
export function ouMarkup(ou) {
  return esc(ou).replace(/\\.|,/gu, part => part === ',' ? ',<wbr>' : part);
}
