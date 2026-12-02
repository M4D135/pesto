// Aide : raccourcis, diagnostics lus du moteur (diagnostics.read), à-propos honnête. Aucun fait inventé : les
// diagnostics viennent du moteur ; ce qui n'est pas vérifié depuis ce poste est dit comme non vérifié.
import { icon } from '../icons.js';
import { esc, applyVars, reveal, errorText, announce } from '../ui.js';
import { createTabs, pill } from '../kit/index.js';

const SHORTCUTS = [
  ['Ctrl B', 'Replier ou déplier le menu'],
  ['Ctrl K', 'Palette de commandes (écrans et actions de l’écran courant)'],
  ['Alt 1…9', 'Aller à un écran de la navigation'],
  ['F1', 'Ouvrir cette aide'],
  ['?', 'Ouvrir la fiche raccourcis de l’aide'],
  ['/', 'Rechercher un réglage (écran Paramètres)'],
  ['Échap', 'Fermer dialogue, palette ou menu'],
];

const TOPICS = [
  ['monitor', 'Postes du domaine', 'Joignez le PC local au domaine, renommez un poste ou déplacez-le. Le moteur vérifie chaque demande.'],
  ['file', 'Du nom au reçu', 'Choisissez un nom libre, relisez le plan et confirmez. Pesto exécute ce plan une seule fois et consigne le résultat.'],
  ['shield', 'Identité et destination', 'Au sein du même site, le poste conserve son OU. Un déplacement nécessite une relecture de son identité et votre confirmation.'],
  ['sparkles', 'Simulation', 'Essayez les parcours dans un annuaire fictif en mémoire. Les postes et les données de l’annuaire réel restent séparés de la démonstration.'],
];

function layout() {
  return `<div class="page suivi-page aide-page">
    <header class="page-header reveal">
      <div class="head-row"><span class="page-icon">${icon('info')}</span>
        <div class="titles"><h1 class="gradient-text">Aide</h1>
          <p class="subtitle">Raccourcis, diagnostics du moteur et état réel de cette version.</p></div></div>
    </header>
    <section class="card reveal spot" data-zone="tabs"></section>
  </div>`;
}

export function render(main, ctx) {
  main.innerHTML = layout();
  applyVars(main);
  const stops = [reveal(main)];
  let alive = true;
  const host = main.querySelector('[data-zone="tabs"]');
  const wanted = ['apercu', 'raccourcis', 'diagnostics', 'apropos'].includes(ctx.params?.tab) ? ctx.params.tab : 'apercu';

  const tabs = createTabs(host, {
    label: 'Aide',
    key: 'aide',
    selected: wanted,
    tabs: [
      { id: 'apercu', label: 'Aperçu', icon: 'info', render: (panel) => {
        panel.innerHTML = `<div class="help-topics">${TOPICS.map(([glyph, title, text]) =>
          `<section class="help-topic"><span class="card-icon">${icon(glyph)}</span><div><h3>${esc(title)}</h3><p>${esc(text)}</p></div></section>`).join('')}</div>
          <p class="muted small help-note">${icon('info')}Les redémarrages et retraits Entra nécessitent une demande explicite. Pesto ne rejoue jamais automatiquement une opération incertaine.</p>`;
      } },
      { id: 'raccourcis', label: 'Raccourcis', icon: 'command', render: (panel) => {
        panel.innerHTML = `<dl class="help-keys">${SHORTCUTS.map(([k, d]) =>
          `<div><dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd></div>`).join('')}</dl>`;
      } },
      { id: 'diagnostics', label: 'Diagnostics', icon: 'shield', render: (panel) => {
        panel.innerHTML = '<p class="muted" aria-busy="true">Lecture des diagnostics…</p>';
        ctx.call('diagnostics.read').then((d) => {
          if (!alive) return;
          const rows = (d.checks ?? []).map((c, n) => {
            const tone = c.state === 'ok' ? 'ok' : c.state === 'unknown' ? 'warn' : 'alert';
            return `<li data-j="${Math.min(n, 18)}"><span class="mk msg" aria-hidden="true"></span><span>
              <span class="t">${esc(c.label)} ${pill(tone, c.state === 'ok' ? 'OK' : c.state === 'unknown' ? 'inconnu' : c.state, { size: 'sm' })}</span>
              <span class="d">${esc(c.detail ?? '')}</span></span></li>`;
          }).join('');
          panel.innerHTML = `<p class="muted small">Mode lu du moteur : ${esc(d.mode ?? 'inconnu')}.</p>
            <ul class="feature-list cascade">${rows || '<li>Aucun diagnostic renvoyé.</li>'}</ul>`;
          applyVars(panel);
        }).catch((err) => {
          if (!alive) return;
          panel.innerHTML = `<p class="muted" role="alert">${icon('alert')} ${esc(errorText(err))}</p>`;
          announce(`Diagnostics indisponibles : ${errorText(err)}`, { assertive: true });
        });
      } },
      { id: 'apropos', label: 'À propos', icon: 'sparkles', render: (panel) => {
        const s = ctx.session();
        panel.innerHTML = `<div class="kv-grid">
          <span class="k">Version du moteur</span><span class="v mono">${esc(s?.version ?? 'inconnue')}</span>
          <span class="k">Mode</span><span class="v">${s?.mode === 'simulation' ? 'Simulation en mémoire (aucun effet réel)' : s?.configurationOnly ? 'Configuration locale — annuaire non connecté' : s ? 'Annuaire réel' : 'inconnu'}</span>
          <span class="k">Qualification Windows/AD</span><span class="v">Consultez les preuves associées à cette version pour connaître les contrôles Windows et Active Directory exécutés.</span>
        </div>`;
      } },
    ],
  });

  ctx.setScreenCommands([
    { id: 'aide-diagnostics', kind: 'command', label: 'Ouvrir les diagnostics', icon: 'shield', group: 'Aide', effect: 'read', available: true, detailText: 'Lit diagnostics.read du moteur.', run: () => tabs.select('diagnostics') },
  ]);

  return () => { alive = false; ctx.setScreenCommands([]); stops.forEach((stop) => stop()); };
}
