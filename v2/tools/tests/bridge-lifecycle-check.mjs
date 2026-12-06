import assert from 'node:assert/strict';
import { createBridge } from '../../web/js/bridge.js';
let passed = 0;
const check = async (name, run) => { await run(); passed++; process.stdout.write(`  ok   ${name}\n`); };
function harness() {
  let receiver, now = 0, id = 0;
  const timers = new Map(), sent = [];
  const clock = { setTimeout(fn, delay) { const key = ++id; timers.set(key, { fn, at: now + delay }); return key; }, clearTimeout(key) { timers.delete(key); } };
  const channel = { addEventListener(_type, fn) { receiver = fn; }, removeEventListener() { receiver = null; }, postMessage(message) { sent.push(message); } };
  return { bridge: createBridge({ channel, clock, timeoutMs: 120_000 }), sent,
    tick(ms) { now += ms; for (const [key, timer] of timers) if (timer.at <= now) { timers.delete(key); timer.fn(); } },
    result(data) { receiver({ data: { id: sent.at(-1).id, kind: 'result', data } }); },
    error(code) { receiver({ data: { id: sent.at(-1).id, kind: 'error', error: { code, message: 'Refus natif explicite.' } } }); },
    refuse(message) { receiver({ data: message }); },
  };
}
await check('Une lecture bloquée expire sans bascule vers une simulation', async () => {
  const h = harness(); const pending = h.bridge.call('directory.search', { query: 'CANARY' });
  h.tick(120_001); await assert.rejects(pending, { code: 'bridge.timeout' }); assert.equal(h.sent.length, 1); h.bridge.close();
});
for (const op of ['operation.prepare', 'operation.execute', 'queue.prepare', 'queue.execute', 'reservations.execute', 'coordination.apply',
  'receipts.reconcile', 'receipts.prepareMove', 'receipts.prepareAcknowledgement', 'receipts.acknowledge', 'receipts.prepareRestart', 'receipts.restart', 'updates.prepare', 'updates.inspect', 'configuration.setDefault', 'configuration.previewImport', 'configuration.export', 'references.preview']) {
  await check(`${op} attend le résultat natif au-delà du délai de lecture, sans réenvoi`, async () => {
    const h = harness(); let settled = false;
    const pending = h.bridge.call(op, {}).finally(() => { settled = true; });
    h.tick(3_600_000); await Promise.resolve(); await Promise.resolve();
    assert.equal(settled, false); assert.equal(h.sent.length, 1);
    h.result({ status: 'pendingRestart', code: 20 });
    assert.deepEqual(await pending, { status: 'pendingRestart', code: 20 }); h.bridge.close();
  });
}
await check('Un refus tardif demeure un refus et ne déclenche aucun second envoi', async () => {
  const h = harness(); const pending = h.bridge.call('operation.execute', {});
  h.tick(3_600_000); h.error('operation.uncertain');
  await assert.rejects(pending, { code: 'operation.uncertain' }); assert.equal(h.sent.length, 1); h.bridge.close();
});
await check('La fermeture rejette une mutation encore en attente sans la rejouer', async () => {
  const h = harness(); const pending = h.bridge.call('operation.execute', {});
  h.tick(3_600_000); h.bridge.close();
  await assert.rejects(pending, { code: 'bridge.closed' }); assert.equal(h.sent.length, 1);
});
await check('Un refus corrélé du pont settle l’écran sans attendre le délai de lecture', async () => {
  const h = harness(); const pending = h.bridge.call('directory.search', { query: 'CANARY' });
  assert.equal(h.sent.length, 1);
  h.refuse({ id: h.sent.at(-1).id, kind: 'error', op: 'directory.search',
    error: { code: 'bridge.rejected.backpressure', message: 'Trop d’opérations sont déjà en attente. Aucune opération n’a été lancée.', retryable: true } });
  await assert.rejects(pending, { code: 'bridge.rejected.backpressure', message: 'Trop d’opérations sont déjà en attente. Aucune opération n’a été lancée.',
    retryable: true, operation: 'directory.search' });
  h.tick(120_001); assert.equal(h.sent.length, 1); h.bridge.close();
});
await check('Un refus ordinaire du moteur ne reçoit ni rejouabilité ni opération inventées', async () => {
  const h = harness(); const pending = h.bridge.call('directory.search', { query: 'CANARY' });
  h.refuse({ id: h.sent.at(-1).id, kind: 'error', error: { code: 'engine.denied', message: 'Refusé par la politique hôte.' } });
  await assert.rejects(pending, { code: 'engine.denied' });
  const error = await pending.then(() => null, (reason) => reason);
  assert.equal(error.retryable, undefined); assert.equal(error.operation, undefined);
  h.bridge.close();
});
await check('Un refus sans identifiant correspondant ne settle aucune demande et ne masque pas le délai', async () => {
  const h = harness(); const pending = h.bridge.call('directory.search', { query: 'CANARY' });
  h.refuse({ id: 'p999', kind: 'error', error: { code: 'bridge.rejected.size', message: 'Refus étranger.' } });
  h.refuse({ id: h.sent.at(-1).id, kind: 'progress' });
  await Promise.resolve(); await Promise.resolve();
  h.tick(120_001); await assert.rejects(pending, { code: 'bridge.timeout' }); assert.equal(h.sent.length, 1); h.bridge.close();
});
await check('Le diagnostic natif conserve ses champs utiles sans copier les autres données ni garder leur référence', async () => {
  const h = harness(); const pending = h.bridge.call('operation.prepare', {});
  const diagnostic = { stage: 'identity.compare', computer: 'POSTE-TEST', nativeCode: '0x80070005',
    taskName: '\\Pesto_WindowsProof_test', traceId: 'entra-test', guidance: 'Relisez le nom Windows.',
    checks: [{ field: 'Nom Windows', expected: 'POSTE-TEST', observed: 'AUTRE-POSTE', password: 'NE-PAS-COPIER' }],
    password: 'NE-PAS-COPIER', command: 'NE-PAS-COPIER', stack: 'NE-PAS-COPIER' };
  h.refuse({ id: h.sent.at(-1).id, kind: 'error', op: 'operation.prepare',
    error: { code: 'entra.identity', message: 'Identité non confirmée.', diagnostic } });
  const error = await pending.then(() => null, (reason) => reason);
  assert.equal(error.code, 'entra.identity'); assert.equal(error.diagnostic.computer, 'POSTE-TEST');
  assert.deepEqual(error.diagnostic.checks, [{ field: 'Nom Windows', expected: 'POSTE-TEST', observed: 'AUTRE-POSTE' }]);
  assert.equal(JSON.stringify(error.diagnostic).includes('NE-PAS-COPIER'), false);
  diagnostic.checks[0].observed = 'MODIFIÉ'; diagnostic.guidance = 'MODIFIÉ';
  assert.equal(error.diagnostic.checks[0].observed, 'AUTRE-POSTE');
  assert.equal(error.diagnostic.guidance, 'Relisez le nom Windows.');
  assert.equal(h.sent.length, 1); h.bridge.close();
});
await check('Un diagnostic mal formé ou excessif ne masque pas le refus et ne traverse pas le pont', async () => {
  const invalid = [[], 'texte', { stage: '' }, { stage: 'x'.repeat(161) }, { stage: 'identity.compare', nativeCode: {} },
    { stage: 'identity.compare', checks: Array.from({ length: 17 }, () => ({ field: 'nom', expected: 'A', observed: 'B' })) },
    { stage: 'identity.compare', checks: [{ field: 'nom', observed: { password: 'secret' } }] },
    { stage: 'identity.compare', checks: [{ field: 'nom', observed: 'x'.repeat(2049) }] },
    { stage: 'identity.compare', guidance: 'texte\u0000caché' }, Object.create({ stage: 'identity.compare' })];
  for (const diagnostic of invalid) {
    const h = harness(); const pending = h.bridge.call('operation.prepare', {});
    h.refuse({ id: h.sent.at(-1).id, kind: 'error', error: { code: 'entra.identity', message: 'Identité non confirmée.', diagnostic } });
    const error = await pending.then(() => null, (reason) => reason);
    assert.equal(error.code, 'entra.identity'); assert.equal(error.message, 'Identité non confirmée.');
    assert.equal(error.diagnostic, undefined); assert.equal(h.sent.length, 1); h.bridge.close();
  }
});
await check('Un diagnostic minimal reste compatible et distingue une valeur vide d’une valeur non relevée', async () => {
  const h = harness(); const pending = h.bridge.call('operation.prepare', {});
  h.refuse({ id: h.sent.at(-1).id, kind: 'error', error: { code: 'entra.identity', message: 'Identité non confirmée.',
    diagnostic: { stage: 'identity.compare', computer: null, checks: [{ field: 'Nom', expected: '', observed: null }] } } });
  const error = await pending.then(() => null, (reason) => reason);
  assert.deepEqual(error.diagnostic, { stage: 'identity.compare', checks: [{ field: 'Nom', expected: '', observed: null }] });
  h.bridge.close();
});
// Render the real pure markup functions. This documentElement only permits ui.js to be imported;
// it does not emulate a DOM or claim to verify focus, keyboard interaction or browser layout.
globalThis.document = { documentElement: {} };
const { refusalMarkup, diagnosticMarkup, confirmAndExecute } = await import('../../web/js/writeflow.js');
delete globalThis.document;

