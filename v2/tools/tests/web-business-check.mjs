// Actual Chromium interactions with Pesto modules, using an explicit in-memory native-channel fixture.
// Never calls Windows/AD. No browser installation/download. Same PESTO_* environment as web-dom-check.mjs.
import assert from 'node:assert/strict';
import { readFile, realpath } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, extname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// « Un poste » reads this PC on arrival (fictitious NOUVEAU-PC, absent from the directory): read counts below
// leave that first read aside. It targets this PC by default: searching another computer starts with that explicit choice.
const pickRemote = async (page) => { const remote = page.locator('[data-form="target"] input[value="remote"]'); if (await remote.count()) await remote.check(); };
const web = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '../../web'));
const name = process.env.PESTO_PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(isAbsolute(name) ? pathToFileURL(name).href : name);
const executablePath = process.env.PESTO_CHROMIUM_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
assert(executablePath && existsSync(executablePath), 'Un Chromium déjà installé est requis.');
// Fulfill Chromium's asset requests directly from the product tree. Repeated pages then need no loopback sockets.
const origin = 'https://pesto.test';
const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };

async function serveAsset(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin) {
    errors.push('Requête extérieure au banc : ' + url.origin);
    return route.abort('blockedbyclient');
  }
  if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
  let body, file;
  try {
    const path = resolve(web, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!path.startsWith(web + sep)) return route.fulfill({ status: 404 });
    file = await realpath(path);
    if (!file.startsWith(web + sep)) return route.fulfill({ status: 404 });
    body = await readFile(file);
  } catch {
    return route.fulfill({ status: 404 });
  }
  return route.fulfill({ body, contentType: mime[extname(file)] || 'application/octet-stream' });
}

