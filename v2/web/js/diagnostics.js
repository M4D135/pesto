// Only these bounded, descriptive fields may cross from a native diagnostic into the interface.
// No stack trace, command, credential or arbitrary extra property is copied or interpreted.
const limits = { stage: 160, computer: 253, nativeCode: 64, taskName: 260, traceId: 128, guidance: 1500 };
const own = (value, key) => Object.hasOwn(value, key) ? value[key] : undefined;
const text = (value, maximum) => typeof value === 'string' && value.length <= maximum
  && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function readDiagnostic(value) {
  if (!object(value)) return null;
  try {
    const stage = own(value, 'stage');
    if (!text(stage, limits.stage) || !stage.trim()) return null;
    const result = { stage };
    for (const [key, maximum] of Object.entries(limits)) {
      if (key === 'stage') continue;
      const field = own(value, key);
      if (field == null) continue;
      if (!text(field, maximum)) return null;
      if (field.trim()) result[key] = field;
    }
    const checks = own(value, 'checks');
    if (checks != null) {
      if (!Array.isArray(checks) || checks.length > 16) return null;
      result.checks = [];
      for (const check of checks) {
        if (!object(check)) return null;
        const field = own(check, 'field'), expected = own(check, 'expected'), observed = own(check, 'observed');
        if (!text(field, 160) || !field.trim() || (expected != null && !text(expected, 2048))
          || (observed != null && !text(observed, 2048))) return null;
        result.checks.push({ field, expected: expected ?? null, observed: observed ?? null });
      }
    }
    return result;
  } catch { return null; }
}

const stageLabels = {
  'identity.read': 'Lecture de l’identité Windows et AD',
  'identity.compare': 'Comparaison des identités Windows et AD',
  'ad.module': 'Chargement du module Active Directory',
  'credentials.explicit': 'Compte AD de la connexion distante',
  'ad.before': 'Lecture de l’objet AD avant le diagnostic',
  'ad.after': 'Relecture de l’objet AD après le diagnostic',
  'ad.guid': 'Vérification du GUID du compte AD',
  'ad.read': 'Lecture du compte ordinateur dans Active Directory',
  'ad.ou': 'Lecture de l’OU et des propriétés du compte AD',
  'windows.local': 'Lecture Windows sur le poste local',
  'windows.request': 'Vérification de la demande de diagnostic Windows',
  'windows.task': 'Diagnostic Windows par tâche distante',
  'windows.result': 'Lecture de la preuve Windows',
  'windows.files.authentication': 'Authentification pour lire le résultat distant',
  'windows.reader.start': 'Démarrage du lecteur Windows et AD',
  'windows.reader': 'Lecture des informations Windows et AD',
  'windows.reply': 'Vérification de la réponse du lecteur Windows et AD',
  'windows.cim': 'Lecture du nom, du domaine et du rôle Windows par WMI',
  'windows.boot': 'Lecture du dernier démarrage Windows',
  'windows.registry': 'Lecture de l’identité dans le registre Windows',
  'windows.dcom': 'Lecture WMI distante par DCOM',
  'windows.journal': 'Enregistrement local du suivi du diagnostic',
  'windows.task.command': 'Préparation de la commande de diagnostic Windows',
  'windows.task.register': 'Création de la tâche de diagnostic sur le poste',
  'windows.task.probe': 'Vérification de la tâche de diagnostic',
  'windows.task.start': 'Lancement du diagnostic Windows',
  'windows.task.wait': 'Attente du résultat du diagnostic Windows',
  'windows.task.result': 'Lecture du code de fin de la tâche Windows',
  'windows.result.read': 'Récupération du résultat distant via ADMIN$',
  'windows.result.validate': 'Vérification du résultat Windows',
  'windows.result.save': 'Enregistrement local du résultat Windows',
  'windows.result.write': 'Écriture du résultat Windows sur le poste distant',
  'windows.result.path': 'Vérification du dossier du résultat distant',
  'windows.result.size': 'Vérification de la taille du résultat Windows',
  'windows.result.delete': 'Nettoyage du fichier de diagnostic distant',
  'windows.task.delete': 'Nettoyage de la tâche de diagnostic',
  'windows.identity': 'Vérification de l’identité Windows distante',
  'windows.identity.system': 'Vérification de l’exécution sous SYSTEM',
  'windows.identity.membership': 'Vérification de l’appartenance au domaine AD',
  'windows.identity.role': 'Vérification du rôle Windows du poste',
  'windows.identity.domain': 'Comparaison du domaine Windows au domaine attendu',
  'windows.identity.machine': 'Vérification du MachineGuid Windows',
  'windows.identity.activeName': 'Vérification du nom Windows actif',
  'windows.identity.configuredName': 'Vérification du nom Windows configuré',
  'windows.identity.cim': 'Lecture de l’identité Windows par WMI',
  'windows.identity.registry': 'Lecture des noms et du MachineGuid dans le registre',
  'windows.identity.boot': 'Vérification du démarrage Windows',
  'entra.status': 'Lecture du statut Entra avec dsregcmd /status',
  'entra.status.task': 'Lecture du statut Entra par tâche distante sous SYSTEM',
  'entra.task.register': 'Création de la tâche de lecture Entra',
  'entra.task.probe': 'Vérification de la tâche de lecture Entra',
  'entra.task.start': 'Lancement de la lecture Entra distante',
  'entra.task.wait': 'Attente du résultat de la lecture Entra',
  'entra.task.delete': 'Nettoyage de la tâche de lecture Entra',
};

export function diagnosticStage(stage) {
  return Object.hasOwn(stageLabels, stage) ? stageLabels[stage] : stage;
}