await check('Le diagnostic rend ses détails sémantiques et échappe chaque donnée avant insertion HTML', () => {
  const attack = '</summary><script>bad()</script><img src=x onerror="bad()"> &';
  const escaped = '&lt;/summary&gt;&lt;script&gt;bad()&lt;/script&gt;&lt;img src=x onerror=&quot;bad()&quot;&gt; &amp;';
  const html = refusalMarkup({ code: attack, message: attack, diagnostic: {
    stage: attack, computer: attack, nativeCode: attack, taskName: attack, traceId: attack, guidance: attack,
    checks: [{ field: attack, expected: attack, observed: attack }], command: 'NE-PAS-COPIER',
  } }, { phase: 'prepare' });
  assert.equal(html.split(escaped).length - 1, 11);
  assert.doesNotMatch(html, /<script|<img|NE-PAS-COPIER|href=/i);
  assert.match(html, /<details[^>]+data-diagnostic>/); assert.match(html, /<summary>Détails du diagnostic<\/summary>/);
  assert.match(html, /<dl class="refusal-facts">/); assert.match(html, /<caption>Contrôles non confirmés<\/caption>/);
  assert.equal((html.match(/<th scope="col">/g) || []).length, 3); assert.match(html, /<th scope="row">/);
});
await check('Le rendu accepte les détails partiels et distingue les valeurs absentes des valeurs vides', () => {
  const html = diagnosticMarkup({ stage: 'identity.compare', checks: [{ field: 'Nom', expected: '', observed: null }] }, 'entra.identity');
  assert.match(html, /Comparaison des identités Windows et AD/); assert.match(html, /<td>Vide<\/td><td>Non relevé<\/td>/);
  assert.doesNotMatch(html, /<dt>Poste|<dt>Code de retour|<dt>Tâche|undefined/);
  assert.match(diagnosticMarkup({ stage: 'constructor' }), /<dd>constructor<\/dd>/);
  assert.equal(diagnosticMarkup({ stage: 'identity.compare', checks: [{ field: 'Nom', observed: { html: 'inattendu' } }] }), '');
  const plain = refusalMarkup({ code: 'entra.identity', message: 'Identité non confirmée.', diagnostic: null }, { phase: 'prepare' });
  assert.match(plain, /Identité non confirmée\./); assert.doesNotMatch(plain, /data-diagnostic/);
});
await check('Le suivi dépend de la phase donnée par le caller, jamais du code de refus ou d’une collision', () => {
  for (const code of ['entra.identity', 'identity.changed', 'plan.stale', 'bridge.closed']) {
    const error = { code, message: 'Refus explicite.' };
    for (const collision of [false, true]) {
      const before = refusalMarkup(error, { collision, phase: 'prepare' });
      assert.match(before, /La demande d’exécution n’a pas été envoyée/); assert.doesNotMatch(before, /consultez les interventions/);
      for (const phase of ['execute', 'unknown', undefined]) {
        const after = refusalMarkup(error, { collision, phase });
        assert.match(after, /Rien n’est rejoué automatiquement : consultez les interventions/);
        assert.doesNotMatch(after, /n’a pas été envoyée/);
      }
    }
  }
});
await check('Une préparation au nettoyage incertain demande de lire le diagnostic avant toute nouvelle préparation', () => {
  for (const stage of ['windows.task.delete', 'windows.result.delete', 'windows.task.wait', 'windows.identity.activeName']) {
    const error = { code: 'entra.identity', message: 'Nettoyage du diagnostic Windows non confirmé.',
      diagnostic: { stage, nativeCode: '107', taskName: '\\Pesto_WindowsProof_test',
        guidance: 'Vérifiez la tâche conservée avant une nouvelle préparation.',
        checks: [{ field: 'Nettoyage après le refus', expected: 'Terminé et confirmé', observed: 'Tâche conservée' }] } };
    for (const collision of [false, true]) {
      const html = refusalMarkup(error, { collision, phase: 'prepare' });
      assert.match(html, /La demande d’exécution n’a pas été envoyée/);
      assert.match(html, /Lisez les détails du diagnostic et effectuez les vérifications indiquées avant toute nouvelle préparation/);
      assert.match(html, /Rien n’est rejoué automatiquement/);
      assert.match(html, /<dt>Code de retour<\/dt><dd>107<\/dd>/);
      assert.match(html, /Nettoyage après le refus/);
      assert.doesNotMatch(html, /Code Windows|Corrigez le point|puis cliquez de nouveau|calculez un nouvel aperçu/i);
    }
  }
});
await check('Un plan invalide ne prétend pas avoir envoyé une exécution et ne touche pas le pont', async () => {
  let calls = 0;
  const call = () => { calls++; throw new Error('appel inattendu'); };
  const noName = await confirmAndExecute(call, { planId: 'p' });
  assert.equal(noName.sent, false); assert.equal(noName.error.code, 'plan.invalid');
  const invalidEntra = await confirmAndExecute(call, { planId: 'p', confirmationName: 'POSTE', entraState: 'hybrid' });
  assert.equal(invalidEntra.sent, false); assert.equal(invalidEntra.error.code, 'plan.entra');
  assert.equal(calls, 0);
});
process.stdout.write(`\n${passed}/${passed} contrôles du pont et du rendu de refus réussis, horloge et canal explicitement factices, sans DOM.\n`);
