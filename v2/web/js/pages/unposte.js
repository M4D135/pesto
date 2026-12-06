// Un poste — renommage et déplacement (mission Pesto v2). Recherche bornée puis identité lue (computer.inspect) ;
// le nom est calculé par names.preview avant toute activation. Renommage : plan lié à l'aperçu, confirmation exacte,
// exécution unique, reçu. Déplacement seul comme V1 GoMoveOnly : identité relue, capacité serveur, plan et confirmation.
// Même site = OU inchangée, donc la destination exclut le site courant. Collision après
// préparation = nouvel aperçu + nouveau clic, jamais de nouvel ajout automatique.
import { icon } from '../icons.js';
import { ouMarkup } from '../directory-text.js';
import { esc, applyVars, errorText, announce, toast, formatDateTime } from '../ui.js';
import { field, createForm, pill } from '../kit/index.js';
import { completePreview } from '../state.js';
import { serviceCodeSpec } from '../service-code.js';
import { confirmAndExecute, refusalMarkup, receiptMarkup, receiptFeedback } from '../writeflow.js';
import { stageRestart } from './receipt-actions.js';

const TYPES = [
  { value: 'P', label: 'Portable' },
  { value: 'S', label: 'Fixe' },
  { value: 'V', label: 'Virtuel' },
];

function readOnlyReason(computer) {
  if (computer.inManagedScope === false) return 'Lecture seule : ce poste est hors de la racine gérée.';
  if (computer.inManagedScope !== true) return 'Lecture seule : le périmètre de ce poste n’est pas confirmé.';
  if (computer.status !== 'known' || !computer.guid || !computer.name) return 'Lecture seule : l’identité ou l’état de ce poste n’est pas confirmé.';
  return '';
}

function operationHeading(label, computer = '') {
  return `<div class="card-head"><span class="card-icon">${icon(label === 'Renommer' ? 'sync' : 'folder')}</span>
    <h3>${label} le poste<span class="visually-hidden" data-slot="operation-target">${computer ? ' ' + esc(computer) : ''}</span></h3></div>`;
}

function identityHeading(label = 'Identité du poste', badge = '') {
  return `<div class="card-head"><span class="card-icon">${icon('shield')}</span><h2>${label}</h2>${badge}</div>`;
}

function layout() {
  return `<div class="page one-computer">
    <div class="one-intro"><header class="page-header"><div class="head-row"><span class="page-icon">${icon('monitor')}</span>
      <div class="titles"><h1 class="gradient-text">Un poste</h1><p class="subtitle">Renommer ou déplacer un poste.</p></div></div></header>
    <section class="card one-target" aria-label="Poste à modifier">
      <div class="one-target-bar">
        <form class="k-form" novalidate data-form="target"></form>
        <form class="k-form" novalidate data-form="search" hidden></form>
        <div data-zone="results" aria-live="polite"></div>
      </div>
    </section></div>
    <section class="card one-identity" data-zone="identity" aria-label="Identité du poste">
      ${identityHeading()}<p class="muted">Aucun poste sélectionné.</p>
    </section>
    <div class="one-operations">
      <section class="card one-operation" data-zone="rename" aria-label="Renommer le poste">
        ${operationHeading('Renommer')}
        <div class="one-params" data-slot="rename-content"></div>
        <div class="one-result" data-zone="rpreview" aria-live="polite"></div>
        <div class="one-action">
          <button class="btn primary" type="button" data-act="apply" aria-describedby="rename-hint" disabled>${icon('sync')}Appliquer le renommage</button>
          <span id="rename-hint" data-slot="rhint" class="muted small" role="status">Sélectionnez un poste.</span>
        </div>
      </section>
      <section class="card one-operation" data-zone="move" aria-label="Déplacer le poste"></section>
    </div>
    <section class="card one-receipts" data-zone="receipt" aria-labelledby="one-receipts-title" hidden>
      <div class="card-head"><span class="card-icon">${icon('file')}</span><h2 id="one-receipts-title">Reçus de la session</h2></div>
      <div data-slot="receipts" aria-live="polite"></div>
    </section>
  </div>`;
}

function identityMarkup(computer, live) {
  const value = (label, content, wide = false) => `<div${wide ? ' class="one-ou"' : ''}><dt>${label}</dt><dd>${content}</dd></div>`;
  const shown = (text) => esc(text || 'Non renseigné');
  const restart = computer.pendingRestart === true ? 'En attente' : computer.pendingRestart === false ? 'Aucun en attente' : 'Non vérifié';
  const details = [
    ['DNS', computer.dnsName], ['GUID', computer.guid], ['État AD', computer.status === 'known' ? 'Poste identifié' : computer.status],
    ['Redémarrage', restart], ...(computer.checks ?? []).map(check => [check.label, check.detail ?? check.state]),
  ];
  const badge = computer.pendingRestart === true ? pill('warn', 'Redémarrage en attente', { icon: 'power' })
    : computer.status === 'known' ? pill('ok', 'Identifié', { icon: 'check' }) : '';
  return `${identityHeading('Identité du poste', badge)}
    <dl class="one-identity-list">
      ${value('Nom du poste', `<strong class="mono">${shown(computer.name)}</strong>`)}
      ${value('Site', shown(computer.site))}${value('Service', shown(computer.service))}
      ${value('Système', shown(computer.os))}
      ${value('OU actuelle', `<span class="mono">${ouMarkup(computer.ou || 'Non renseignée')}</span>`, true)}
    </dl>
    <details class="one-details"><summary>Détails techniques</summary>
      <dl>${details.map(([label, text]) => `<div><dt>${esc(label)}</dt><dd>${shown(text)}</dd></div>`).join('')}</dl>
      ${live ? `<a class="btn sm" href="#/attributs?computer=${encodeURIComponent(computer.name)}">Lire les attributs AD</a>` : ''}
    </details>`;
}

