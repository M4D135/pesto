// Ajouter ce PC and Noms disponibles when the site catalogue cannot be read. The reason given by the engine stays on
// screen with the retry button until the next attempt. Shown as a field message it was replaced by « Ce champ est
// obligatoire. » at the first click, so the technician never learned why the list was empty. Nothing can be chosen,
// validated or computed without the sites: the three controls are disabled meanwhile.
import { icon } from '../icons.js';
import { esc } from '../ui.js';

export function sitesGate(formHost, reload) {
  let reason = null;
  const controls = () => formHost.querySelectorAll('[name="site"], [name="service"], [type="submit"]');
  // Capture: also stops a submission requested by the command palette before the form validates empty lists.
  formHost.addEventListener('submit', (e) => { if (reason !== null) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  formHost.addEventListener('click', (e) => {
    if (!e.target.closest('[data-retry-sites]')) return;
    reload();
    formHost.querySelector('[name="site"]').focus(); // the button is removed: keep the keyboard focus in the form
  });
  return {
    get failed() { return reason !== null; },
    /** A new read starts: the previous reason goes away and the controls come back. */
    clear() {
      reason = null;
      formHost.querySelector('[data-zone="sites-retry"]')?.remove();
      controls().forEach((control) => { control.disabled = false; });
    },
    fail(text) {
      reason = String(text ?? '');
      controls().forEach((control) => { control.disabled = true; });
      formHost.querySelector('[type="submit"]').parentElement.insertAdjacentHTML('beforebegin',
        `<div class="sites-retry" data-zone="sites-retry">
          <p class="k-msg error" role="alert">${icon('alert')}<span>Les sites n’ont pas pu être chargés : ${esc(reason)}</span></p>
          <div class="row-actions"><button class="btn" type="button" data-retry-sites>${icon('refresh')}Réessayer le chargement des sites</button></div>
        </div>`);
    },
  };
}