let browser, checks = 0, failures = 0;
const errors = [];
const filter = process.argv[2] ? new RegExp(process.argv[2], 'i') : null;
const check = async (label, run) => { if (filter && !filter.test(label)) return; checks++; try { await run(); console.log(`  ok   ${label}`); } catch (e) { failures++; console.error(`  FAIL ${label} — ${e.message}`); } };
try {
  browser = await chromium.launch({ headless: true, executablePath });
  const makePage = async (route, kind = 'rename', status = 'succeeded', options = {}) => {
    const page = await browser.newPage({ viewport: options.viewport ?? { width: 1440, height: 1000 } });
    if (options.theme === 'system') await page.emulateMedia({ colorScheme: 'dark' });
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', serveAsset);
    await page.addInitScript(({ kind, status, options }) => {
      localStorage.setItem('pesto.prefs.v1', JSON.stringify({ theme: options.theme ?? 'light', motion: 'reduced' }));
      window.fixture = { kind, status, sessionComputer: options.sessionComputer ?? null, localJoined: 'localJoined' in options ? options.localJoined : 'unset', reserveInAd: false, holdPreview: false, holdInspect: false, holdPrepare: false,
        holdSites: false, holdServices: false, holdQueueAdd: false, sitesError: null, previewError: null, siteAsCode: true, inspectionPatch: {}, releases: {}, calls: [], ...options };
      let receive;
      window.chrome ??= {};
      window.chrome.webview = {
        addEventListener(type, fn) { if (type === 'message') receive = fn; },
        async postMessage(request) {
          const control = window.fixture;
          control.calls.push({ op: request.op, args: request.args });
          try {
            if (request.op === control.operationErrorAt && control.operationError)
              throw Object.assign(new Error(control.operationError.message), structuredClone(control.operationError));
            const { browserSimulation } = await import('/js/simulation.js');
            if (request.op === control.raceAt && !control.nameClaimed) {
              control.nameClaimed = true;
              throw Object.assign(new Error('Le nom a été pris entre-temps.'), { code: 'name.taken' });
            }
            const fixtureSite = ['directory.services', 'names.preview'].includes(request.op)
              ? control.siteItems?.find(site => site.id === request.args.site) : null;
            const args = fixtureSite ? { ...request.args, site: fixtureSite.code } : { ...request.args };
            if (request.op === 'names.preview' && control.nameClaimed) args.alternative = true;
            const stagingOu = 'OU=Staging,OU=Postes,DC=example,DC=local';
            const staging = control.preprod && request.args.purpose === 'join';
            // Explicit restart of the receipt just returned: the demonstration world refuses these real decisions.
            const executed = control.lastReceipt;
            if (request.op === 'receipts.prepareRestart' && executed?.id !== request.args.id) throw Object.assign(new Error('Reçu inconnu du banc.'), { code: 'receipt.missing' });
            const data = request.op === 'reservations.list' ? { items: [] }
              : request.op === 'receipts.prepareRestart' ? { planId: 'restart-plan', receiptId: executed.id, action: 'restart', mode: 'live',
                computer: executed.computer, newName: executed.newName, domain: 'example.local', targetComputer: executed.computer,
                confirmationName: executed.computer, expiresAt: '2099-01-01T00:00:00Z', warnings: [], ...control.restartPlanPatch }
              : request.op === 'receipts.restart' ? { receipt: structuredClone(executed), restart: { id: 'restart-fixture',
                status: control.restartStatus ?? 'accepted', computer: executed.computer, utc: '2026-12-02T10:00:00Z' } }
              : request.op === 'configuration.status' ? { configured: true, configurationState: 'valid', requiresDecision: false }
              : staging && request.op === 'directory.sites' ? { locked: true, items: [{ id: 'PREPROD', name: 'Préproduction', code: 'PR', selector: stagingOu, ou: stagingOu }] }
              : staging && request.op === 'directory.services' ? { locked: true, items: [{ code: '765', name: '765' }] }
              : staging && request.op === 'names.preview' ? { complete: true, previewId: 'preprod-preview', name: 'P111301PR765001', ou: stagingOu, expiresAt: '2099-01-01T00:00:00Z' }
              : request.op === 'names.preview' && control.serviceWidth !== undefined
                ? { complete: true, previewId: 'custom-width-fixture', name: `${args.type}1PA${args.service}001`,
                  ou: 'OU=Paris,OU=Postes,DC=example,DC=local', expiresAt: '2099-01-01T00:00:00Z', source: 'explicit browser fixture' }
              : await browserSimulation.invoke(request.op, args);
            if (request.op === 'session.info') { data.mode = 'live'; data.readOnly = false; }
            // Deliberately stale capability in this fixture: the UI must also guard the local membership fact.
            if (request.op === 'session.info' && control.localJoined !== 'unset') data.localJoined = control.localJoined;
            if (request.op === 'session.info' && control.sessionComputer) {
              data.computer = control.sessionComputer;
              if (control.localJoined === 'unset') delete data.localJoined;
              data.capabilities = data.capabilities.map((c) => c.id === 'join' ? { ...c, enabled: true, reason: null } : c);
            }
            if (request.op === 'session.info' && control.unavailableWriteReads > 0) {
              control.unavailableWriteReads--;
              data.retryWriteAvailability = true;
              data.readOnly = true;
              data.capabilities = data.capabilities.map(c => ({ ...c, enabled: false, reason: 'Initialisation de Windows PowerShell en cours.' }));
            }
            if (request.op === 'directory.sites') {
              if (control.holdSites) await new Promise((done) => { control.releases.sites = done; });
              if (control.sitesError) throw Object.assign(new Error(control.sitesError), { code: 'directory.unavailable' });
              if (control.siteItems) data.items = structuredClone(control.siteItems);
              if (control.defaultService) data.items = data.items.map(site => ({ ...site, defaultService: control.defaultService }));
              if (control.serviceWidth !== undefined) data.serviceWidth = control.serviceWidth;
            }
            if (request.op === 'directory.services' && control.holdServices) await new Promise((done) => { control.releases.services = done; });
            if (request.op === 'directory.services' && control.emptyServices) data.items = [];
            if (request.op === 'computer.inspect') {
              if (control.siteAsCode) data.site = { paris: 'PA', lyon: 'LY' }[data.site] ?? data.site;
              Object.assign(data, control.inspectionPatch);
            }
            if (request.op === 'names.preview' && control.previewError) throw Object.assign(new Error(control.previewError), { code: 'names.unavailable' });
            if (request.op === 'operation.prepare') {
              data.mode = 'live';
              if (control.replacementGuid) data.computerGuid = control.replacementGuid;
            }
            if (request.op === 'queue.prepare') data.items = data.items.map(plan => ({ ...plan, mode: 'live' }));
            if (request.op === 'names.preview' && control.holdPreview) await new Promise((done) => { control.releases.preview = done; });
            if (request.op === 'computer.inspect' && control.holdInspect) await new Promise((done) => { control.releases[request.args.computer] = done; });
            if (request.op === 'operation.prepare' && request.args.kind === 'join' && control.reserveInAd) data.reservationRequired = true;
            if (request.op === 'operation.prepare' && control.holdPrepare) await new Promise((done) => { control.releases.prepare = done; });
            if (request.op === 'queue.add' && control.holdQueueAdd) await new Promise((done) => { control.releases.queueAdd = done; });
            if (request.op === 'operation.execute') {
              data.mode = 'live · test navigateur';
              data.status = data.kind === control.kind ? control.status : 'succeeded';
              data.restartRequired = data.status === 'pendingRestart';
              if (control.operationReceiptPatch) Object.assign(data, control.operationReceiptPatch);
              if (control.receiptIdentityLowerCase) for (const field of ['computer', 'newName', 'targetOU']) data[field] = data[field]?.toLowerCase();
              control.lastReceipt = structuredClone(data);
            }
            if (request.op === 'queue.execute') {
              data.receipts = data.receipts.map((receipt) => ({ ...receipt, mode: 'live · test navigateur', status: control.status, restartRequired: control.status === 'pendingRestart' }));
              if (control.queueReceiptFault === 'missing') data.receipts = data.receipts.slice(0, 1);
              if (control.queueReceiptFault === 'duplicate') data.receipts = [data.receipts[0], structuredClone(data.receipts[0])];
              if (control.queueReceiptFault === 'foreign') data.receipts[1].newName = 'OTHER-PC';
              if (control.receiptIdentityLowerCase) for (const receipt of data.receipts) for (const field of ['computer', 'newName', 'targetOU']) receipt[field] = receipt[field]?.toLowerCase();
              data.stopped = false; // A transport result alone must never make an unconfirmed receipt successful.
            }
            receive({ data: { id: request.id, kind: 'result', data } });
          } catch (e) { receive({ data: { id: request.id, kind: 'error', error: { code: e.code || 'fixture', message: e.message, diagnostic: e.diagnostic } } }); }
        },
      };
    }, { kind, status, options });
    await page.goto(`${origin}/#/${route}`);
    if (options.holdSites) {
      await page.locator('[data-form="target"] input[value="remote"]').waitFor({ state: 'attached' });
      await pickRemote(page); await page.locator('[data-form="search"] [name="query"]').waitFor();
    }
    else if (options.holdInspect || options.holdServices) await page.locator('main[data-page="' + route + '"]').waitFor();
    else await page.waitForFunction((route) => document.documentElement.dataset.ready === route, route);
    return page;
  };
  for (const localJoined of [true, null]) {
    await check(`Jonction V1 : appartenance ${localJoined}, aucun formulaire ni calcul proposé`, async () => {
      const page = await makePage('ajouter', 'join', 'succeeded', { localJoined });
      try {
        await page.locator('[data-zone="join-block"]').waitFor();
        assert.equal(await page.locator('[data-zone="join-controls"]').isVisible(), false);
        assert.equal(await page.locator('[data-act="add"]').isEnabled(), false);
        assert.equal(await page.locator('[data-zone="offline-entry"]').isVisible(), false);
        assert.match(await page.locator('[data-join-reason]').innerText(), localJoined ? /déjà membre/ : /inconnue/);
        const calls = await page.evaluate(() => window.fixture.calls);
        assert.equal(calls.filter(c => ['directory.sites', 'names.preview', 'join.precreated.preview', 'operation.prepare'].includes(c.op)).length, 0);
        if (localJoined === null) {
          await page.evaluate(() => { window.fixture.localJoined = false; });
          await page.locator('[data-act="reread-membership"]').click();
          await page.locator('main .name-preview .name').waitFor();
          assert.equal(await page.locator('[data-act="add"]').isEnabled(), true);
        }
      } finally { await page.close(); }
    });
  }
  await check('Jonction V1 : préproduction impose seul site et service jusque dans l’aperçu', async () => {
    const page = await makePage('ajouter', 'join', 'succeeded', { preprod: true, localJoined: false });
    try {
      await page.locator('main .name-preview .name').waitFor();
      assert.equal(await page.locator('[name="site"] option').count(), 1);
      assert.equal(await page.locator('[name="site"]').isEnabled(), false);
      assert.equal(await page.locator('[name="service"] + datalist option[value="765"]').count(), 1);
      assert.equal(await page.locator('[name="service"]').inputValue(), '765');
      assert.equal(await page.locator('[name="service"]').isEnabled(), false);
      assert.match(await page.locator('[data-zone="preview"]').innerText(), /OU=Staging/);
      assert.equal(await page.locator('[data-act="add"]').isEnabled(), true);
      const calls = await page.evaluate(() => window.fixture.calls);
      for (const op of ['directory.sites', 'directory.services', 'names.preview']) assert.equal(calls.find(c => c.op === op).args.purpose, 'join');
    } finally { await page.close(); }
  });
  await check('Jonction : la disponibilité Windows est relue après la première lecture AD réussie si le démarrage a échoué', async () => {
    const page = await makePage('ajouter', 'join', 'succeeded', { localJoined: false, unavailableWriteReads: 1 });
    try {
      await page.locator('[data-zone="preview"] .name-preview .name').waitFor();
      assert.equal(await page.locator('[data-act="add"]').isEnabled(), true);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'session.info').length), 2);
    } finally { await page.close(); }
  });
  for (const preprod of [true, false]) await check(`Jonction ${preprod ? 'préproduction' : 'production'} : premier nom immédiat avec le service configuré`, async () => {
    const defaultService = preprod ? '765' : 'INF';
    const page = await makePage('ajouter', 'join', 'succeeded', { preprod, localJoined: false, defaultService, holdServices: true });
    try {
      await page.locator('[data-zone="preview"] .name-preview .name').waitFor();
      assert.equal(await page.locator('[name="service"]').inputValue(), defaultService);
      assert.equal(await page.locator('[data-act="add"]').isEnabled(), true);
      const calls = await page.evaluate(() => window.fixture.calls);
      const name = calls.findIndex(c => c.op === 'names.preview');
      const suggestions = calls.findIndex(c => c.op === 'directory.services');
      assert.equal(calls.filter(c => c.op === 'names.preview').length, 1);
      assert.equal(calls[name].args.service, defaultService);
      if (preprod) assert.equal(suggestions, -1);
      else assert(suggestions === -1 || name < suggestions);
      assert.equal(calls.some(c => c.op === 'operation.prepare'), false);
    } finally { await page.close(); }
  });

  const selectComputer = async (page, name = 'P111301PAINF001') => {
    await pickRemote(page);
    await page.locator('[data-form="search"] [name="query"]').fill(name);
    await page.locator('[data-form="search"] [name="query"]').press('Enter');
    await page.locator(`[data-pick="${name}"]`).click();
    await page.locator('[data-form="rename"] [name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
  };
  const preview = async (page, form) => {
    await page.locator(`[data-form="${form}"] button[type="submit"]`).click();
    await page.locator('main .name-preview .name').waitFor();
  };
  const restartDialog = (page) => page.locator('.k-dlg:has([data-id="restart"])');
  const confirm = async (page, act, { typed = false } = {}) => {
    await page.locator(`[data-act="${act}"]`).click();
    const dialog = page.locator('.k-dlg:has(.k-cw-target)'); await dialog.waitFor();
    if (typed) {
      const target = await dialog.locator('.k-cw-target b').innerText();
      await dialog.locator('.k-cw-typed input').pressSequentially(target);
    } else assert.equal(await dialog.locator('.k-cw-typed').count(), 0);
    await dialog.locator('[data-id="confirm"]').click();
    await dialog.waitFor({ state: 'hidden' });
  };
  for (const width of [760, 1440]) await check(`Diagnostic renommage : refus de préparation détaillé, accessible et échappé (${width}px)`, async () => {
    const injected = '<img src=x onerror="window.diagnosticInjected=true">';
    const page = await makePage('unposte', 'rename', 'succeeded', { viewport: { width, height: 1000 },
      operationErrorAt: 'operation.prepare', operationError: { code: 'entra.identity', message: 'Les noms Windows ne concordent pas.',
        diagnostic: { stage: 'identity.compare', computer: 'P111301PAINF001', nativeCode: '0x80070005',
          taskName: '\\Pesto_WindowsProof_test', traceId: 'entra-test', guidance: 'Relisez le nom Windows, puis préparez de nouveau.',
          checks: [{ field: 'Nom actif', expected: 'P111301PAINF001', observed: injected },
            { field: 'OU', expected: 'OU=' + 'é'.repeat(500), observed: 'OU=' + 'à'.repeat(500) },
            { field: 'Lecture absente', expected: '', observed: null }], secret: 'SECRET-NE-PAS-AFFICHER' } } });
    try {
      await selectComputer(page); await preview(page, 'rename'); await page.locator('[data-act="apply"]').click();
      const zone = page.locator('[data-zone="rpreview"]');
      await zone.locator('[data-diagnostic]').waitFor();
      assert.match(await zone.locator('[role="alert"]').innerText(), /demande d’exécution n’a pas été envoyée/);
      assert.doesNotMatch(await zone.locator('[role="alert"]').innerText(), /consultez les interventions/);
      const summary = zone.locator('[data-diagnostic] > summary'); await summary.focus(); await summary.press('Enter');
      assert.equal(await zone.locator('[data-diagnostic]').evaluate(node => node.open), true);
      const text = await zone.innerText();
      for (const expected of ['Comparaison des identités Windows et AD', '0x80070005', 'entra-test', 'Non relevé', 'Vide', injected]) assert(text.includes(expected), expected);
      assert.equal(await zone.locator('img').count(), 0); assert.equal(await page.evaluate(() => window.diagnosticInjected), undefined);
      assert(!text.includes('SECRET-NE-PAS-AFFICHER'));
      assert.equal(await zone.locator('table th[scope="col"]').count(), 3);
      assert.equal(await page.locator('[data-act="apply"]').isDisabled(), true);
      assert.equal(await page.locator('.k-dlg').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 0);
      assert.equal(await zone.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    } finally { await page.close(); }
  });
  await check('Diagnostic renommage : refus après envoi reste à vérifier et ne rejoue aucune opération', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { operationErrorAt: 'operation.execute',
      operationError: { code: 'operation.uncertain', message: 'Résultat du renommage inconnu.',
        diagnostic: { stage: 'windows.task.wait', guidance: 'Contrôlez la tâche et le reçu avant toute nouvelle opération.' } } });
    try {
      await selectComputer(page); await preview(page, 'rename'); await confirm(page, 'apply');
      const zone = page.locator('[data-zone="rpreview"]'); await zone.locator('[data-diagnostic]').waitFor();
      const text = await zone.locator('[role="alert"]').innerText();
      assert.match(text, /consultez les interventions/); assert.doesNotMatch(text, /n’a pas été envoyée/);
      await zone.locator('summary').click(); assert.match(await zone.innerText(), /Attente du résultat du diagnostic Windows/);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 1);
      assert.equal(await page.locator('[data-act="apply"]').isDisabled(), true);
    } finally { await page.close(); }
  });
  await check('Diagnostic renommage : détail invalide conserve le message de refus', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { operationErrorAt: 'operation.prepare',
      operationError: { code: 'entra.identity', message: 'Diagnostic Windows indisponible.',
        diagnostic: { stage: 'identity.compare', checks: [{ field: 'Nom', observed: { html: '<script>bad()</script>' } }] } } });
    try {
      await selectComputer(page); await preview(page, 'rename'); await page.locator('[data-act="apply"]').click();
      const zone = page.locator('[data-zone="rpreview"]'); await zone.locator('[role="alert"]').waitFor();
      assert.match(await zone.innerText(), /Diagnostic Windows indisponible/);
      assert.equal(await zone.locator('[data-diagnostic]').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 0);
    } finally { await page.close(); }
  });
  for (const [route, kind] of [['ajouter', 'join'], ['unposte', 'rename'], ['noms', 'preview']]) {
    await check(`${kind} : le changement de service recalcule le nom en direct sans clic ni écriture`, async () => {
      const page = await makePage(route, kind);
      try {
        if (kind === 'rename') await selectComputer(page);
        const service = page.locator(`[data-form="${kind}"] [name="service"]`);
        let next = 'ADM';
        if (kind === 'preview') {
          const options = await service.locator('option').evaluateAll(nodes => nodes.map(node => node.value).filter(Boolean));
          const current = await service.inputValue();
          next = options.find(value => value !== current) ?? options[0];
          await service.selectOption(next);
        } else {
          await page.locator(`[data-form="${kind}"] [name="service"] + datalist option`).first().waitFor({ state: 'attached' });
          await service.fill(next);
        }
        await page.waitForFunction(code => document.querySelector('main .name-preview .name')?.textContent.includes(code), next);
        const calls = await page.evaluate(() => window.fixture.calls);
        assert.equal(calls.filter(c => c.op === 'names.preview').at(-1).args.service, next);
        assert.equal(calls.filter(c => c.op === 'operation.prepare' || c.op === 'operation.execute').length, 0);
      } finally { await page.close(); }
    });
  }

  for (const kind of ['rename', 'join']) for (const raceAt of ['operation.prepare', 'operation.execute']) {
    await check(`${kind} : nom pris à ${raceAt}, l'interface montre un nouvel aperçu sans rejouer l'opération`, async () => {
      const page = await makePage(kind === 'join' ? 'ajouter' : 'unposte', kind, 'succeeded', { raceAt });
      try {
        if (kind === 'rename') await selectComputer(page);
        await preview(page, kind);
        const before = await page.locator('main .name-preview .name').innerText();
        const act = kind === 'join' ? 'add' : 'apply';
        if (raceAt === 'operation.prepare') await page.locator(`[data-act="${act}"]`).click();
        else await confirm(page, act);
        await page.waitForFunction(old => {
          const newName = document.querySelector('main .name-preview .name')?.textContent;
          return newName && newName !== old;
        }, before);
        const requests = await page.evaluate(() => window.fixture.calls.map(call => call.op));
        assert.equal(requests.filter(op => op === 'operation.prepare').length, 1);
        assert.equal(requests.filter(op => op === 'operation.execute').length, raceAt === 'operation.execute' ? 1 : 0);
        assert.equal(await page.locator('.k-dlg').count(), 0);
      } finally { await page.close(); }
    });
  }

  for (const kind of ['join', 'rename', 'move']) for (const status of ['succeeded', 'pendingRestart', 'uncertain', 'refused']) {
    await check(`${kind}/${status} : message métier exact et aucune suite sur résultat non confirmé`, async () => {
      const page = await makePage(kind === 'join' ? 'ajouter' : 'unposte', kind, status);
      try {
        if (kind !== 'join') await selectComputer(page);
        await preview(page, kind === 'join' ? 'join' : 'rename');
        await confirm(page, kind === 'join' ? 'add' : 'apply');
        if (kind === 'move') {
          await page.locator('[data-act="domove"]').waitFor();
          await confirm(page, 'domove');
        }
        await page.waitForFunction(({ kind, status }) => {
          const card = document.querySelector('[data-zone="receipt"] .receipt-card');
          return card?.dataset.status === status && card.querySelector('h3')?.textContent.startsWith({ join: 'Jonction', rename: 'Renommage', move: 'Déplacement' }[kind]);
        }, { kind, status });
        const toasts = await page.locator('.toasts').innerText();
        assert.doesNotMatch(toasts, /terminé/);
        // A join or a rename waiting for its restart says so in the restart window, not in a notification as well.
        if (status === 'pendingRestart') (kind === 'move' ? assert.match : assert.doesNotMatch)(toasts, /redémarrez le poste pour terminer/);
        if (status === 'uncertain') assert.match(toasts, /résultat incertain/);
        if (status === 'refused') assert.match(toasts, /refusé/);
        if (kind === 'rename' && status !== 'succeeded') {
          assert.equal(await page.locator('[data-act="domove"]').count(), 0);
          assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => (c.op === 'computer.inspect' && c.args.computer !== 'NOUVEAU-PC')).length), 1);
        }
        if (kind === 'join' && status !== 'succeeded') assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'session.info').length), 1);
        assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'operation.execute').length), kind === 'move' ? 2 : 1);
        // The restart window opens only once a join or a rename is done and waits for it; nothing is requested by itself.
        const offered = status === 'pendingRestart' && kind !== 'move';
        if (offered) await restartDialog(page).waitFor();
        assert.equal(await restartDialog(page).count(), offered ? 1 : 0);
        assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => /restart/i.test(c.op)).length), 0);
      } finally { await page.close(); }
    });
  }
  const restartOffer = async (kind, options = {}) => {
    const page = await makePage(kind === 'join' ? 'ajouter' : 'unposte', kind, 'pendingRestart', options);
    if (kind !== 'join') await selectComputer(page);
    await preview(page, kind === 'join' ? 'join' : 'rename');
    await confirm(page, kind === 'join' ? 'add' : 'apply');
    const dialog = restartDialog(page); await dialog.waitFor();
    // The screen's main button and its line of text now carry the next step.
    const main = page.locator(kind === 'join' ? '[data-act="add"]' : '[data-act="apply"]');
    const hint = page.locator(kind === 'join' ? '[data-slot="add-hint"]' : '[data-slot="rhint"]');
    return { page, dialog, main, hint, calls: (op) => page.evaluate((op) => window.fixture.calls.filter((c) => c.op === op), op) };
  };
  for (const kind of ['join', 'rename']) await check(`${kind} : le bouton principal devient « Redémarrer maintenant », la fenêtre s’ouvre, une seule demande`, async () => {
    const { page, dialog, main, hint, calls } = await restartOffer(kind, { viewport: { width: 1366, height: 768 } });
    try {
      const computer = kind === 'join' ? 'NOUVEAU-PC' : 'P111301PAINF001';
      assert.match(await dialog.locator('h2').innerText(), kind === 'join' ? /Jonction effectuée/ : /Renommage effectué/);
      assert.match(await dialog.innerText(), new RegExp(computer));
      assert.match(await main.innerText(), /Redémarrer maintenant/);
      assert.match(await hint.innerText(), kind === 'join' ? /Jonction effectuée\. Redémarrez ce PC pour terminer\./ : /Renommage effectué\. Redémarrez P111301PAINF001 pour terminer\./);
      assert.equal(await main.evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; }), true);
      assert.equal((await calls('receipts.prepareRestart')).length, 0);
      await dialog.locator('[data-id="restart"]').click(); await dialog.waitFor({ state: 'hidden' });
      await main.filter({ hasText: 'Redémarrage demandé' }).waitFor();
      assert.doesNotMatch(await page.locator('.toasts').innerText(), /redémarrage/i);
      assert.equal(await main.isDisabled(), true);
      assert.match(await hint.innerText(), /Demande de redémarrage acceptée/);
      const card = page.locator('[data-zone="receipt"] .receipt-card');
      assert.equal(await card.getAttribute('data-status'), 'pendingRestart');
      assert.deepEqual((await calls('receipts.prepareRestart')).map((c) => c.args), [{ id: await card.getAttribute('data-receipt') }]);
      assert.deepEqual((await calls('receipts.restart')).map((c) => c.args), [{ planId: 'restart-plan', confirmationName: computer }]);
      assert.equal(await page.locator('.k-dlg').count(), 0);
      assert.equal((await calls('operation.execute')).length, 1);
    } finally { await page.close(); }
  });
  for (const kind of ['join', 'rename']) await check(`${kind} : « Plus tard » ne demande rien, le bouton principal rouvre la fenêtre`, async () => {
    const { page, dialog, main, calls } = await restartOffer(kind);
    try {
      await dialog.locator('[data-id="later"]').click(); await dialog.waitFor({ state: 'hidden' });
      assert.equal((await calls('receipts.prepareRestart')).length, 0);
      assert.equal(await main.isEnabled(), true);
      // The join form is frozen once the join is requested; the main button keeps the restart.
      if (kind === 'join') assert.equal(await page.locator('[data-form="join"] [name="service"]').isDisabled(), true);
      assert.match(await main.innerText(), /Redémarrer maintenant/);
      await main.click(); await dialog.waitFor();
      await dialog.locator('[data-id="restart"]').click();
      await main.filter({ hasText: 'Redémarrage demandé' }).waitFor();
      assert.equal((await calls('receipts.restart')).length, 1);
      assert.equal((await calls('operation.execute')).length, 1);
    } finally { await page.close(); }
  });
  await check('Fenêtre de redémarrage : cible étrangère refusée, aucune demande envoyée', async () => {
    const { page, dialog, main, hint, calls } = await restartOffer('join', { restartPlanPatch: { targetComputer: 'OTHER-PC', confirmationName: 'OTHER-PC' } });
    try {
      await dialog.locator('[data-id="restart"]').click();
      await page.locator('.toasts').getByText(/ne prouve pas la cible/).waitFor();
      assert.equal(await hint.getAttribute('role'), 'alert');
      assert.match(await main.innerText(), /Redémarrer maintenant/);
      assert.equal((await calls('receipts.restart')).length, 0);
    } finally { await page.close(); }
  });
  await check('Fenêtre de redémarrage : demande refusée signalée, nouvelle demande possible', async () => {
    const { page, dialog, main, hint, calls } = await restartOffer('rename', { restartStatus: 'refused' });
    try {
      await dialog.locator('[data-id="restart"]').click();
      await page.locator('.toasts').getByText(/Demande de redémarrage refusée/).waitFor();
      assert.equal(await hint.getAttribute('role'), 'alert');
      assert.equal(await main.isEnabled(), true);
      assert.equal((await calls('receipts.restart')).length, 1);
    } finally { await page.close(); }
  });
  await check('Un poste : après un renommage, choisir un autre poste rend le bouton à son action', async () => {
    const { page, dialog, main } = await restartOffer('rename');
    try {
      await dialog.locator('[data-id="later"]').click(); await dialog.waitFor({ state: 'hidden' });
      await selectComputer(page, 'S111301PAADM001');
      assert.match(await main.innerText(), /Appliquer le renommage/);
      assert.equal(await restartDialog(page).count(), 0);
    } finally { await page.close(); }
  });
  for (const [kind, label, operationReceiptPatch] of [
    ['join', 'poste étranger', { computer: 'OTHER-PC' }],
    ['rename', 'nom final étranger', { newName: 'OTHER-PC' }],
    ['rename', 'OU étrangère', { targetOU: 'OU=Other,DC=example,DC=local' }],
    ['rename', 'mode différent', { mode: 'simulation' }],
    ['rename', 'identifiant absent', { id: '' }],
  ]) await check(`Reçu isolé incohérent (${label}) : aucun succès ni lecture suivante`, async () => {
    const page = await makePage(kind === 'join' ? 'ajouter' : 'unposte', kind, 'succeeded', { operationReceiptPatch });
    try {
      if (kind !== 'join') await selectComputer(page);
      await preview(page, kind === 'join' ? 'join' : 'rename');
      await confirm(page, kind === 'join' ? 'add' : 'apply');
      const zone = page.locator(kind === 'join' ? '[data-zone="receipt"]' : '[data-zone="rpreview"]');
      await zone.locator('[role="alert"]').waitFor();
      assert.match(await zone.innerText(), /reçu.*plan confirmé/i);
      assert.equal(await page.locator('[data-zone="receipt"] .receipt-card').count(), 0);
      assert.doesNotMatch(await page.locator('.toasts').innerText(), /effectué.{0,2} et vérifié/);
      const calls = await page.evaluate(() => window.fixture.calls);
      assert.equal(calls.filter(c => c.op === 'operation.execute').length, 1);
      assert.equal(calls.filter(c => (c.op === 'computer.inspect' && c.args.computer !== 'NOUVEAU-PC')).length, kind === 'join' ? 0 : 1);
      assert.equal(calls.filter(c => c.op === 'session.info').length, 1);
    } finally { await page.close(); }
  });
  for (const [status, code] of [['succeeded', '0'], ['pendingRestart', '20'], ['uncertain', '89']])
    await check(`Reçu isolé ${status}/${code} : casse AD acceptée et état partiel conservé`, async () => {
      const page = await makePage('unposte', 'rename', status, { receiptIdentityLowerCase: true, operationReceiptPatch: { code } });
      try {
        await selectComputer(page); await preview(page, 'rename'); await confirm(page, 'apply');
        await page.locator(`[data-zone="receipt"] [data-status="${status}"]`).waitFor();
        const summary = await page.locator('.toasts').innerText();
        if (status === 'succeeded') assert.match(summary, /effectué et vérifié/);
        else {
          assert.doesNotMatch(summary, /effectué et vérifié/);
          assert.equal(await page.locator('[data-act="domove"]').count(), 0);
          assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => (c.op === 'computer.inspect' && c.args.computer !== 'NOUVEAU-PC')).length), 1);
        }
        assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 1);
      } finally { await page.close(); }
    });
  await check('Jonction avec réservation AD : création annoncée dans la confirmation, annulation sans envoi', async () => {
    const page = await makePage('ajouter', 'join', 'pendingRestart');
    try {
      await page.evaluate(() => { window.fixture.reserveInAd = true; });
      await preview(page, 'join');
      const expected = await page.locator('main .name-preview .name').innerText();
      await page.locator('[data-act="add"]').click();
      const modal = page.locator('.k-dlg'); await modal.waitFor();
      assert.match(await modal.innerText(), /créera le compte ordinateur réservé/);
      assert.match(await modal.innerText(), /compte et son reçu seront conservés/);
      assert.equal(await modal.locator('.k-cw-target b').innerText(), expected);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'operation.execute').length), 0);
      await modal.locator('[data-id="cancel"]').click(); await modal.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'operation.execute').length), 0);
    } finally { await page.close(); }
  });
  for (const status of ['succeeded', 'pendingRestart', 'uncertain', 'refused']) await check(`queue/${status} : synthèse du lot fondée sur chaque reçu`, async () => {
    const page = await makePage('plusieurspostes', 'queue', status);
    try {
      await page.locator('[name="list"]').fill('P111301PAINF001');
      await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click();
      await page.getByRole('button', { name: 'Ajouter à la file', exact: true }).click();
      await page.getByRole('button', { name: 'Préparer le lot', exact: true }).click();
      await confirm(page, 'execute', { typed: true });
      await page.locator(`[data-zone="receipt"] [data-status="${status}"]`).waitFor();
      const summary = await page.locator('.toasts').innerText();
      if (status === 'succeeded') assert.match(summary, /Lot confirmé/);
      else { assert.match(summary, /Lot à vérifier/); assert.doesNotMatch(summary, /Lot confirmé/); }
      assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'queue.execute').length), 1);
    } finally { await page.close(); }
  });
  await check('Lot : casse Windows/AD équivalente des reçus acceptée', async () => {
    const page = await makePage('plusieurspostes', 'queue', 'succeeded', { receiptIdentityLowerCase: true });
    try {
      await page.locator('[name="list"]').fill('P111301PAINF001\nS111301PAADM001');
      await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click();
      await page.locator('[data-act="addqueue"]').click(); await page.locator('[data-act="prepare"]').click();
      await confirm(page, 'execute', { typed: true });
      await page.locator('[data-zone="receipt"] [data-status="succeeded"]').first().waitFor();
      assert.match(await page.locator('.toasts').innerText(), /Lot confirmé : 2 reçu/);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'queue.execute').length), 1);
    } finally { await page.close(); }
  });
  for (const [name, type] of [['P111301PAINF001', 'P'], ['V111301LYINF001', 'V']]) {
    await check(`Lot terrain : type natif ${type} conservé sans modèle matériel`, async () => {
      const page = await makePage('plusieurspostes', 'queue', 'succeeded', { inspectionPatch: { type, model: null } });
      try {
        await page.locator('[name="list"]').fill(name);
        await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click();
        await page.locator('[data-act="addqueue"]').click();
        await page.waitForFunction(() => window.fixture.calls.some(c => c.op === 'queue.add') && !document.querySelector('[data-act="prepare"]').disabled);
        const calls = await page.evaluate(() => window.fixture.calls);
        assert.equal(calls.find(c => c.op === 'names.preview').args.type, type);
        assert.equal(calls.filter(c => c.op === 'queue.add').length, 1);
        assert.match(await page.locator('[data-zone="queue-list"]').innerText(), new RegExp(`→\\s*${type}111301`));
        assert.equal(calls.filter(c => c.op === 'queue.execute').length, 0);
      } finally { await page.close(); }
    });
  }
  for (const queueReceiptFault of ['missing', 'duplicate', 'foreign']) await check(`Lot terrain : reçus ${queueReceiptFault} ne confirment pas le lot complet`, async () => {
    const page = await makePage('plusieurspostes', 'queue', 'succeeded', { queueReceiptFault });
    try {
      await page.locator('[name="list"]').fill('P111301PAINF001\nS111301PAADM001');
      await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click();
      await page.locator('[data-act="addqueue"]').click(); await page.locator('[data-act="prepare"]').click();
      await confirm(page, 'execute', { typed: true });
      await page.locator('[data-zone="receipt"] [role="alert"]').waitFor();
      assert.match(await page.locator('.toasts').innerText(), /Lot à vérifier/);
      assert.doesNotMatch(await page.locator('.toasts').innerText(), /Lot confirmé/);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'queue.execute').length), 1);
      assert.equal(await page.locator('[data-act="execute"]').count(), 0);
    } finally { await page.close(); }
  });
  await check('Lot terrain : identité incomplète corrigée en réimportant le CSV du poste sélectionné', async () => {
    const page = await makePage('plusieurspostes', 'queue', 'succeeded', { inspectionPatch: { type: null, model: null, site: null, service: null } });
    try {
      await page.locator('[name="list"]').fill('P111301PAINF001');
      await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click(); await page.locator('[data-act="addqueue"]').click();
      await page.waitForFunction(() => document.querySelector('[data-zone="add-report"]').textContent.includes('Identité incomplète'));
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview' || c.op === 'queue.add').length), 0);
      await page.locator('[data-act="csvfile"]').setInputFiles({ name: 'postes.csv', mimeType: 'text/csv', buffer: Buffer.from('name;type;site;service\nP111301PAINF001;P;PA;INF') });
      await page.waitForFunction(() => document.querySelector('[data-zone="csv-report"]').textContent.includes('1 mise(s) à jour'));
      assert.match(await page.locator('[data-zone="sel-list"]').innerText(), /CSV · type P · site PA · service INF/);
      assert.equal(await page.locator('[data-drop]').count(), 1);
      await page.locator('[data-act="addqueue"]').click();
      await page.waitForFunction(() => window.fixture.calls.some(c => c.op === 'queue.add') && !document.querySelector('[data-act="prepare"]').disabled);
      const calls = await page.evaluate(() => window.fixture.calls);
      assert.deepEqual(calls.find(c => c.op === 'names.preview').args, { type: 'P', site: 'PA', service: 'INF', computer: 'P111301PAINF001' });
      assert.equal(calls.filter(c => c.op === 'queue.add').length, 1);
      assert.equal(calls.filter(c => c.op === 'queue.execute').length, 0);
    } finally { await page.close(); }
  });
  await check('Lot terrain : réimport partiel conserve les indications CSV non renseignées', async () => {
    const page = await makePage('plusieurspostes', 'queue');
    try {
      const input = page.locator('[data-act="csvfile"]');
      await input.setInputFiles({ name: 'postes.csv', mimeType: 'text/csv', buffer: Buffer.from('name;type;site;service\nP111301PAINF001;P;PA;INF') });
      await page.locator('[data-drop]').waitFor();
      await input.setInputFiles({ name: 'correction.csv', mimeType: 'text/csv', buffer: Buffer.from('name;type;site;service\nP111301PAINF001;;;ADM') });
      await page.waitForFunction(() => document.querySelector('[data-zone="sel-list"]').textContent.includes('service ADM'));
      assert.match(await page.locator('[data-zone="sel-list"]').innerText(), /type P · site PA · service ADM/);
      assert.equal(await page.locator('[data-drop]').count(), 1);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => (c.op === 'computer.inspect' && c.args.computer !== 'NOUVEAU-PC') || c.op === 'names.preview' || c.op === 'queue.add').length), 0);
    } finally { await page.close(); }
  });
  await check('Lot terrain : ajout en cours verrouille ses sources et invalide le lot précédent immédiatement', async () => {
    const page = await makePage('plusieurspostes', 'queue');
    try {
      const paste = page.locator('[name="list"]');
      await paste.fill('P111301PAINF001'); await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click();
      await page.locator('[data-act="addqueue"]').click(); await page.locator('[data-act="prepare"]').click();
      await page.locator('[data-act="execute"]').waitFor();
      await paste.fill('V111301LYINF001'); await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click();
      await page.evaluate(() => { window.fixture.holdQueueAdd = true; }); await page.locator('[data-act="addqueue"]').click();
      await page.waitForFunction(() => typeof window.fixture.releases.queueAdd === 'function');
      assert.equal(await page.locator('[data-act="execute"]').count(), 0);
      for (const selector of ['[name="list"]', '[data-act="csvfile"]', '[data-form="search"] input', '[data-act="clearsel"]'])
        assert.equal(await page.locator(selector).isDisabled(), true);
      await page.evaluate(() => { const input = document.querySelector('[name="list"]'); input.value = 'S111301PAADM001'; input.form.requestSubmit(); });
      assert.doesNotMatch(await page.locator('[data-zone="sel-list"]').innerText(), /S111301PAADM001/);
      await page.evaluate(() => window.fixture.releases.queueAdd());
      await page.waitForFunction(() => !document.querySelector('[name="list"]').disabled);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'queue.add').length), 2);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'queue.execute').length), 0);
    } finally { await page.close(); }
  });
  await check('Lot terrain : lecture CSV en cours termine avant toute préparation ou ajout', async () => {
    const page = await makePage('plusieurspostes', 'queue');
    try {
      await page.locator('[name="list"]').fill('P111301PAINF001'); await page.getByRole('button', { name: 'Analyser la liste', exact: true }).click();
      await page.evaluate(() => { const NativeReader = window.FileReader; window.FileReader = class extends NativeReader {
        readAsText(...args) { window.fixture.releaseFile = () => super.readAsText(...args); }
      }; });
      await page.locator('[data-act="csvfile"]').setInputFiles({ name: 'postes.csv', mimeType: 'text/csv', buffer: Buffer.from('name;type;site;service\nP111301PAINF001;V;LY;INF') });
      await page.waitForFunction(() => typeof window.fixture.releaseFile === 'function');
      assert.equal(await page.locator('[data-act="addqueue"]').isDisabled(), true);
      await page.locator('[data-act="addqueue"]').dispatchEvent('click');
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => (c.op === 'computer.inspect' && c.args.computer !== 'NOUVEAU-PC')).length), 0);
      await page.evaluate(() => window.fixture.releaseFile());
      await page.waitForFunction(() => !document.querySelector('[data-act="addqueue"]').disabled);
      assert.match(await page.locator('[data-zone="sel-list"]').innerText(), /type V · site LY · service INF/);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'queue.add').length), 0);
    } finally { await page.close(); }
  });
  // Service text edits must invalidate a preview immediately, before blur or submission.
  for (const [route, form, action] of [['ajouter', 'join', 'add'], ['unposte', 'rename', 'apply']]) {
    for (const width of [1, 4, 6]) await check(`${route} : saisie service de ${width} caractères selon la convention, sans lecture supplémentaire`, async () => {
      const page = await makePage(route, 'rename', 'succeeded', { serviceWidth: width });
      try {
        if (route === 'unposte') await selectComputer(page);
        const service = page.locator(`[data-form="${form}"] [name="service"]`);
        await page.waitForFunction(({ form, width }) => document.querySelector(`[data-form="${form}"] [name="service"]`)?.maxLength === width, { form, width });
        await page.locator(`[data-form="${form}"] [name="service"] + datalist option[value="INF"]`).waitFor({ state: 'attached' });
        assert.equal(await service.getAttribute('pattern'), `[A-Za-z0-9]{${width}}`);
        await service.fill('');
        const before = await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview').length);
        const code = 'ABC123'.slice(0, width);
        if (width > 1) await service.fill(code.slice(0, -1));
        assert.equal(await page.locator(`[data-act="${action}"]`).isEnabled(), false);
        assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview').length), before);
        await service.fill(code.toLowerCase());
        await page.locator('main .name-preview .name').waitFor();
        assert.equal(await service.inputValue(), code);
        assert.match(await page.locator('main .name-preview .name').innerText(), new RegExp(`${code}001$`));
        assert.equal(await page.locator(`[data-act="${action}"]`).isEnabled(), true);
        const calls = await page.evaluate(() => window.fixture.calls);
        assert.equal(calls.filter(c => c.op === 'names.preview').length, before + 1);
        assert.equal(calls.filter(c => c.op === 'settings.get' || c.op === 'operation.prepare' || c.op === 'operation.execute').length, 0);
      } finally { await page.close(); }
    });
    await check(`${route} : type, service et site désactivent l’écriture jusqu’au nouvel aperçu`, async () => {
      const page = await makePage(route);
      try {
        if (route === 'unposte') await selectComputer(page);
        for (const field of ['type', 'service', 'site']) {
          await preview(page, form);
          const host = page.locator(`[data-form="${form}"]`);
          await page.evaluate(() => { window.fixture.holdPreview = true; delete window.fixture.releases.preview; });
          if (field === 'type') await host.locator('[name="type"][value="S"]').check();
          else if (field === 'service') await host.locator('[name="service"]').fill('ADM');
          else await host.locator('[name="site"]').selectOption('lyon');
          assert.equal(await page.locator(`[data-act="${action}"]`).isEnabled(), false);
          assert.equal(await page.locator('main .name-preview').count(), 0);
          await page.waitForFunction(() => typeof window.fixture.releases.preview === 'function');
          await page.evaluate(() => { window.fixture.holdPreview = false; window.fixture.releases.preview(); });
          await page.locator('main .name-preview .name').waitFor();
        }
        assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'operation.prepare').length), 0);
      } finally { await page.close(); }
    });
    await check(`${route} : réponse d’aperçu tardive ignorée après changement du choix`, async () => {
      const page = await makePage(route);
      try {
        if (route === 'unposte') await selectComputer(page);
        await page.evaluate(() => { window.fixture.holdPreview = true; });
        await page.locator(`[data-form="${form}"] button[type="submit"]`).click();
        await page.waitForFunction(() => typeof window.fixture.releases.preview === 'function');
        await page.evaluate(() => { window.fixture.holdPreview = false; window.fixture.oldPreview = window.fixture.releases.preview; });
        await page.locator(`[data-form="${form}"] [name="site"]`).selectOption('lyon');
        const current = page.locator('main .name-preview .name');
        await page.waitForFunction(() => document.querySelector('main .name-preview .name')?.textContent.includes('LY'));
        const freshName = await current.innerText();
        await page.evaluate(() => window.fixture.oldPreview());
        await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'));
        assert.equal(await current.innerText(), freshName);
        assert.equal(await page.locator(`[data-act="${action}"]`).isEnabled(), true);
      } finally { await page.close(); }
    });
    for (const duringPrepare of [false, true]) await check(`${route} : suggestions tardives conservent l’aperçu manuel ${duringPrepare ? 'pendant la préparation' : 'avant le clic'}`, async () => {
      const page = await makePage(route, form);
      try {
        if (route === 'unposte') await selectComputer(page);
        const host = page.locator(`[data-form="${form}"]`);
        const suggestions = host.locator('[name="service"] + datalist option[value="INF"]');
        await suggestions.waitFor({ state: 'attached' });
        await page.evaluate(() => { window.fixture.holdServices = true; window.fixture.holdPrepare = true; });
        await host.locator('[name="site"]').selectOption('lyon');
        await page.waitForFunction(() => typeof window.fixture.releases.services === 'function');
        assert.equal(await suggestions.count(), 0);
        await host.locator('[name="service"]').fill('ADM');
        const current = page.locator('main .name-preview .name');
        await page.waitForFunction(() => document.querySelector('main .name-preview .name')?.textContent.includes('LYADM'));
        const chosenName = await current.innerText();
        const previewCalls = await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview').length);
        const actionButton = page.locator(`[data-act="${action}"]`);
        const prepare = async () => {
          await actionButton.click();
          await page.waitForFunction(() => typeof window.fixture.releases.prepare === 'function');
          assert.equal(await page.locator('.k-dlg').count(), 0);
        };
        if (duringPrepare) await prepare();
        await page.evaluate(() => { window.fixture.holdServices = false; window.fixture.releases.services(); });
        await suggestions.waitFor({ state: 'attached' });
        assert.equal(await host.locator('[name="service"]').inputValue(), 'ADM');
        assert.equal(await current.innerText(), chosenName);
        assert.equal(await actionButton.isEnabled(), !duringPrepare);
        assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview').length), previewCalls);
        if (!duringPrepare) await prepare();
        await page.evaluate(() => { window.fixture.holdPrepare = false; window.fixture.releases.prepare(); });
        const dialog = page.locator('.k-dlg'); await dialog.waitFor();
        assert.equal(await dialog.locator('.k-cw-target b').innerText(), chosenName);
        const calls = await page.evaluate(() => window.fixture.calls);
        assert.equal(calls.filter(c => c.op === 'operation.prepare').length, 1);
        assert.equal(calls.find(c => c.op === 'operation.prepare').args.kind, form === 'join' ? 'join' : 'renameMove');
        assert.equal(calls.filter(c => c.op === 'operation.execute').length, 0);
        await dialog.locator('[data-id="cancel"]').click(); await dialog.waitFor({ state: 'hidden' });
      } finally { await page.close(); }
    });
    await check(`${route} : préparation tardive abandonnée si les choix ont changé`, async () => {
      const page = await makePage(route);
      try {
        if (route === 'unposte') await selectComputer(page);
        await preview(page, form);
        await page.evaluate(() => { window.fixture.holdPrepare = true; });
        await page.locator(`[data-act="${action}"]`).click();
        await page.waitForFunction(() => typeof window.fixture.releases.prepare === 'function');
        await page.locator(`[data-form="${form}"] [name="type"][value="S"]`).check();
        await page.evaluate(() => window.fixture.releases.prepare());
        await page.waitForFunction(() => !document.querySelector('.busy-line.on'));
        assert.equal(await page.locator('.k-dlg').count(), 0);
        assert.equal(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'operation.execute').length), 0);
      } finally { await page.close(); }
    });
  }
  for (const kind of ['rename', 'move']) await check(`Un poste/${kind} : choix modifié pendant la confirmation refuse tout envoi`, async () => {
    const page = await makePage('unposte', kind);
    try {
      await selectComputer(page);
      if (kind === 'rename') await preview(page, 'rename');
      await page.locator(`[data-act="${kind === 'rename' ? 'apply' : 'domove'}"]`).click();
      const dialog = page.locator('.k-dlg'); await dialog.waitFor();
      assert.equal(await dialog.locator('.k-cw-typed').count(), 0);
      await page.evaluate(kind => {
        const select = document.querySelector(`[data-form="${kind === 'rename' ? 'rename' : 'move'}"] [name="site"]`);
        select.value = kind === 'rename' ? 'lyon' : '';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }, kind);
      await dialog.locator('[data-id="confirm"]').click(); await dialog.waitFor({ state: 'hidden' });
      await page.locator(`[data-zone="${kind}"] [role="alert"]`).waitFor();
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 0);
    } finally { await page.close(); }
  });
  await check('Déplacement annulé : aucun envoi ni faux refus', async () => {
    const page = await makePage('unposte', 'move');
    try {
      await selectComputer(page); await page.locator('[data-act="domove"]').click();
      const dialog = page.locator('.k-dlg'); await dialog.waitFor();
      await dialog.locator('[data-id="cancel"]').click(); await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 0);
      assert.equal(await page.locator('[data-zone="move"] [role="alert"]').count(), 0);
    } finally { await page.close(); }
  });
  await check('Recherche du poste : un nom exact ouvre le renommage, plusieurs résultats attendent le choix', async () => {
    const page = await makePage('unposte');
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"]');
      const query = search.locator('[name="query"]');
      const apply = page.getByRole('button', { name: 'Appliquer le renommage' });
      await query.fill('111301');
      await search.getByRole('button').click();
      await page.locator('[data-pick]').first().waitFor();
      assert.equal(await apply.isVisible(), true);
      assert.equal(await apply.isDisabled(), true);
      await query.fill('p111301painf001');
      await search.getByRole('button').click();
      await page.locator('[data-zone="rename"] .name-preview .name').waitFor();
      assert.equal(await apply.isEnabled(), true);
      assert.match(await page.locator('[data-zone="identity"]').innerText(), /P111301PAINF001/);
      const computed = await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview'));
      assert.deepEqual(computed.map(c => c.args.computer), ['P111301PAINF001']);
      await query.fill('AUTRE');
      assert.equal(await apply.isDisabled(), true);
      assert.equal(await page.evaluate(() => window.fixture.calls.some(c => c.op === 'operation.prepare')), false);
    } finally { await page.close(); }
  });

  for (const action of ['apply', 'domove']) await check(`Un poste : le plan ${action} refuse un objet AD recréé sous le nom affiché`, async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { replacementGuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' });
    try {
      await selectComputer(page);
      await page.locator(`[data-act="${action}"]`).click();
      await page.locator('[data-retry-inspect]').waitFor();
      assert.equal(await page.locator('.k-dlg').count(), 0);
      assert.equal(await page.locator('[data-act="apply"]').isEnabled(), false);
      const writes = await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute'));
      assert.equal(writes.length, 0);
    } finally { await page.close(); }
  });

  await check('Renommer reste visible pendant la lecture et devient utilisable sans attendre les suggestions', async () => {
    const local = 'P111301PAINF001';
    const page = await makePage('unposte', 'rename', 'succeeded', { sessionComputer: local, localJoined: true, holdInspect: true, holdServices: true, holdPreview: true });
    try {
      await page.waitForFunction(name => !!window.fixture.releases[name], local);
      const apply = page.getByRole('button', { name: 'Appliquer le renommage' });
      assert.equal(await apply.isVisible(), true);
      assert.equal(await apply.isDisabled(), true);
      await page.evaluate(name => window.fixture.releases[name](), local);
      await page.waitForFunction(() => !!window.fixture.releases.preview);
      assert.equal(await apply.isDisabled(), true);
      assert.equal(await page.evaluate(() => window.fixture.calls.some(c => c.op === 'directory.services')), false);
      await page.locator('[data-form="rename"] button[type="submit"]').click();
      await page.evaluate(() => { window.fixture.holdPreview = false; window.fixture.releases.preview(); });
      await page.locator('[data-zone="rename"] .name-preview .name').waitFor();
      assert.equal(await apply.isEnabled(), true);
      await apply.click();
      const dialog = page.locator('.k-dlg');
      await dialog.waitFor();
      await page.evaluate(() => { window.fixture.holdInspect = false; window.fixture.holdServices = false; window.fixture.releases.services(); });
      await dialog.locator('[data-id="confirm"]').click();
      await page.locator('[data-zone="receipt"] [data-status="succeeded"]').waitFor();
      await page.waitForFunction(() => !document.querySelector('[data-zone="identity"] [aria-busy]'));
      const calls = await page.evaluate(() => window.fixture.calls);
      assert.equal(calls.filter(c => c.op === 'names.preview').length, 1);
      assert(calls.findIndex(c => c.op === 'names.preview') < calls.findIndex(c => c.op === 'directory.services'));
      assert.equal(calls.filter(c => c.op === 'operation.execute').length, 1);
      assert.equal(calls.find(c => c.op === 'operation.prepare').args.computer, local);
    } finally { await page.close(); }
  });

  for (const unavailableWriteReads of [0, 1, 2]) await check(`Session Windows : ${unavailableWriteReads} lecture(s) d’écriture provisoirement indisponible(s)`, async () => {
    const local = 'P111301PAINF001';
    const page = await makePage('unposte', 'rename', 'succeeded', { sessionComputer: local, localJoined: true, unavailableWriteReads });
    try {
      if (unavailableWriteReads === 2) {
        assert.equal(await page.locator('[data-act="apply"]').isEnabled(), false);
        assert.match(await page.locator('[data-zone="move"]').innerText(), /Initialisation de Windows PowerShell/);
        await selectComputer(page, 'S111301PAADM001');
      }
      await page.locator('[data-zone="rename"] .name-preview').waitFor();
      assert.equal(await page.locator('[data-act="apply"]').isEnabled(), true);
      assert.equal(await page.locator('[data-act="domove"]').isEnabled(), true);
      const calls = await page.evaluate(() => window.fixture.calls);
      assert.equal(calls.filter(c => c.op === 'session.info').length, 1 + unavailableWriteReads);
      assert.equal(calls.filter(c => c.op === 'operation.prepare' || c.op === 'operation.execute').length, 0);
    } finally { await page.close(); }
  });

  await check('Renommage annulé puis confirmé : le nouveau plan utilise un aperçu frais', async () => {
    const page = await makePage('unposte', 'rename');
    try {
      await selectComputer(page);
      await page.locator('[data-zone="rename"] .name-preview').waitFor();
      const apply = page.locator('[data-act="apply"]');
      await apply.click();
      const dialog = page.locator('.k-dlg');
      await dialog.locator('[data-id="cancel"]').click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview').length), 1);
      await confirm(page, 'apply');
      await page.locator('[data-zone="receipt"] [data-status="succeeded"]').waitFor();
      const calls = await page.evaluate(() => window.fixture.calls);
      const plans = calls.filter(c => c.op === 'operation.prepare');
      assert.equal(plans.length, 2);
      assert.notEqual(plans[0].args.previewId, plans[1].args.previewId);
      assert.equal(calls.filter(c => c.op === 'operation.execute').length, 1);
    } finally { await page.close(); }
  });

  await check('Un poste en mode réel : ce poste joint est lu d’office, même quand la jonction reste autorisée', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { sessionComputer: 'P111301PAINF001', localJoined: true });
    try {
      assert.equal(await page.locator('[data-form="target"] input[value="local"]').isChecked(), true);
      await page.locator('[data-zone="identity"] dl.one-identity-list').waitFor();
      assert.match(await page.locator('[data-zone="identity"]').innerText(), /P111301PAINF001/);
      assert.doesNotMatch(await page.locator('[data-zone="identity"]').innerText(), /pas encore dans l’annuaire/);
      await page.locator('[data-form="rename"]').waitFor();
      const inspected = await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'computer.inspect').map((c) => c.args.computer));
      assert.deepEqual(inspected, ['P111301PAINF001']);
    } finally { await page.close(); }
  });

  for (const [label, inspectionPatch, reason] of [
    ['hors racine', { inManagedScope: false }, /hors de la racine gérée/i],
    ['périmètre inconnu', { inManagedScope: null }, /périmètre de ce poste n’est pas confirmé/i],
    ['état inconnu', { inManagedScope: true, status: 'unknown' }, /état de ce poste n’est pas confirmé/i],
  ]) await check(`Un poste en lecture seule (${label}) : aperçu permis, écritures bloquées après chaque inspection`, async () => {
    const local = 'P111301PAINF001', remote = 'S111301PAADM001';
    const page = await makePage('unposte', 'rename', 'succeeded', { sessionComputer: local, localJoined: true, inspectionPatch });
    async function verifyReadOnly() {
      await page.locator('[data-form="rename"] [name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
      const calculate = page.locator('[data-form="rename"] button[type="submit"]');
      assert.equal(await calculate.isEnabled(), true);
      await preview(page, 'rename');
      assert.equal(await page.locator('[data-act="apply"]').isDisabled(), true);
      assert.equal(await page.locator('[data-act="domove"]').isDisabled(), true);
      for (const zone of ['rename', 'move']) assert.match(await page.locator(`[data-zone="${zone}"]`).innerText(), reason);
      // Even a synthetic click on the disabled control cannot prepare an out-of-scope plan.
      for (const action of ['apply', 'domove']) await page.locator(`[data-act="${action}"]`).dispatchEvent('click');
    }
    try {
      await verifyReadOnly();
      await page.evaluate(() => { window.fixture.inspectionPatch = { inManagedScope: true, status: 'known' }; });
      await selectComputer(page, remote);
      await preview(page, 'rename');
      assert.equal(await page.locator('[data-act="apply"]').isEnabled(), true);
      assert.equal(await page.locator('[data-act="domove"]').isEnabled(), true);
      await page.locator('[data-act="apply"]').click();
      const dialog = page.locator('.k-dlg'); await dialog.waitFor();
      await dialog.locator('[data-id="cancel"]').click(); await dialog.waitFor({ state: 'hidden' });
      await page.evaluate(patch => { window.fixture.inspectionPatch = patch; }, inspectionPatch);
      await page.locator('[data-form="target"] input[value="local"]').check();
      await verifyReadOnly();
      const calls = await page.evaluate(() => window.fixture.calls);
      assert.deepEqual(calls.filter(c => c.op === 'computer.inspect').map(c => c.args.computer), [local, remote, local]);
      assert.deepEqual(calls.filter(c => c.op === 'operation.prepare').map(c => c.args.computer), [remote]);
      assert.equal(calls.filter(c => c.op === 'operation.execute').length, 0);
    } finally { await page.close(); }
  });

  await check('Un poste en mode réel : un poste hors domaine n’est pas lu dans l’annuaire, la jonction est indiquée', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { sessionComputer: 'P111301PAINF001', localJoined: false });
    try {
      await page.locator('[data-zone="identity"] [role="status"]').waitFor();
      assert.match(await page.locator('[data-zone="identity"]').innerText(), /n’est pas membre du domaine.*Ajouter ce PC au domaine/);
      assert.equal(await page.locator('[data-form="rename"]').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.calls.some(c => ['computer.inspect', 'directory.sites', 'directory.services', 'names.preview'].includes(c.op))), false);
    } finally { await page.close(); }
  });
  await check('Un poste en mode réel : un poste membre absent de l’annuaire n’est jamais renvoyé vers la jonction', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { sessionComputer: 'P111301PAINF999', localJoined: true });
    try {
      await page.locator('[data-zone="identity"] [role="alert"]').waitFor();
      const text = await page.locator('[data-zone="identity"]').innerText();
      assert.match(text, /membre d’un domaine.*P111301PAINF999.*supprimé ou renommé/s);
      assert.doesNotMatch(text, /Ajouter ce PC au domaine/);
      assert.equal(await page.locator('[data-form="rename"]').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.fixture.calls.filter((c) => c.op === 'computer.inspect').map((c) => c.args.computer)), ['P111301PAINF999']);
    } finally { await page.close(); }
  });

  await check('Un poste : sites tardifs initialisent les choix sans perdre la recherche ni relire le poste', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { holdSites: true, siteAsCode: true });
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('V111301LYINF001'); await search.press('Enter');
      await page.locator('[data-pick="V111301LYINF001"]').click();
      await page.locator('[data-zone="identity"] dl.one-identity-list').waitFor();
      assert.match(await page.locator('[data-zone="rename"]').innerText(), /Chargement des sites/);
      assert.equal(await page.locator('[data-form="rename"], [data-form="move"]').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.services').length), 0);
      await page.waitForFunction(() => typeof window.fixture.releases.sites === 'function');
      await page.evaluate(() => window.fixture.releases.sites());
      await page.locator('[data-form="rename"] [name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
      assert.equal(await search.inputValue(), 'V111301LYINF001');
      assert.equal(await page.locator('[data-form="rename"] [name="site"]').inputValue(), 'lyon');
      assert.equal(await page.locator('[data-form="rename"] [name="type"]:checked').inputValue(), 'V');
      const calls = await page.evaluate(() => window.fixture.calls);
      assert.equal(calls.filter(c => (c.op === 'computer.inspect' && c.args.computer !== 'NOUVEAU-PC')).length, 1);
      assert.deepEqual(calls.filter(c => c.op === 'directory.services').map(c => c.args.site), ['lyon']);
      assert.equal(calls.filter(c => c.op === 'operation.prepare' || c.op === 'operation.execute').length, 0);
    } finally { await page.close(); }
  });
  await check('Un poste : sites tardifs respectent la dernière sélection', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { holdSites: true });
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('111301'); await search.press('Enter');
      await page.locator('[data-pick="P111301PAINF001"]').click();
      await page.locator('[data-zone="identity"] dl.one-identity-list').waitFor();
      await page.locator('details.one-search-results:not([open]) > summary').click();
      await page.locator('[data-pick="V111301LYINF001"]').click();
      await page.waitForFunction(() => document.querySelector('[data-zone="identity"] dl.one-identity-list')?.textContent.includes('V111301LYINF001'));
      await page.evaluate(() => window.fixture.releases.sites());
      await page.locator('[data-form="rename"] [name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
      assert.match(await page.locator('[data-zone="rename"] h3').innerText(), /V111301LYINF001/);
      assert.equal(await page.locator('[data-form="rename"] [name="site"]').inputValue(), 'lyon');
      assert.deepEqual(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.services').map(c => c.args.site)), ['lyon']);
    } finally { await page.close(); }
  });
  await check('Un poste : échec du catalogue visible et nouvelle lecture uniquement sur Réessayer', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { sitesError: 'Contrôleur momentanément indisponible.' });
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('P111301PAINF001'); await search.press('Enter');
      await page.locator('[data-pick="P111301PAINF001"]').click();
      await page.locator('[data-zone="rename"] [role="alert"]').waitFor();
      assert.match(await page.locator('[data-zone="rename"] [role="alert"]').innerText(), /Contrôleur momentanément indisponible/);
      assert.equal(await page.locator('[data-form="rename"], [data-form="move"]').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.sites').length), 1);
      await page.evaluate(() => { window.fixture.sitesError = null; });
      await page.locator('[data-zone="rename"] [data-retry-sites]').click();
      await page.locator('[data-form="rename"] [name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.sites').length), 2);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => (c.op === 'computer.inspect' && c.args.computer !== 'NOUVEAU-PC')).length), 1);
    } finally { await page.close(); }
  });
  await check('Un poste : catalogue vide expliqué sans appel service invalide', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { siteItems: [] });
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('P111301PAINF001'); await search.press('Enter');
      await page.locator('[data-pick="P111301PAINF001"]').click();
      await page.locator('[data-zone="identity"] dl.one-identity-list').waitFor();
      assert.match(await page.locator('[data-zone="rename"]').innerText(), /Aucun site configuré/);
      assert.equal(await page.locator('[data-form="rename"], [data-form="move"]').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.services').length), 0);
    } finally { await page.close(); }
  });
  for (const route of ['noms', 'ajouter']) {
    for (const noSites of [true, false]) {
      await check(`${route} : la lecture terminée indique le choix absent (${noSites ? 'site' : 'service'})`, async () => {
        const page = await makePage(route, 'rename', 'succeeded', noSites ? { siteItems: [] } : { emptyServices: true });
        try {
          const field = noSites ? 'site' : 'service';
          const label = noSites ? 'Aucun site trouvé' : 'Aucun service trouvé';
          if (noSites) await page.waitForFunction(label => document.querySelector('select[name="site"]')?.selectedOptions[0]?.textContent === label, label);
          else await page.locator('[data-form="' + (route === 'ajouter' ? 'join' : 'preview') + '"] [name="service"]').waitFor();
          if (!noSites) assert.match(await page.locator('.k-field[data-name="service"] .k-msg').innerText(), /Aucun service connu|saisissez le code manuellement/i);
          const ops = await page.evaluate(() => window.fixture.calls.map(call => call.op));
          assert.equal(ops.includes('directory.services'), !noSites);
          assert.equal(ops.includes('names.preview'), false);
        } finally { await page.close(); }
      });
    }
  }
  await check('Un poste : motif du calcul refusé conservé, aperçu invalide et aucun plan envoyé', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { previewError: 'Inventaire incomplet : aucun nom fiable.' });
    try {
      await selectComputer(page);
      await page.locator('[data-form="rename"] button[type="submit"]').click();
      await page.locator('[data-zone="rpreview"] [role="alert"]').waitFor();
      assert.match(await page.locator('[data-zone="rpreview"]').innerText(), /Inventaire incomplet : aucun nom fiable/);
      assert.equal(await page.locator('[data-act="apply"]').isDisabled(), true);
      assert.equal(await page.locator('main .name-preview').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.prepare').length), 0);
      await page.evaluate(() => { window.fixture.previewError = null; });
      await page.locator('[data-form="rename"] [name="service"]').fill('ADM');
      await page.locator('[data-zone="rpreview"] .name-preview .name').waitFor();
      assert.match(await page.locator('[data-zone="rpreview"] .name-preview .name').innerText(), /ADM/);
      assert.equal(await page.locator('[data-zone="rpreview"] [role="alert"]').count(), 0);
      assert.equal(await page.locator('[data-act="apply"]').isEnabled(), true);
    } finally { await page.close(); }
  });
  for (const [name, type, code, site] of [['P111301PAINF001', 'P', 'PA', 'paris'], ['V111301LYINF001', 'V', 'LY', 'lyon']]) {
    await check(`Un poste : identité native ${type}/${code} conserve le type et distingue code et identifiant du site`, async () => {
      const page = await makePage('unposte', 'rename', 'succeeded', { siteAsCode: true, inspectionPatch: { model: null, type } });
      try {
        await selectComputer(page, name);
        const form = page.locator('[data-form="rename"]');
        assert.equal(await form.locator('[name="site"]').inputValue(), site);
        assert.equal(await form.locator('[name="type"]:checked').inputValue(), type);
        assert.equal(await page.locator(`[data-form="move"] option[value="OU=${site === 'paris' ? 'Paris' : 'Lyon'},OU=Postes,DC=example,DC=local"]`).count(), 0);
        await preview(page, 'rename'); await page.locator('[data-act="apply"]').click();
        const dialog = page.locator('.k-dlg'); await dialog.waitFor();
        assert.equal(await page.evaluate(() => window.fixture.calls.find(c => c.op === 'operation.prepare').args.kind), 'rename');
        await dialog.locator('[data-id="cancel"]').click(); await dialog.waitFor({ state: 'hidden' });
        await form.locator('[name="site"]').selectOption(site === 'paris' ? 'lyon' : 'paris');
        await form.locator('[name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
        await preview(page, 'rename'); await page.locator('[data-act="apply"]').click(); await dialog.waitFor();
        assert.deepEqual(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.prepare').map(c => c.args.kind)), ['rename', 'renameMove']);
        await dialog.locator('[data-id="cancel"]').click();
        assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 0);
      } finally { await page.close(); }
    });
  }
  await check('Un poste : site et type inconnus exigent des choix explicites', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', { inspectionPatch: { site: 'INCONNU', type: 'X', model: null } });
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('P111301PAINF001'); await search.press('Enter');
      await page.locator('[data-pick="P111301PAINF001"]').click();
      const form = page.locator('[data-form="rename"]'); await form.waitFor();
      assert.equal(await form.locator('[name="site"]').inputValue(), '');
      assert.equal(await form.locator('[name="type"]:checked').count(), 0);
      assert.equal(await page.locator('[data-form="move"] [name="site"]').inputValue(), '');
      await form.locator('button[type="submit"]').click();
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.services' || c.op === 'names.preview').length), 0);
      await form.locator('[name="type"][value="P"]').check(); await form.locator('[name="site"]').selectOption('paris');
      await form.locator('[name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
      await preview(page, 'rename');
    } finally { await page.close(); }
  });
  await check('Un poste : un identifiant semblable à un code natif inconnu ne change jamais le site implicitement', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', {
      inspectionPatch: { site: 'PA', type: 'P', model: null },
      siteItems: [{ id: 'PA', name: 'Lyon', code: 'LY', ou: 'OU=Lyon,OU=Postes,DC=example,DC=local' }],
    });
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('P111301PAINF001'); await search.press('Enter');
      await page.locator('[data-pick="P111301PAINF001"]').click();
      const form = page.locator('[data-form="rename"]'); await form.waitFor();
      assert.equal(await form.locator('[name="site"]').inputValue(), '');
      assert.equal(await page.locator('[data-form="move"] [name="site"]').inputValue(), '');
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.services').length), 0);
      await form.locator('[name="site"]').selectOption('PA');
      await form.locator('[name="service"] + datalist option[value="INF"]').waitFor({ state: 'attached' });
      await preview(page, 'rename');
      assert.match(await page.locator('main .name-preview .name').innerText(), /LY/);
      await page.locator('[data-act="apply"]').click();
      const dialog = page.locator('.k-dlg'); await dialog.waitFor();
      assert.equal(await page.evaluate(() => window.fixture.calls.find(c => c.op === 'operation.prepare').args.kind), 'renameMove');
      await dialog.locator('[data-id="cancel"]').click();
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 0);
    } finally { await page.close(); }
  });
  await check('Un poste : code de site ambigu sans OU correspondante reste à choisir', async () => {
    const page = await makePage('unposte', 'rename', 'succeeded', {
      inspectionPatch: { site: 'LY', ou: 'OU=Archives,DC=example,DC=local', type: 'V', model: null },
      siteItems: [
        { id: 'lyon', name: 'Lyon', code: 'LY', ou: 'OU=Lyon,OU=Postes,DC=example,DC=local' },
        { id: 'lyon-bis', name: 'Lyon annexe', code: 'LY', ou: 'OU=LyonAnnexe,OU=Postes,DC=example,DC=local' },
      ],
    });
    try {
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('V111301LYINF001'); await search.press('Enter');
      await page.locator('[data-pick="V111301LYINF001"]').click();
      const form = page.locator('[data-form="rename"]'); await form.waitFor();
      assert.equal(await form.locator('[name="site"]').inputValue(), '');
      assert.equal(await page.locator('[data-act="domove"]').isDisabled(), true);
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'directory.services').length), 0);
      await form.locator('button[type="submit"]').click();
      assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'names.preview' || c.op === 'operation.prepare').length), 0);
    } finally { await page.close(); }
  });
  await check('Un poste : deux inspections hors ordre gardent le dernier choix', async () => {
    const page = await makePage('unposte');
    try {
      await page.evaluate(() => { window.fixture.holdInspect = true; });
      await pickRemote(page);
      const search = page.locator('[data-form="search"] [name="query"]');
      await search.fill('111301'); await search.press('Enter');
      await page.locator('[data-pick="P111301PAINF001"]').click();
      await page.waitForFunction(() => typeof window.fixture.releases.P111301PAINF001 === 'function');
      await page.locator('details.one-search-results:not([open]) > summary').click();
      await page.locator('[data-pick="S111301PAADM001"]').click();
      await page.waitForFunction(() => typeof window.fixture.releases.S111301PAADM001 === 'function');
      await page.evaluate(() => window.fixture.releases.S111301PAADM001());
      await page.locator('[data-zone="rename"] h3').waitFor();
      assert.match(await page.locator('[data-zone="rename"] h3').innerText(), /S111301PAADM001/);
      await page.evaluate(() => window.fixture.releases.P111301PAINF001());
      await page.waitForFunction(() => !document.querySelector('.busy-line.on'));
      assert.match(await page.locator('[data-zone="rename"] h3').innerText(), /S111301PAADM001/);
    } finally { await page.close(); }
  });
  await check('Déplacement seul après navigation et rechargement : inspection puis un seul plan move, aucun renommage', async () => {
    const page = await makePage('unposte', 'move', 'succeeded');
    try {
      await selectComputer(page);
      await page.locator('.nav-item[data-id="journal"]').click();
      await page.waitForFunction(() => document.documentElement.dataset.ready === 'journal');
      await page.locator('.nav-item[data-id="unposte"]').click();
      await page.waitForFunction(() => document.documentElement.dataset.ready === 'unposte');
      await page.reload();
      await page.waitForFunction(() => document.documentElement.dataset.ready === 'unposte');
      await selectComputer(page);
      await confirm(page, 'domove');
      await page.locator('[data-zone="receipt"] [data-status="succeeded"]').waitFor();
      const calls = await page.evaluate(() => window.fixture.calls);
      assert.deepEqual(calls.filter((c) => c.op === 'operation.prepare').map((c) => c.args.kind), ['move']);
      assert.equal(calls.filter((c) => c.op === 'operation.execute').length, 1);
      assert.deepEqual(calls.filter(c => c.op === 'names.preview').map(c => c.args.computer), ['P111301PAINF001']);
      assert(calls.find((c) => c.op === 'computer.inspect'));
    } finally { await page.close(); }
  });
  const geometrySites = [
    { id: 'paris', code: 'PA', name: 'Atelier informatique de la station expérimentale des sciences de la Terre', ou: 'OU=StationExperimentaleDesSciencesDeLaTerre,OU=Ateliers,OU=Postes,DC=example,DC=test' },
    { id: 'lyon', code: 'LY', name: 'Centre technique des instruments de mesure', ou: 'OU=InstrumentsDeMesureEtControleMetrologique,OU=CentresTechniques,OU=Postes,DC=example,DC=test' },
    { id: 'rouen', code: 'RO', name: 'Laboratoire des équipements scientifiques', ou: 'OU=EquipementsScientifiquesEtAutomatismes,OU=LaboratoiresDuSecteurNord,OU=Postes,DC=example,DC=test' },
  ];
  const longDns = 'p111301painf001.instrumentation-et-maintenance-des-equipements.experimentation-terrain.example.test';
  const geometryOptions = { sessionComputer: 'P111301PAINF001', localJoined: true, siteItems: geometrySites,
    inspectionPatch: { dnsName: longDns, ou: geometrySites[0].ou } };
  async function assertActionInViewport(action) {
    const box = await action.evaluate(button => {
      const r = button.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { top: r.top, bottom: r.bottom, height: innerHeight, hit: !!hit && button.contains(hit),
        label: button.textContent, scroll: document.querySelector('main').scrollTop };
    });
    assert(box.scroll === 0 && box.top >= 0 && box.bottom <= box.height && box.hit,
      'Action hors écran ou recouverte avant défilement ' + JSON.stringify(box));
  }
  async function checkCardWidths(page) {
    const widths = await page.evaluate(() => {
      const root = document.documentElement;
      return [...document.querySelectorAll('main, .one-computer, [data-zone="identity"], .one-identity-list, [data-zone="rename"], [data-zone="move"]')].map(element => ({
          element: element.className || element.tagName,
          content: element.scrollWidth,
          available: element.clientWidth,
          left: Math.round(element.getBoundingClientRect().left),
          right: Math.round(element.getBoundingClientRect().right),
          window: root.clientWidth,
        }));
    });
    for (const box of widths) {
      assert(box.content <= box.available + 2, 'Débordement horizontal ' + JSON.stringify(box));
      assert(box.left >= -1 && box.right <= box.window + 1, 'Carte hors fenêtre ' + JSON.stringify(box));
    }
  }

  async function checkOperationLayout(page, width) {
    const cards = await page.locator('.one-operations > [data-zone]').evaluateAll(elements => elements.map(card => ({
      zone: card.dataset.zone, ...card.getBoundingClientRect().toJSON(),
      button: card.querySelector('[data-act="apply"], [data-act="domove"]').getBoundingClientRect().toJSON(),
    })));
    assert.deepEqual(cards.map(card => card.zone), ['rename', 'move']);
    const [rename, move] = cards;
    const same = (a, b) => Math.abs(a - b) <= 1;
    const positions = JSON.stringify(cards);
    for (const card of cards) {
      assert(card.button.width > 0 && card.button.height > 0 && same(card.button.left + card.button.width / 2, card.left + card.width / 2),
        'Le bouton principal doit être centré dans sa carte à un pixel près. ' + positions);
    }
    if (width >= 1280 || (width === 1024 && same(rename.top, move.top))) {
      assert(same(rename.width, move.width) && same(rename.top, move.top) && same(rename.bottom, move.bottom),
        'Les deux cartes doivent avoir les mêmes largeur, haut et bas. ' + positions);
      assert(move.left > rename.right + 1, 'Les cartes doivent être séparées horizontalement. ' + positions);
      assert(same(rename.button.width, move.button.width) && same(rename.button.height, move.button.height)
        && same(rename.button.top, move.button.top), 'Les deux boutons doivent avoir les mêmes dimensions et être alignés. ' + positions);
    } else if (width === 390) {
      assert(same(rename.left, move.left) && same(rename.right, move.right) && move.top > rename.bottom + 1,
        'Sur fenêtre étroite les cartes occupent la même colonne et sont espacées. ' + positions);
    }
    return { renameHeight: rename.height, moveHeight: move.height };
  }

  for (const [width, height, theme] of [[1366, 768, 'light'], [1280, 720, 'dark'], [1024, 640, 'contrast'], [390, 844, 'system']]) {
    await check(`Cartes Un poste ${width}×${height} (${theme}) : résultat, actions et données longues`, async () => {
      const page = await makePage('unposte', 'rename', 'succeeded', { ...geometryOptions, theme, viewport: { width, height } });
      try {
        const rename = page.locator('.one-computer [data-zone="rename"]');
        const move = page.locator('.one-computer [data-zone="move"]');
        await rename.locator('.name-preview .name').waitFor();
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.locator('html').getAttribute('data-theme-pref'), theme);
        assert.equal(await page.locator('html').getAttribute('data-theme'), theme === 'system' ? 'dark' : theme);
        const toolbarClipping = await page.locator('.topbar button:visible').evaluateAll(buttons => buttons
          .filter(button => {
            const rect = button.getBoundingClientRect();
            return rect.left < -1 || rect.right > innerWidth + 1;
          })
          .map(button => button.getAttribute('aria-label') || button.textContent.trim()));
        assert.deepEqual(toolbarClipping, [], 'Les commandes visibles de la barre restent dans la fenêtre.');
        assert.equal(await rename.count(), 1);
        assert.equal(await move.count(), 1);
        await checkCardWidths(page);
        for (const action of [rename.locator('[data-act="apply"]'), move.locator('[data-act="domove"]')]) {
          assert(await action.isEnabled());
          if (width >= 1280) await assertActionInViewport(action);
        }
        const closed = await checkOperationLayout(page, width);
        const nameDetails = rename.locator('.one-preview-details');
        const nameSummary = nameDetails.getByText('Détails du nom', { exact: true });
        await nameSummary.click();
        assert(await nameDetails.evaluate(details => details.open));
        assert.match(await nameDetails.locator('dd').first().innerText(), /OU=/);
        const expanded = await checkOperationLayout(page, width);
        if (width >= 1280) {
          await assertActionInViewport(rename.locator('[data-act="apply"]'));
          await assertActionInViewport(move.locator('[data-act="domove"]'));
        } else if (width === 390) {
          assert(expanded.renameHeight > closed.renameHeight && Math.abs(expanded.moveHeight - closed.moveHeight) <= 1,
            'Déplier le nom agrandit uniquement la carte Renommer sur fenêtre étroite.');
        }
        await checkCardWidths(page);
        await nameSummary.click();
        const identity = page.locator('[data-zone="identity"]');
        const details = identity.locator('details.one-details');
        const summary = details.locator('summary');
        assert.equal(await details.getAttribute('open'), null, 'Les détails techniques sont repliés à l’ouverture.');
        await summary.focus(); await summary.press('Enter');
        assert(await details.evaluate(el => el.open));
        assert((await details.innerText()).includes(longDns), 'DNS complet accessible en dépliant les détails');
        assert((await identity.innerText()).includes(geometrySites[0].ou), 'OU complète accessible');
        await checkCardWidths(page);
        await summary.press('Space'); assert.equal(await details.getAttribute('open'), null);
        const destination = move.locator('[name="site"]');
        await destination.selectOption(geometrySites[2].ou);
        assert((await move.locator('[data-slot="destination"]').innerText()).includes(geometrySites[2].ou),
          'La destination affichée suit le choix de l’opérateur.');
        await checkCardWidths(page);
        assert.equal(await page.evaluate(() => window.fixture.calls.some(c => c.op.startsWith('operation.'))), false);
        const remote = 'S111301PAADM001';
        await page.getByRole('radio', { name: /autre poste/i }).check();
        await page.locator('[data-form="search"] [name="query"]').fill(remote);
        await page.locator('[data-form="search"] button[type="submit"]').click();
        await page.waitForFunction(expected => document.querySelector('.one-identity-list')?.textContent.includes(expected), remote);
        const proposed = rename.locator('.name-preview .name');
        await proposed.waitFor();
        await checkOperationLayout(page, width);
        await nameSummary.click();
        await checkOperationLayout(page, width);
        if (width >= 1280) {
          await assertActionInViewport(rename.locator('[data-act="apply"]'));
          await assertActionInViewport(move.locator('[data-act="domove"]'));
        }
        await nameSummary.click();
        const name = await proposed.innerText();
        assert(await rename.locator('[data-act=apply]').isEnabled());
        if (width >= 1280) await assertActionInViewport(rename.locator('[data-act=apply]'));
        await rename.locator('[data-act="apply"]').click();
        const dialog = page.locator('.k-dlg');
        await dialog.waitFor();
        assert((await dialog.innerText()).includes(name));
        const confirmation = dialog.locator('[data-id="confirm"]');
        const bounds = await confirmation.evaluate(button => {
          const rect = button.getBoundingClientRect();
          const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight && button.contains(center);
        });
        assert(bounds, 'Le bouton de confirmation est entièrement visible et atteignable dans la boîte de dialogue.');
        const plans = await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.prepare'));
        assert.deepEqual(plans.map(c => [c.args.computer, c.args.kind]), [[remote, 'rename']]);
        await dialog.locator('[data-id="confirm"]').click();
        await page.locator('[data-zone="receipt"] [data-status="succeeded"]').waitFor();
        assert.equal(await page.evaluate(() => window.fixture.calls.filter(c => c.op === 'operation.execute').length), 1);
        await checkCardWidths(page);
      } finally { await page.close(); }
    });
  }

  await check('Aucune erreur JavaScript/console', async () => assert.deepEqual(errors, []));
} finally { await browser?.close(); }
console.log(`\n${checks - failures}/${checks} contrôles métier navigateur réussis (fixtures explicites, sans Windows/AD).`);
process.exitCode = failures ? 1 : 0;