export function render(main, ctx) {
  main.innerHTML = layout();
  applyVars(main);
  let alive = true;
  let searchSequence = 0;
  const route = location.hash;
  const isActive = () => alive && location.hash === route;
  let sites = [];
  let serviceSpec = serviceCodeSpec();
  let sitesState = 'idle';
  let sitesError = '';
  let sitesLoading = false;
  let inspecting = '';
  let current = null;        // computer.inspect payload
  let renamePreview = null;  // names.preview payload for the rename flow
  let busy = false;
  let selectionToken = 0;
  let renameToken = 0;       // stale names.preview responses are ignored, never painted

  const results = main.querySelector('[data-zone="results"]');
  const identity = main.querySelector('[data-zone="identity"]');
  const renameZone = main.querySelector('[data-slot="rename-content"]');
  const rpreview = main.querySelector('[data-zone="rpreview"]');
  const renameTarget = main.querySelector('[data-zone="rename"] [data-slot="operation-target"]');
  const apply = main.querySelector('[data-act="apply"]');
  const applyLabel = apply.innerHTML;
  const rhint = main.querySelector('[data-slot="rhint"]');
  const moveZone = main.querySelector('[data-zone="move"]');
  const receiptZone = main.querySelector('[data-zone="receipt"]');
  let writeAvailabilityRefresh = null;

  function addReceipt(r) {
    receiptZone.hidden = false;
    receiptZone.querySelector('[data-slot="receipts"]').insertAdjacentHTML('afterbegin', receiptMarkup(r));
    applyVars(receiptZone);
  }

  // ---------- target: this PC by default, as in V1, or another domain computer ----------

  // The engine treats the local name as the local target: Rename-Computer here, never a remote call.
  const localName = ctx.session()?.computer || '';
  // Membership read by Windows itself, without the directory; null or absent means it could not be read.
  const localJoined = ctx.session()?.localJoined;
  let target = localName ? 'local' : 'remote';
  const targetHost = main.querySelector('[data-form="target"]');
  targetHost.innerHTML = field({ name: 'target', label: 'Poste concerné', type: 'radio', width: 'full', value: target,
    options: [{ value: 'local', label: localName ? `Ce poste (${localName})` : 'Ce poste (nom non lu)', disabled: !localName },
      { value: 'remote', label: 'Un autre poste du domaine' }] });
  const targetForm = createForm(targetHost, { onChange: (values) => { if (values.target && values.target !== target) chooseTarget(values.target); } });

  function chooseTarget(next) {
    if (busy) {
      targetHost.querySelector(`input[value="${target}"]`).checked = true;
      toast('Une opération est en cours sur le poste sélectionné : terminez-la avant de changer de poste.', { tone: 'warn' });
      return;
    }
    target = next;
    applyTarget();
  }

  // Switching target drops the previous selection, so no action can reach the other computer.
  function applyTarget() {
    searchSequence++;
    searchHost.hidden = target !== 'remote';
    if (target === 'remote') {
      clearSelection('Aucun poste sélectionné.');
      results.replaceChildren();
      return;
    }
    results.innerHTML = '';
    // The join capability only says that joining is allowed; membership comes from Windows, never from that capability.
    if (localJoined === false) { inspecting = ''; selectionToken++; renameToken++; current = null; renamePreview = null; paintLocalAbsent(); return; }
    select(localName);
  }

  // A workgroup PC goes to the join page without any directory read (an AD object of the same name is not this PC);
  // a member PC whose name the directory does not know (account deleted or renamed) is checked in AD, never joined again.
  function paintLocalAbsent() {
    const member = localJoined === true;
    resetRenameAction(member ? 'Compte AD introuvable.' : 'Jonction au domaine requise.');
    identity.innerHTML = `${identityHeading()}${member
      ? `<p class="muted" role="alert">Ce poste est membre d’un domaine, mais l’annuaire ne connaît pas le nom ${esc(localName)}. Son compte a pu être supprimé ou renommé. Vérifiez-le dans l’AD avant toute intervention.</p>`
      : `<p class="muted" role="status">${localJoined === false ? 'Ce poste n’est pas membre du domaine' : 'Ce poste n’est pas encore dans l’annuaire du domaine'}. <a href="#/ajouter">Ajouter ce PC au domaine</a></p>`}`;
    paintMove();
  }

  function resetRenameAction(reason = '', computer = '') {
    apply.disabled = true;
    apply.onclick = null;
    apply.innerHTML = applyLabel; // it may have been showing an operation in progress or the restart
    apply.removeAttribute('aria-busy');
    rhint.textContent = reason;
    renameTarget.textContent = computer ? ' ' + computer : '';
    renameZone.replaceChildren();
    rpreview.replaceChildren();
  }

  function clearSelection(message) {
    resetRenameAction();
    inspecting = '';
    selectionToken++;
    renameToken++;
    current = null;
    renamePreview = null;
    identity.innerHTML = `${identityHeading()}<p class="muted" role="status">${esc(message)}</p>`;
    paintMove();
  }

  // ---------- search ----------

  const searchHost = main.querySelector('[data-form="search"]');
  searchHost.innerHTML = field({ name: 'query', label: 'Nom ou fragment', type: 'search', required: true, mono: true })
    + '<div class="row-actions"><button class="btn" type="submit" aria-label="Rechercher le poste">' + icon('search') + 'Rechercher</button></div>';
  let lastQuery = '';
  const searchForm = createForm(searchHost, {
    onChange: ({ query }) => {
      if (query === lastQuery) return;
      lastQuery = query;
      searchSequence++;
      results.replaceChildren();
      if (!busy) clearSelection('Recherchez le poste à modifier.');
    },
    onSubmit: async (values) => {
      if (!isActive() || busy) return;
      clearSelection('Recherche du poste…');
      const request = ++searchSequence;
      results.innerHTML = '<p class="muted" aria-busy="true">Recherche…</p>';
      try {
        const { items, complete } = await ctx.call('directory.search', { query: values.query, limit: 25 });
        if (!isActive() || request !== searchSequence) return;
        if (!items?.length) {
          clearSelection('Aucun poste trouvé pour cette recherche.');
          results.innerHTML = '<p class="muted">Aucun poste trouvé pour cette recherche.</p>'; return;
        }
        const list = `<ul class="result-list">${items.map((c) => `<li><button class="btn ghost sm" type="button" data-pick="${esc(c.name)}">
          ${icon('monitor')}<span class="mono">${esc(c.name)}</span><span class="muted small">${esc(c.site)} · ${esc(c.service)}</span></button></li>`).join('')}</ul>
          ${complete === false ? '<p class="muted small">Résultats tronqués : précisez la recherche.</p>' : ''}`;
        results.innerHTML = items.length > 1
          ? `<details class="one-search-results" open><summary>${items.length} postes trouvés</summary>${list}</details>` : list;
        results.querySelectorAll('[data-pick]').forEach((button) => button.addEventListener('click', () => {
          const group = button.closest('details');
          if (group && !busy) { group.open = false; group.querySelector('summary').focus(); }
          if (!same(inspecting, button.dataset.pick) && (!same(current?.name, button.dataset.pick) || ctx.session()?.retryWriteAvailability === true))
            select(button.dataset.pick);
        }));
        if (complete === true && items.length === 1 && same(items[0].name, values.query)) select(items[0].name);
        else clearSelection('Sélectionnez le poste à modifier dans les résultats.');
      } catch (err) {
        if (!isActive() || request !== searchSequence) return;
        clearSelection(errorText(err));
        results.innerHTML = `<p class="muted" role="alert">${esc(errorText(err))}</p>`;
      }
    },
  });

  // After a write the listed names may no longer exist: drop them (and any search still running) rather than
  // offer a stale row whose click would fail. No automatic re-query: the field may have been edited since.
  function staleResults() {
    searchSequence++;
    if (target === 'remote') results.innerHTML = '<p class="muted" role="status">Un poste a changé : relancez la recherche.</p>';
  }

  // ---------- identity ----------

  async function select(name, previewOnSelection = true) {
    if (busy) return;
    const selected = ++selectionToken;
    inspecting = name;
    renameToken++;
    current = null;
    resetRenameAction();
    paintMove();
    identity.innerHTML = `${identityHeading()}<p class="muted" aria-busy="true">Lecture du poste…</p>`;
    renamePreview = null;
    try {
      const inspection = ctx.call('computer.inspect', { computer: name });
      if (sitesState === 'idle') loadSites();
      const c = await inspection;
      if (!isActive() || selected !== selectionToken) return;
      if (ctx.session()?.retryWriteAvailability === true) {
        // A successful directory read can follow a transient PowerShell startup failure.
        // Overlapping selections share the refresh. A later selection may retry if it still failed.
        writeAvailabilityRefresh ??= ctx.refreshSession().catch(() => {}).finally(() => { writeAvailabilityRefresh = null; });
        await writeAvailabilityRefresh;
        if (!isActive() || selected !== selectionToken) return;
      }
      current = c;
      identity.innerHTML = identityMarkup(c, ctx.session()?.mode === 'live');
      buildRenameForm(previewOnSelection);
      paintMove();
      announce(`Poste sélectionné : ${c.name}.`);
    } catch (err) {
      if (!alive || selected !== selectionToken) return;
      current = null;
      if (target === 'local' && name === localName && err?.code === 'computer.missing') { paintLocalAbsent(); return; }
      identity.innerHTML = `${identityHeading()}<p class="muted" role="alert">${esc(errorText(err))}</p>`;
      resetRenameAction();
      renameZone.innerHTML = `<button class="btn sm" type="button" data-retry-inspect>${icon('refresh')}Relire le poste</button>`;
      renameZone.querySelector('[data-retry-inspect]').addEventListener('click', () => select(name));
      paintMove();
    } finally {
      if (selected === selectionToken) inspecting = '';
    }
  }

  // ---------- rename ----------

  const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toUpperCase() === b.trim().toUpperCase();

  // The live reader returns the naming code (PA); demonstration readers return the site id (paris).
  // Do not fall back from an unknown live code to an unrelated id with the same spelling.
  function sourceSites(computer) {
    const field = ctx.session()?.mode === 'simulation' ? 'id' : 'code';
    return sites.filter((site) => same(site[field], computer.site));
  }

  function sourceSite(computer) {
    const candidates = sourceSites(computer);
    if (candidates.length === 1) return candidates[0];
    const inSourceOu = candidates.filter((site) => typeof computer.ou === 'string' && typeof site.ou === 'string'
      && (same(computer.ou, site.ou) || computer.ou.toUpperCase().endsWith(',' + site.ou.toUpperCase())));
    return inSourceOu.length === 1 ? inSourceOu[0] : null;
  }

  function sameSite(site, computer) {
    return !!site && sourceSites(computer).some((source) => same(source.code, site.code));
  }

  function waitForSites(zone) {
    if (sitesState === 'ready' && sites.length) return false;
    const message = sitesState === 'loading'
      ? '<p class="muted" role="status" aria-busy="true">Chargement des sites avant de proposer les choix…</p>'
      : sitesState === 'failed'
      ? `<p class="muted" role="alert">Les sites n’ont pas pu être chargés : ${esc(sitesError)}</p><button class="btn" type="button" data-retry-sites>Réessayer le chargement des sites</button>`
      : '<p class="muted" role="status">Aucun site configuré : ajoutez-en dans Paramètres avant de préparer une opération.</p>';
    zone.innerHTML = message;
    zone.querySelector('[data-retry-sites]')?.addEventListener('click', loadSites);
    return true;
  }

  function buildRenameForm(previewOnSelection = true) {
    if (!current) return;
    resetRenameAction('', current.name);
    if (waitForSites(rpreview)) return;
    const target = current;
    const selected = selectionToken;
    const capRename = ctx.capability('rename');
    const blocked = readOnlyReason(target) || (!capRename.enabled && capRename.reason);
    let servicesToken = 0;
    let previewValues = null;
    let pendingToken = null;
    const site = sourceSite(current);
    renameZone.innerHTML = '<form class="k-form" novalidate data-form="rename"></form>';
    const host = renameZone.querySelector('[data-form="rename"]');
    host.innerHTML = [
      field({ name: 'type', label: 'Type', type: 'radio', options: TYPES, value: guessType(current), required: true, width: 'full' }),
      field({ name: 'site', label: 'Site', type: 'select', options: sites.map((s) => ({ value: s.id, label: `${s.name} (${s.code})` })), value: site?.id ?? '', placeholder: site ? undefined : 'Choisissez le site', required: true, width: 'half' }),
      field({ name: 'service', label: 'Service', type: 'text', value: target.service ?? '', required: true, ...serviceSpec, width: 'half' }),
      '<div class="row-actions"><button class="btn" type="submit" title="Calculer le nom libre" aria-label="Calculer le nom libre">' + icon('refresh') + 'Calculer</button></div>',
    ].join('');
    const form = createForm(host, { onSubmit: (values) => { if (!busy) return computeRename(values); } });
    const serviceInput = host.querySelector('[name="service"]');
    serviceInput.title = 'Saisir un code service ou choisir une suggestion AD.';
    serviceInput.setAttribute('aria-description', serviceInput.title);
    const serviceList = document.createElement('datalist');
    serviceList.id = 'pesto-service-suggestions-' + selected;
    serviceInput.setAttribute('list', serviceList.id);
    serviceInput.insertAdjacentElement('afterend', serviceList);
    serviceInput.addEventListener('input', () => {
      const start = serviceInput.selectionStart, end = serviceInput.selectionEnd;
      const normalized = serviceInput.value.toUpperCase();
      if (normalized !== serviceInput.value) {
        serviceInput.value = normalized;
        serviceInput.setSelectionRange(start, end);
      }
      // Editing a free-form code invalidates the previous preview immediately, not on blur.
      renameToken++; renamePreview = null; previewValues = null; paintPreview();
      previewIfReady();
    });

    async function loadServices(withPreview = false) {
      const services = ++servicesToken;
      const siteId = host.querySelector('[name="site"]').value;
      form.setMessage('service', null);
      if (!siteId) { serviceList.replaceChildren(); return; }
      serviceList.innerHTML = '';
      if (withPreview) {
        await previewIfReady();
        if (!isActive() || selected !== selectionToken || services !== servicesToken) return;
      }
      try {
        const { items } = await ctx.call('directory.services', { site: siteId });
        if (!alive || selected !== selectionToken || services !== servicesToken) return;
        serviceList.innerHTML = (items ?? []).map((s) => `<option value="${esc(s.code)}" label="${esc(s.name === s.code || !s.name ? s.code : s.name + ' (' + s.code + ')')}"></option>`).join('');
        if (!(items ?? []).length) form.setMessage('service', 'Aucun service connu pour ce site : saisissez le code manuellement.', 'warn');
      } catch (err) {
        if (!alive || selected !== selectionToken || services !== servicesToken) return;
        // La panne de suggestions ne doit pas interdire un code service saisi manuellement.
        form.setMessage('service', 'Suggestions AD indisponibles : vous pouvez saisir le code manuellement.', 'warn');
      }
    }
    host.addEventListener('change', (e) => {
      if (!['type', 'site'].includes(e.target.name)) return;
      renameToken++; renamePreview = null; previewValues = null; paintPreview();
      if (e.target.name === 'site') loadServices(true);
      else previewIfReady();
    });

    function readyToPreview(values) {
      return !!(values.type && values.site && values.service?.length === serviceInput.maxLength && !serviceInput.validity.patternMismatch);
    }

    function previewIfReady() {
      const values = form.values();
      if (readyToPreview(values)) return computeRename(values);
    }

    function paintPreview() {
      if (!renamePreview) {
        rpreview.replaceChildren();
        const ready = readyToPreview(form.values());
        apply.disabled = !ready || !capRename.enabled || !!blocked;
        rhint.textContent = blocked || (ready ? 'Le nom libre vous sera présenté avant confirmation.' : 'Choisissez le type, le site et le service pour obtenir un nom libre.');
        return;
      }
      rpreview.innerHTML = `<div class="name-preview"><details class="one-preview-details">
        <summary><span class="one-proposal"><span class="one-result-caption">Nom disponible</span><b class="name mono">${esc(renamePreview.name)}</b></span>
          <span class="one-name-disclosure">${icon('chevronRight')}Détails du nom</span></summary>
        <dl><div><dt>OU prévue</dt><dd class="mono">${ouMarkup(renamePreview.ou ?? 'Inconnue')}</dd></div>
          <div><dt>Valide jusqu’à</dt><dd>${esc(formatDateTime(renamePreview.expiresAt) ?? 'Inconnu')}</dd></div></dl>
        </details></div>`;
      apply.disabled = !capRename.enabled || !!blocked;
      rhint.textContent = blocked || '';
    }

    async function computeRename(values) {
      if (pendingToken === renameToken || !readyToPreview(values)) return;
      const token = ++renameToken;
      pendingToken = token;
      renamePreview = null; previewValues = null; apply.disabled = true;
      rhint.textContent = blocked || 'Recherche d’un nom libre…';
      rpreview.innerHTML = '<p class="muted" aria-busy="true">Calcul en cours…</p>';
      try {
        const p = await ctx.call('names.preview', {
          type: values.type, site: values.site, service: values.service, computer: target.name,
        });
        if (!alive || token !== renameToken || selected !== selectionToken) return;
        if (!completePreview(p)) {
          rpreview.innerHTML = `<p class="muted" role="status">${icon('alert')} Lecture incomplète : le nom reste inconnu.</p>`;
          rhint.textContent = blocked || 'Le moteur n’a pas pu confirmer un nom libre.';
          apply.disabled = true;
          return;
        }
        renamePreview = p;
        previewValues = { ...values };
        paintPreview();
        return p;
      } catch (err) {
        if (!alive || token !== renameToken || selected !== selectionToken) return;
        paintPreview();
        rpreview.innerHTML = refusalMarkup(err, { phase: 'prepare' });
        apply.disabled = true;
        rhint.textContent = blocked || 'Le calcul a été refusé : consultez le motif avant de réessayer.';
        announce(`Calcul refusé : ${errorText(err)}`, { assertive: true });
      } finally {
        if (pendingToken === token) pendingToken = null;
      }
    }

    async function replaceTakenPreview(values, oldName) {
      await computeRename(values);
      if (renamePreview) rhint.textContent = oldName + ' a été pris. Vérifiez le nouveau nom puis cliquez sur Appliquer le renommage.';
    }

    apply.onclick = async () => {
      if (apply.disabled || busy || current !== target || blocked || !capRename.enabled) return;
      const values = form.values();
      if ((!previewValues || !completePreview(renamePreview)) && !(await computeRename(values))) return;
      if (!isActive() || busy || selected !== selectionToken || current !== target) return;
      if (!previewValues || ['type', 'site', 'service'].some((key) => values[key] !== previewValues[key])) {
        renameToken++; renamePreview = null; paintPreview(); announce('Les choix ont changé : calculez un nouvel aperçu.'); return;
      }
      const token = renameToken;
      const previewId = renamePreview.previewId;
      const oldName = renamePreview.name;
      const changedSite = !sameSite(sites.find((site) => site.id === previewValues.site), target);
      const kind = changedSite ? 'renameMove' : 'rename';
      busy = true;
      apply.disabled = true;
      const otherAction = moveZone.querySelector('[data-act="domove"]');
      const otherWasOff = otherAction?.disabled;
      const preparing = document.createElement('p');
      preparing.className = 'muted small';
      preparing.setAttribute('role', 'status');
      preparing.setAttribute('aria-busy', 'true');
      preparing.textContent = 'Vérification du poste avant confirmation. Un diagnostic temporaire peut s’y exécuter.';
      rpreview.append(preparing);
      let phase = 'prepare';
      try {
        const plan = await ctx.call('operation.prepare', { kind, computer: target.name, previewId });
        if (!alive || selected !== selectionToken || token !== renameToken || renamePreview?.previewId !== previewId) return;
        if (!planMatchesInspection(plan, target)) {
          requireFreshInspection('L’identité AD du poste a changé depuis sa sélection. Relisez le poste avant de confirmer.', target.name);
          return;
        }
        preparing.remove();
        const guardedCall = (op, args) => {
          if (!alive || selected !== selectionToken || current !== target || token !== renameToken || renamePreview?.previewId !== previewId)
            throw Object.assign(new Error('Le poste ou les choix ont changé : préparez un nouveau plan.'), { code: 'plan.contextChanged' });
          if (op === 'operation.execute') {
            phase = 'execute';
            if (otherAction) otherAction.disabled = true;
            apply.innerHTML = `${icon('sync')}Renommage en cours…`;
            apply.setAttribute('aria-busy', 'true');
            rhint.textContent = 'Renommage en cours. Ne fermez pas Pesto.';
          }
          return ctx.call(op, args);
        };
        const outcome = await confirmAndExecute(guardedCall, plan, {
          title: `Confirmer le ${plan.kind === 'renameMove' ? 'renommage et déplacement' : 'renommage'}`,
          message: 'Le nouveau nom sera actif après un redémarrage, que vous déciderez ensuite.',
          targetKind: 'le nouveau nom',
          confirmLabel: 'Confirmer le renommage',
        });
        if (!isActive()) return;
        if (outcome.ok) {
          addReceipt(outcome.receipt);
          staleResults();
          const result = receiptFeedback(outcome.receipt);
          let staged = false;
          renamePreview = null;
          paintPreview();
          if (result.confirmed) { busy = false; select(outcome.receipt?.newName ?? target.name, false); }
          else {
            requireFreshInspection(result.text);
            // As in V1, the main button now offers the restart of the computer just renamed.
            staged = stageRestart(outcome.receipt, ctx, { button: apply, hint: rhint, isActive });
            if (staged) {
              const done = outcome.receipt.kind === 'renameMove' ? 'Renommage et déplacement effectués' : 'Renommage effectué';
              identity.innerHTML = `${identityHeading(done, pill('warn', 'Redémarrage en attente', { icon: 'power' }))}
                <p role="status"><strong class="mono">${esc(outcome.receipt.computer)}</strong> → <strong class="mono">${esc(outcome.receipt.newName)}</strong> : le nouveau nom sera actif après le redémarrage.</p>`;
              rpreview.innerHTML = `<div class="name-preview"><span class="one-proposal"><span class="one-result-caption">Nouveau nom</span>
                <b class="name mono">${esc(outcome.receipt.newName)}</b></span></div>`;
            }
          }
          // The restart window already says the result: one message at a time.
          if (!staged) toast(result.text, { tone: result.tone });
          paintMove();
        } else if (outcome.reason === 'cancelled' && selected === selectionToken && token === renameToken) {
          // Preparation consumed the preview. The next click obtains a fresh name and asks for confirmation again.
          previewValues = null;
          rhint.textContent = 'Renommage annulé. Le prochain clic actualisera le nom avant confirmation.';
        } else if (outcome.reason === 'collision' && outcome.error?.code === 'name.taken') {
          if (selected === selectionToken && token === renameToken && current === target)
            await replaceTakenPreview(values, oldName);
        } else if (outcome.reason === 'collision') {
          rpreview.innerHTML = refusalMarkup(outcome.error, { collision: true, phase });
          renamePreview = null;
          apply.disabled = true;
        } else if (outcome.reason === 'error') {
          // A transport failure or foreign receipt after execute does not prove the rename did not happen.
          if (outcome.sent) staleResults();
          rpreview.innerHTML = refusalMarkup(outcome.error, { phase });
          renamePreview = null;
          apply.disabled = true;
        }
      } catch (err) {
        if (!isActive() || selected !== selectionToken || token !== renameToken || current !== target) return;
        if (err?.code === 'identity.changed') requireFreshInspection(errorText(err), target.name);
        else if (err?.code === 'name.taken') await replaceTakenPreview(values, oldName);
        else { rpreview.innerHTML = refusalMarkup(err, { phase }); renamePreview = null; apply.disabled = true; }
      } finally {
        preparing.remove();
        busy = false;
        if (apply.getAttribute('aria-busy') === 'true') { apply.innerHTML = applyLabel; apply.removeAttribute('aria-busy'); rhint.textContent = ''; }
        if (otherAction?.isConnected) otherAction.disabled = otherWasOff;
        if (alive && current === target && renamePreview) apply.disabled = !capRename.enabled || !!blocked;
      }
    };

    paintPreview();
    // Native reads are serialized. Display the proposed name before starting optional service discovery.
    if (previewOnSelection) loadServices(!blocked);
    else serviceInput.addEventListener('focus', () => loadServices(), { once: true });
  }

  function guessType(c) {
    if (TYPES.some((type) => type.value === c.type)) return c.type;
    const m = String(c.model ?? '').toLowerCase();
    if (m.includes('portable') || m.includes('laptop')) return 'P';
    if (m.includes('virtuel') || m.includes('virtual') || m.includes('vm')) return 'V';
    if (m.includes('fixe') || m.includes('desktop')) return 'S';
    return '';
  }

  function planMatchesInspection(plan, target) {
    // The operator selected this AD object. A replacement can retain its computer name.
    const guidKey = value => String(value ?? '').replace(/^[{(]|[})]$/g, '').replaceAll('-', '').toLowerCase();
    const inspected = guidKey(target.guid);
    return /^[0-9a-f]{32}$/.test(inspected) && inspected === guidKey(plan?.computerGuid) && same(plan?.computer, target.name);
  }

  function requireFreshInspection(message, computerToRead) {
    current = null; renamePreview = null; renameToken++;
    resetRenameAction('Relisez le poste avant toute nouvelle demande.');
    staleResults();
    identity.innerHTML = `${identityHeading('État à vérifier')}<p class="muted" role="status">${esc(message)}</p>`;
    if (computerToRead) {
      renameZone.insertAdjacentHTML('beforeend', `<button class="btn" type="button" data-retry-inspect>${icon('refresh')}Relire ${esc(computerToRead)}</button>`);
      renameZone.querySelector('[data-retry-inspect]').addEventListener('click', () => select(computerToRead));
    }
    paintMove();
  }

  // ---------- move (V1 GoMoveOnly: no prior rename required) ----------

  function paintMove() {
    moveZone.innerHTML = `${operationHeading('Déplacer', current?.name)}
      <div class="one-params"></div>
      <div class="one-result"><div class="one-destination" data-slot="destination"></div>
        <div data-slot="move-feedback" aria-live="polite"></div></div>
      <div class="one-action"></div>`;
    const result = moveZone.querySelector('[data-slot="move-feedback"]');
    if (!current) {
      result.innerHTML = '<p class="muted">La destination sera disponible après lecture du poste.</p>';
      return;
    }
    const inspected = current;
    if (!inspected.name || !inspected.guid) {
      result.innerHTML = '<p class="muted" role="status">Identité incomplète. Relisez le poste.</p>';
      return;
    }
    const capMove = ctx.capability('move');
    if (!capMove.enabled) {
      result.innerHTML = `<p class="muted" role="status">${esc(readOnlyReason(inspected) || capMove.reason)}</p>`;
      return;
    }
    if (waitForSites(result)) return;
    const blocked = readOnlyReason(inspected);
    const others = sites.filter(site => site.ou && !sameSite(site, inspected) && !same(site.ou, inspected.ou));
    const currentSite = sourceSite(inspected);
    moveZone.querySelector('.one-params').innerHTML = `<div class="one-current-site"><span>Site actuel</span>
      <strong>${esc(currentSite?.code || inspected.site || 'Non renseigné')}</strong></div>
      <form class="k-form" novalidate data-form="move"></form>`;
    moveZone.querySelector('.one-action').innerHTML = `<button class="btn primary" type="button" data-act="domove" disabled>${icon('folder')}Déplacer le poste</button>
      ${blocked ? `<span class="muted small" role="status">${esc(blocked)}</span>` : ''}`;
    const host = moveZone.querySelector('[data-form="move"]');
    host.innerHTML = field({
      name: 'site', label: 'Site de destination', type: 'select', required: true,
      options: others.map(s => ({ value: s.ou, label: `${s.name} (${s.code})` })),
      placeholder: currentSite && others.length ? undefined : 'Choisissez le site de destination',
    });
    const form = createForm(host);
    const moveButton = moveZone.querySelector('[data-act="domove"]');
    const destinationText = moveZone.querySelector('[data-slot="destination"]');
    function showDestination() {
      const ou = form.values().site;
      const destination = others.find(site => site.ou === ou);
      destinationText.innerHTML = destination ? `<span class="one-result-caption">OU de destination</span><span class="mono">${ouMarkup(destination.ou)}</span>`
        : (others.length ? 'Choisissez un site.' : 'Aucun autre site disponible.');
      moveButton.disabled = !!blocked || !destination;
    }
    host.addEventListener('change', showDestination);
    showDestination();
    moveButton.addEventListener('click', async () => {
      if (busy || current !== inspected || blocked || !form.validate()) return;
      const target = current;
      const destination = form.values().site;
      const applyWasOff = apply.disabled;
      busy = true;
      result.replaceChildren();
      const preparing = document.createElement('p');
      preparing.className = 'muted small';
      preparing.setAttribute('role', 'status');
      preparing.setAttribute('aria-busy', 'true');
      preparing.textContent = 'Relecture de l’identité AD et de l’OU de destination avant confirmation…';
      result.append(preparing);
      let phase = 'prepare';
      try {
        const plan = await ctx.call('operation.prepare', { kind: 'move', computer: target.name, targetOU: destination });
        if (!alive || current !== target || form.values().site !== destination) return;
        if (!planMatchesInspection(plan, target)) {
          requireFreshInspection('L’identité AD du poste a changé depuis sa sélection. Relisez le poste avant de confirmer.', target.name);
          return;
        }
        preparing.remove();
        const guardedCall = (op, args) => {
          if (!alive || current !== target || form.values().site !== destination)
            throw Object.assign(new Error('Le poste ou la destination a changé : préparez un nouveau déplacement.'), { code: 'plan.contextChanged' });
          if (op === 'operation.execute') { phase = 'execute'; moveButton.innerHTML = `${icon('folder')}Déplacement en cours…`; moveButton.setAttribute('aria-busy', 'true'); moveButton.disabled = true; apply.disabled = true; }
          return ctx.call(op, args);
        };
        const outcome = await confirmAndExecute(guardedCall, plan, {
          title: 'Confirmer le déplacement',
          message: 'Le compte du poste rejoindra l’OU du site choisi. Une seule exécution.',
          targetKind: 'le nom du poste',
          confirmLabel: 'Confirmer le déplacement',
        });
        if (!isActive()) return;
        if (outcome.ok) {
          addReceipt(outcome.receipt);
          const result = receiptFeedback(outcome.receipt);
          toast(result.text, { tone: result.tone });
          if (result.confirmed) { busy = false; select(target.name, false); }
          else requireFreshInspection(result.text);
        } else if (outcome.reason !== 'cancelled') {
          result.insertAdjacentHTML('beforeend',
            `<div data-refusal>${refusalMarkup(outcome.error, { collision: outcome.reason === 'collision', phase })}</div>`);
        }
      } catch (err) {
        if (!isActive()) return;
        result.insertAdjacentHTML('beforeend', `<div data-refusal>${refusalMarkup(err, { phase })}</div>`);
      } finally {
        preparing.remove();
        busy = false;
        // A confirmed move repaints this card; otherwise the button goes back to its action.
        if (moveButton.isConnected && moveButton.getAttribute('aria-busy') === 'true') {
          moveButton.innerHTML = `${icon('folder')}Déplacer le poste`; moveButton.removeAttribute('aria-busy'); moveButton.disabled = false;
          if (current === target) apply.disabled = applyWasOff;
        }
      }
    });
  }

  // ---------- boot ----------

  async function loadSites() {
    if (!isActive() || sitesLoading) return;
    sitesLoading = true;
    sitesState = 'loading';
    sitesError = '';
    if (current) { buildRenameForm(); paintMove(); }
    try {
      const { items, serviceWidth } = await ctx.call('directory.sites');
      if (!isActive()) return;
      serviceSpec = serviceCodeSpec(serviceWidth);
      sites = (items ?? []).map(site => ({ ...site, id: site.selector ?? site.id }));
      sitesState = 'ready';
      if (!sites.length) toast('Aucun site configuré : ajoutez-en dans Paramètres.', { tone: 'warn' });
    } catch (err) {
      if (!isActive()) return;
      sitesState = 'failed';
      sitesError = errorText(err);
      toast(errorText(err), { tone: 'alert' });
    } finally {
      sitesLoading = false;
      // No editable form exists before this catalogue succeeds, so late arrival cannot replace a draft.
      if (isActive() && current) { buildRenameForm(); paintMove(); }
    }
  }

  ctx.setScreenCommands([
    { id: 'unposte-search', kind: 'command', label: 'Rechercher un poste', icon: 'search', group: 'Un poste', effect: 'read', available: true, detailText: 'Ouvre la recherche bornée d’un autre poste du domaine.', run: () => {
      if (target !== 'remote' && !busy) { targetHost.querySelector('input[value="remote"]').checked = true; chooseTarget('remote'); }
      searchHost.querySelector('input')?.focus();
    } },
  ]);

  applyTarget();
  return () => { alive = false; targetForm.destroy(); searchForm.destroy(); ctx.setScreenCommands([]); };
}
