
# Spécifications pour application d'envoi de notifications

> Cahier des charges agissant comme prompt structuré et normatif à destination d'une IA générative, chargée de produire une application **Node.js / TypeScript** conteneurisée sous Docker. Style hybride : directives fermes, liberté d'architecture interne.

## 1. Cadrage du projet et interface de saisie

### 1.1 Contexte et périmètre d'exécution

Le présent document définit les spécifications fonctionnelles et techniques pour le développement *ex nihilo* d'une application automatisée d'envoi de notifications push. Ce cahier des charges agit comme un prompt structuré et normatif à destination d'une **IA générative**, chargée de concevoir et produire le code source complet en **Node.js** et **TypeScript**. L'application est destinée à un usage **strictement personnel** pour l'utilisateur **Fabien**.

L'application est conçue pour un déploiement léger, autonome et continu au sein d'un environnement domestique sur un serveur **Raspberry Pi** (Linux).

### 1.2 Matrice des exigences d'exécution et d'infrastructure

| Domaine | Spécification technique | Exigence d'implémentation |
| --- | --- | --- |
| **Plateforme cible** | Raspberry Pi (architecture ARM / Linux) | Exécution optimisée pour faible consommation de ressources. |
| **Conteneurisation** | **Docker & Docker Compose** | Encapsulation complète de l'application Node.js/TypeScript. |
| **Résilience** | Politique de redémarrage `restart: always` | Redémarrage automatique du conteneur en cas de crash ou de reboot de l'hôte. |
| **Exposition GUI** | Réseau local (LAN) | Accès via adresse IP ou nom de domaine local géré par **PiHole**. |
| **Port d'écoute** | Variable d'environnement `PORT` | Valeur par défaut : **80**. |

**Directive d'architecture** : l'IA générative doit fournir un fichier `docker-compose.yml` prêt à l'emploi, garantissant l'isolation des dépendances et la persistance des données.

L'accès à l'interface graphique s'effectue exclusivement dep
uis le réseau local. L'application écoute sur le port configuré via la variable d'environnement dédiée, en supportant la résolution de nom DNS privée assurée par le serveur PiHole du réseau domestique.

### 1.3 Spécifications fonctionnelles de la GUI

L'interface graphique Web est organisée autour d'un **menu latéral persistant** articulé en quatre sections principales : **Création**, **Bibliothèque de messages**, **Planificateur** et **Réglages**. L'ergonomie est épurée, responsive et adaptée à une utilisation sur poste de travail comme sur terminal mobile.

#### Interface de création et d'édition de messages

Chaque champ obéit à des contraintes de validation strictes appliquées côté client avant toute sauvegarde :

| Champ | Type de contrôle | Contrainte / Règle de validation | Exigence métier |
| --- | --- | --- | --- |
| **Titre** | Champ texte court | **Obligatoire.** Longueur maximale de 250 caractères. | Sert de titre de notification Push. |
| **Contenu** | Zone de texte riche (HTML) | **Obligatoire.** Longueur maximale de 1024 caractères UTF-8. Balises autorisées : `<b>`, `<i>`, `<u>`, `<font color="...">`, `<a href="...">`. | Mise en forme gérée nativement par Pushover via l'indicateur `html=1`. |
| **Image** | Sélecteur de fichier local | **Optionnel.** Formats JPEG, PNG. Taille maximale de **5 Mo**. | Upload sur le stockage local du serveur. |
| **Tags** | Champ d'étiquettes | **Obligatoire.** Un ou plusieurs mots-clés en **PascalCase** (ex : `CultureGenerale`, `CitationAuteur`). | Catégorisation des contenus pour la planification thématique. |
| **Éphémère** | Case à cocher (booléen) | Décochée par défaut. | Active la suppression automatique du message sur l'appareil récepteur après distribution (paramètre `ttl` de Pushover). |
| **Durée de vie (TTL)** | Champ numérique en secondes | **Affiché et requis uniquement si « Éphémère » est coché.** Entier strictement positif, borné entre 60 et 86 400 secondes. Valeur par défaut proposée : 3600. | Transmis com
me paramètre `ttl` à l'API Pushover. |

#### Gestion de la bibliothèque de messages

La vue **Bibliothèque de messages** regroupe l'ensemble des contenus enregistrés dans un tableau récapitulatif dynamique. Un module de recherche textuelle globale permet de filtrer instantanément la liste par mots-clés, titres, tags ou contenus.

Actions disponibles sur chaque élément :

- **Modifier** : ouvre le formulaire de saisie pré-rempli pour mettre à jour le titre, le contenu, l'image, les tags ou le TTL. La modification des tags entraîne le renommage du fichier conformément à la directive de la section 2.1.
- **Dupliquer / Copier** : clone l'intégralité de la fiche vers le formulaire de création pour générer une nouvelle entrée sans altérer l'originale.
- **Supprimer** : retire définitivement le fichier de contenu du système de fichiers après confirmation (y compris l'éventuelle image associée).

#### Configuration de la planification des envois

La vue **Planificateur** offre deux modes d'ordonnancement distincts, activables conjointement ou indépendamment, et débrayables à tout moment à l'aide d'un interrupteur (**toggle Activer/Désactiver**) évitant la suppression de la configuration :

- **Planification ciblée à heure fixe (par message)** : associe un message précis de la bibliothèque à une heure exacte de déclenchement, couplée à une règle de récurrence paramétrable (envoi unique, quotidien ou hebdomadaire).
- **Planification aléatoire par thème (par tags)** :
  - **Sélection du thème** : choix d'un ou plusieurs tags en PascalCase définissant le sous-ensemble de messages éligibles.
  - **Plage horaire et fréquence** : heure de début et heure de fin au sein de laquelle l'application envoie x messages ; seul le **contenu** est aléatoire, les heures d'envoi sont déterministes (voir section 3.2).
  - **Calendrier hebdomadaire** : plage horaire et nombre d'envois configurables indépendamment jour par jour pour chaque jour de la semaine.

## 2. Structuration et stockage loca
l des données

### 2.1 Schéma et validation du fichier JSON

Chaque notification en bibliothèque est matérialisée par un fichier JSON individuel stocké sur le système de fichiers local. La structure répond à une typologie stricte garantissant le découplage entre le contenu et le moteur de planification, ainsi qu'une lisibilité directe lors d'une inspection manuelle du stockage.

#### Convention de nommage des fichiers

Le nom de chaque fichier JSON est généré automatiquement à partir des tags associés au message, suivis d'un identifiant séquentiel à trois chiffres :

Format : `Tag1_Tag2_SeqNum.json` (exemples : `Perso_Objectif_TODO_001.json`, `CultureGenerale_Citation_012.json`).

**Règle de gestion de la séquence** : le numéro séquentiel est attribué globalement de manière croissante (jamais réutilisé après une suppression), afin de garantir l'unicité des noms de fichiers.

**Directive de renommage sur édition des tags** : lorsque les tags d'un message existant sont modifiés, le fichier JSON est **automatiquement renommé** pour refléter les nouveaux tags (le numéro séquentiel est conservé), et l'éventuelle image associée est renommée en conséquence (même nom de base, extension préservée), avec mise à jour du champ `image_path`. En cas de collision avec un fichier existant, un nouveau numéro séquentiel est attribué au message. Les règles de planification référençant l'ancien nom de fichier (`message_file`) sont **mises à jour automatiquement** dans `fixed_schedule.json`.

#### Spécifications du schéma de données

Tout champ additionnel non spécifié doit être ignoré ou rejeté lors du parsing.

| Champ | Type TypeScript | Contrainte de présence | Description / Validation |
| --- | --- | --- | --- |
| `title` | `string` | **Obligatoire** | Titre de la notification. Longueur maximale de 250 caractères. Ne doit pas être vide. |
| `body` | `string` | **Obligatoire** | Contenu textuel enrichi (HTML). Longueur maximale de 1024 caractères UTF-8. |
| `tags` | `string[]` | **O
bligatoire** | Au moins un élément. Chaque entrée respecte le format **PascalCase**. |
| `image_path` | `string \| null` | **Obligatoire** | Chemin relatif vers l'image associée sur le volume local, ou `null` si aucune image. |
| `ephemeral` | `boolean` | **Obligatoire** | `false` par défaut. Active la distribution avec TTL. |
| `ttl_seconds` | `number \| null` | **Conditionnel** | Obligatoire (entier 60 à 86 400) si `ephemeral` vaut `true`, sinon `null`. |

Exemple d'instance JSON valide :

```json
{
  "title": "Rappel de citation inspirante",
  "body": "<b>La persévérance</b> est la clé du succès. <i>Continuez vos efforts.</i>",
  "tags": ["CultureGenerale", "CitationAuteur", "Motivation"],
  "image_path": "/images/CultureGenerale_Citation_012.jpg",
  "ephemeral": false,
  "ttl_seconds": null
}
```

#### Règles de validation

Le moteur applicatif intègre une étape de validation systématique (validateur de schéma **Zod** ou **Yup**) lors de toute lecture ou écriture de fichier JSON.

**Exigence de validation des tags** : chaque chaîne du tableau `tags` doit valider l'expression régulière `^[A-Z][a-zA-Z0-9]+$`. Cette règle garantit que chaque mot-clé commence par une majuscule et ne contient ni espace ni caractère spécial.

Toute tentative de chargement d'un fichier JSON présentant un champ manquant, un type non conforme (par exemple une chaîne vide à la place de `null` pour `image_path`), une incohérence `ephemeral`/`ttl_seconds`, ou un tag hors format, doit lever une exception explicite et entraîner le rejet immédiat du fichier concerné.

### 2.2 Gestion du système de fichiers pour les images

#### Organisation du répertoire et stratégie d'isolation

Toutes les images téléchargées via la GUI sont centralisées dans un dossier dédié **`/data/images`**, distinct du répertoire contenant les fichiers JSON. Ce répertoire fait l'objet d'un montage de volume persistant dans l'environnement Docker.

#### Vérification de sécurité et validation à l'upload

| Étape de contrôl
e | Mécanisme de vérification | Action en cas de non-conformité |
| --- | --- | --- |
| **Taille du fichier** | Poids binaire, limite stricte à **5 Mo**. | Rejet immédiat avec erreur HTTP **413 Payload Too Large**. |
| **Type MIME réel** | Inspection des octets magiques (*Magic Bytes*). | Rejet si la signature ne correspond pas exactement à **JPEG** (`FF D8 FF`) ou **PNG** (`89 50 4E 47`). |
| **Assainissement** | Nettoyage de l'extension d'origine (`.jpg`, `.jpeg`, `.png`). | Normalisation de l'extension en minuscules (`.jpeg` devient `.jpg`). |

**Directive de sécurité** : l'application ne doit en aucun cas se fier à l'en-tête HTTP `Content-Type` fourni par le navigateur ni à l'extension d'origine transmise par l'utilisateur. Seule l'inspection binaire des premiers octets fait foi.

#### Convention de renommage et synchronisation bidirectionnelle

- **Renommage automatique** : l'image enregistrée adopte exactement le nom de base du fichier JSON auquel elle est rattachée, en conservant son extension propre. Pour `CultureGenerale_Citation_012.json`, l'image prend le nom `CultureGenerale_Citation_012.jpg` (ou `.png`).
- **Mise à jour du schéma JSON** : le chemin d'accès relatif (ex : `/images/CultureGenerale_Citation_012.jpg`) est automatiquement injecté dans le champ `image_path` du fichier JSON correspondant.

#### Cycle de vie, remplacement et nettoyage du stockage

Le moteur de gestion de fichiers élimine toute persistance d'images orphelines :

- **Modification d'image** : si une nouvelle image est téléversée pour un message existant, l'ancien fichier binaire est immédiatement supprimé avant l'écriture du nouveau, y compris si l'extension diffère.
- **Suppression d'un message** : la suppression depuis la Bibliothèque déclenche une opération atomique purgeant simultanément le fichier JSON et le fichier image référencé par `image_path`.
- **Bascule vers un message sans image** : le champ `image_path` passe à `null` et le fichier image correspondant est détruit du 
volume local.
- **Audit au démarrage** : toute image sans fichier JSON associé est journalisée en `WARN` et signalée dans la GUI, mais n'est jamais supprimée automatiquement (décision laissée à l'utilisateur).

## 3. Moteur de planification et sélection des contenus

### 3.1 Algorithme de déclenchement à heure fixe

La planification à heure fixe déclenche l'envoi d'un message spécifique identifié au sein de la bibliothèque vers le service Pushover, à une heure et minute précises, selon une fréquence ponctuelle ou répétitive.

#### Structure centralisée du calendrier

L'ensemble des règles d'envoi à heure fixe est consigné dans un fichier JSON centralisé `fixed_schedule.json`, hébergé dans le répertoire de données partagé. Ce fichier agit comme le registre unique d'ordonnancement du moteur d'exécution.

| Champ JSON | Type TypeScript | Validation / Contrainte | Rôle fonctionnel |
| --- | --- | --- | --- |
| `id` | `string` | Identifiant unique (UUID v4). | Clé primaire de la règle. |
| `message_file` | `string` | Nom exact du fichier JSON cible (ex : `Perso_Objectif_001.json`). | Référence le contenu à distribuer. |
| `enabled` | `boolean` | `true` / `false`. | Débraye la règle sans la supprimer. |
| `time` | `string` | Format `HH:mm` 24 h (ex : `08:30`). | Heure et minute exactes de déclenchement. |
| `recurrence` | `string` | Valeurs acceptées : `ONCE`, `DAILY`, `WEEKLY`. | Mode de répétition. |
| `days` | `number[]` | Entiers entre 0 (dimanche) et 6 (samedi). | Jours autorisés (obligatoire et non vide pour `WEEKLY`, vide pour `ONCE`/`DAILY`). |

Exemple de configuration :

```json
[
  {
    "id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
    "message_file": "CultureGenerale_Citation_012.json",
    "enabled": true,
    "time": "07:30",
    "recurrence": "WEEKLY",
    "days": [1, 2, 3, 4, 5]
  },
  {
    "id": "c9bf9e57-1685-4c89-bafb-ff5af830be8a",
    "message_file": "Perso_Rappel_003.json",
    "enabled": false,
    "time": "14:00",
    "recurrence": "ONCE",
    "d
ays": []
  }
]
```

#### Moteur d'évaluation temporel et boucle d'exécution

L'application instancie un **scheduler en arrière-plan** analysant `fixed_schedule.json` à chaque changement de minute (aligné sur `00` secondes).

- **Référence horaire** : l'évaluation repose exclusivement sur l'horloge système locale du serveur hôte Raspberry Pi.
- **Résolution du déclencheur** : à chaque minute, le moteur filtre les règles actives (`enabled: true`) dont le champ `time` correspond exactement à l'heure locale (`HH:mm`).
- **Filtrage calendaire** :
  - Si `recurrence` vaut `ONCE` ou `DAILY`, la règle s'exécute immédiatement.
  - Si `recurrence` vaut `WEEKLY`, le moteur vérifie que l'index du jour courant (`Date.getDay()`, 0 = dimanche) est présent dans `days`.

**Directive d'exécution unique** : pour une règle `recurrence: "ONCE"`, le moteur passe automatiquement `enabled` à `false` dans `fixed_schedule.json` immédiatement après l'émission, qu'elle ait réussi ou échoué.

#### Politique de résilience et de retard (Drop-on-Miss)

Le moteur ne doit effectuer **aucun rattrapage rétroactif**. Si le serveur ou le conteneur subit une extinction, une panne de courant ou un redémarrage durant l'horaire prévu :

- au redémarrage, l'application lit le calendrier mais ne cherche pas à reconstituer les déclenchements manqués dans le passé ;
- toute tâche dont l'heure exacte d'exécution est dépassée est purement ignorée jusqu'à la prochaine occurrence prévue par sa récurrence ;
- seules les minutes futures par rapport à l'heure système courante du Raspberry Pi déclenchent une évaluation.

**Idempotence par minute** : afin d'éviter tout doublon lié à une relance interne, le moteur conserve en mémoire l'horodatage de la dernière minute traitée et ne réévalue jamais une même minute deux fois.

### 3.2 Algorithme de sélection aléatoire sur plage horaire

La planification aléatoire par thème déclenche l'envoi de contenus piochés aléatoirement dans un sous-ensemble de la bibliothèque défini p
ar un ou plusieurs tags. **Seul le contenu est aléatoire ; les heures d'envoi sont déterministes.**

#### Structure centralisée du calendrier thématique

Les règles sont consignées dans un fichier JSON centralisé `random_schedule.json`, hébergé dans le répertoire de données partagé.

| Champ JSON | Type TypeScript | Validation / Contrainte | Rôle fonctionnel |
| --- | --- | --- | --- |
| `id` | `string` | UUID v4 unique. | Clé primaire de la règle. |
| `name` | `string` | Non vide, 100 caractères max. | Libellé affiché dans la GUI. |
| `tags` | `string[]` | Au moins un tag PascalCase valide. | Thème : seuls les messages portant **au moins un** de ces tags sont éligibles. |
| `enabled` | `boolean` | `true` / `false`. | Débraye la règle sans la supprimer. |
| `weekdays` | `object` | Exactement 7 entrées, clés `0` à `6` (0 = dimanche). | Configuration jour par jour. |

Chaque entrée de `weekdays` respecte la structure suivante :

| Champ | Type | Contrainte | Rôle |
| --- | --- | --- | --- |
| `active` | `boolean` | - | Active les envois pour ce jour. |
| `start` | `string` | `HH:mm` 24 h. `start < end` requis si `active`. | Heure fixe du **premier** envoi. |
| `end` | `string` | `HH:mm` 24 h. | Heure de fin de plage ; aucun envoi après `end`. |
| `count` | `number` | Entier de 1 à 20, requis si `active`. **Ignoré (et libre) si `active` vaut `false`.** | Nombre d'envois pour ce jour. |

Pour un jour inactif, les champs `start`, `end` et `count` ne sont pas évalués ; des valeurs neutres (`"00:00"`, `0`) sont tolérées à des fins de lisibilité, sans validation.

Exemple de configuration :

```json
[
  {
    "id": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
    "name": "Citations du soir",
    "tags": ["CitationAuteur", "Motivation"],
    "enabled": true,
    "weekdays": {
      "0": { "active": false, "start": "00:00", "end": "00:00", "count": 0 },
      "1": { "active": true, "start": "18:00", "end": "22:00", "count": 2 },
      "2": { "active": true, "start": "18:00", "end"
: "22:00", "count": 2 },
      "3": { "active": true, "start": "18:00", "end": "22:00", "count": 2 },
      "4": { "active": true, "start": "18:00", "end": "22:00", "count": 2 },
      "5": { "active": true, "start": "18:00", "end": "23:00", "count": 3 },
      "6": { "active": true, "start": "10:00", "end": "20:00", "count": 4 }
    }
  }
]
```

#### Calcul des heures d'envoi (déterministe)

Pour chaque jour actif d'une règle, les `count` heures d'envoi sont **calculées et figées** :

- le premier envoi a lieu exactement à `start` ;
- si `count > 1`, les envois suivants sont répartis à intervalle régulier : intervalle = `(end - start) / (count - 1)`, chaque heure arrondie à la minute entière la plus proche ;
- si `count = 1`, l'envoi unique a lieu à `start` ;
- par construction, aucune heure d'envoi n'excède `end`.

L'application de référence est un envoi à `start` puis, pour l'exemple ci-dessus du samedi (`10:00` à `20:00`, 4 envois) : `10:00`, `13:20`, `16:40`, `20:00`.

#### Anti-redite (tirage sans remise)

Pour chaque règle active, le moteur maintient un historique de tirage `random_history.json` dans le répertoire de données. Le fichier est un tableau JSON d'entrées au format suivant :

| Champ | Type | Rôle |
| --- | --- | --- |
| `rule_id` | `string` | Règle concernée (une entrée par règle). |
| `sent` | `string[]` | Noms de fichiers déjà piochés pour cette règle, ordre chronologique. |

**Purge des références obsolètes** : à chaque évaluation, les noms de fichiers présents dans `sent` qui n'existent plus sur le disque (message supprimé ou renommé) sont retirés du tableau, afin que le pool éligible ne soit jamais faussé par des références mortes.

Comportement du tirage :

1. À chaque déclenchement, le moteur identifie les messages éligibles (portant au moins un tag de la règle), puis **exclut** ceux déjà présents dans `sent`.
2. Il pioche uniformément un message parmi les éligibles non servis et tente l'envoi. Le message est **consommé dès la tentative** :
 son nom de fichier est ajouté à `sent` (écriture immédiate sur disque) que l'envoi ait réussi ou échoué, conformément à la politique sans rattrapage (un envoi raté n'est jamais re-tiré).
3. **Remise à zéro** : si tous les messages éligibles ont déjà été servis, le tableau `sent` est vidé et un nouveau cycle démarre. Le premier tirage du nouveau cycle ne doit pas retomber sur le dernier message envoyé du cycle précédent si le pool comporte plus d'un élément.
4. Si le pool éligible est vide (aucun message ne porte les tags de la règle), l'anomalie est journalisée en `WARN` une seule fois par jour de déclenchement et aucun envoi n'a lieu.

#### Politique de résilience (Drop-on-Miss)

Conformément à la section 3.1, aucun rattrapage rétroactif n'est effectué : un envoi thématique dont l'heure est dépassée au moment du (re)démarrage est ignoré jusqu'au prochain créneau déterministe. L'anti-redite ne consomme un message du pool **qu'après un envoi effectivement tenté**.

## 4. Intégration du service de notification Pushover

### 4.1 Construction du payload REST et formatage HTML

L'application dialogue avec l'API Pushover via une requête **POST** (HTTPS obligatoire, TLS vérifié) vers :

```
https://api.pushover.net/1/messages.json
```

Paramètres transmis :

| Paramètre | Source | Règle |
| --- | --- | --- |
| `token` | Variable d'environnement `PUSHOVER_TOKEN` | Obligatoire. Jamais codé en dur ni exposé dans la GUI. |
| `user` | Variable d'environnement `PUSHOVER_USER` | Obligatoire. Idem. |
| `title` | Champ `title` du message | Limite 250 caractères. |
| `message` | Champ `body` du message | Limite **1024 caractères UTF-8**. |
| `html` | Constante `1` | Toujours actif : le corps est stocké en HTML. |
| `priority` | Réglage global `settings.json` | Valeur par défaut `0`. Voir section 4.3. |
| `sound` | Réglage global `settings.json` | Vide = son par défaut de l'utilisateur. |
| `ttl` | Champ `ttl_seconds` du message | Uniquement si `ephemeral: true`. Ignoré par Pushover
 pour `priority=2`, ce que l'application n'utilise pas. |
| `attachment` / `attachment_base64` | Champ `image_path` | Voir section 4.2. |

**Directive de formatage** : l'application n'applique aucune transformation au corps HTML en dehors de la validation des balises autorisées (`<b>`, `<i>`, `<u>`, `<font color="...">`, `<a href="...">`) lors de la saisie. Toute balise ou attribut non autorisé doit être rejeté côté GUI avant sauvegarde (liste blanche stricte côté serveur également).

**Validation de la réponse** : un envoi est considéré réussi uniquement si la réponse HTTP est `200` **et** que le corps JSON contient `status: 1`. Le champ `request` de la réponse doit être journalisé en `DEBUG` pour tout échange avec le support Pushover.

### 4.2 Traitement des pièces jointes et encodage

Si le champ `image_path` est non nul :

- **Mode principal** : envoi en `multipart/form-data` avec le champ `attachment` portant le binaire, le `Content-Type` (`image/jpeg` ou `image/png`) et le nom de fichier.
- **Mode de repli** : si la bibliothèque HTTP ne supporte pas le multipart, encodage **Base64** via les champs `attachment_base64` et `attachment_type`.
- **Limite stricte** : 5 242 880 octets (5 Mo) contrôlée **avant** l'appel API ; une image dépassant cette taille entraîne le rejet de l'envoi avec journalisation `ERROR` (la validation à l'upload garantissant en pratique la conformité).
- Un message ne comporte jamais plus d'une pièce jointe (contrainte Pushover).
- Une image manquante sur le disque (référence brisée) n'interrompt pas l'envoi : le message part sans pièce jointe et l'anomalie est journalisée en `WARN`.

### 4.3 Réglages globaux de distribution

Un fichier `settings.json` dans le répertoire de données centralise les paramètres de distribution :

| Champ | Type | Défaut | Rôle |
| --- | --- | --- | --- |
| `priority` | `number` | `0` | Priorité Pushover appliquée à tous les envois. Valeurs autorisées : `-2`, `-1`, `0`, `1`. La valeur `2` (emergency) est **inter
dite** pour cette application. |
| `sound` | `string` | `""` | Son de notification. Vide = son par défaut de l'utilisateur Pushover. |

Ces paramètres sont éditables depuis un écran **Réglages** de la GUI et appliqués à l'ensemble des envois (heure fixe et aléatoires), sans override par message.

## 5. Runtime Docker, journalisation et gestion des erreurs

### 5.1 Configuration de l'environnement et conteneurisation

**Dockerfile** (build multi-stage, image finale légère) :

- **Étape de build** : image `node:22-alpine` ; installation des dépendances (`npm ci`), compilation TypeScript (`tsc`), élagage des `devDependencies`.
- **Étape de runtime** : copie du seul artefact compilé ; exécution en utilisateur **non-root** ; `CMD` démarrant le serveur Node.js compilé.

**Variables d'environnement** (fournies via `docker-compose.yml`, section `environment` ou fichier `.env` non versionné) :

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `PORT` | Port d'écoute de la GUI | `80` |
| `PUSHOVER_TOKEN` | Token applicatif Pushover | - (obligatoire) |
| `PUSHOVER_USER` | Clé utilisateur Pushover | - (obligatoire) |
| `LOG_LEVEL` | Niveau de journalisation | `INFO` |

**docker-compose.yml** :

- `restart: always` ;
- montage du volume persistant `./data:/data` (contenant les messages JSON, `images/`, `fixed_schedule.json`, `random_schedule.json`, `random_history.json`, `settings.json`) ;
- publication du port sous la forme `${PORT}:${PORT}` : la variable `PORT` est injectée au conteneur et l'hôte expose le même numéro ;
- `healthcheck` interrogeant une route locale de l'application ;
- image ciblée **multi-architecture** (ARM64 pour Raspberry Pi, avec buildx), taille d'image minimale.

### 5.2 Gestion des niveaux de log et traitement des anomalies

**Journalisation** : moteur de logs structurés (type **pino** ou **winston**), sortie JSON sur `stdout` (collectés par le driver de logs Docker), niveau piloté par `LOG_LEVEL` parmi `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE`.

- `ER
ROR` : échec d'envoi définitif, fichier JSON invalide, volume de données illisible.
- `WARN` : image orpheline, image manquante à l'envoi, quota proche, tag sans message éligible.
- `INFO` : envoi réussi (titre, règle déclenchée, statut), démarrage/arrêt du serveur, rechargement de configuration.
- `DEBUG` / `TRACE` : payload Pushover (hors secrets), identifiant `request` de l'API, décisions du scheduler.

**Traitement des erreurs API Pushover** :

| Cas | Comportement |
| --- | --- |
| HTTP `200` + `status: 1` | Succès, log `INFO`. |
| HTTP `4xx` (hors 429) ou `status: 0` | **Aucun retry** : requête invalide (token, quota, paramètre). Log `ERROR` avec le tableau `errors` de la réponse. |
| HTTP `429` (quota mensuel Pushover dépassé) | Log `WARN`, aucun retry : les envois resteront rejetés par l'API jusqu'à la réinitialisation mensuelle du quota. |
| HTTP `5xx`, timeout, échec réseau | Retry séquentiel du **même** payload, **maximum 3 tentatives**, espacées d'au moins **5 secondes** (exigence Pushover). Échec final : log `ERROR`. |
| Limites de débit | Jamais plus de **2 requêtes HTTP simultanées** vers l'API Pushover ; les envois sont mis en file séquentielle avec réutilisation de connexion (keep-alive). |

**Règle générale** : toute erreur non fatale est journalisée sans interrompre le scheduler ; le conteneur ne doit redémarrer que sur une erreur de démarrage irrécouvrable (volume illisible, configuration absente), la politique `restart: always` assurant la reprise.

## 6. Architecture d'évolutivité et interopérabilité

### 6.1 Modularisation du client de notification

**Directive d'architecture** : l'application doit isoler le service Pushover derrière un **module d'interface abstraite (adapter)**, de manière à permettre l'ajout ultérieur d'autres canaux de notification sans modifier le cœur applicatif.

Contrat imposé :

```typescript
interface NotificationMessage {
  title: string;       // max 250 caractères
  body: string;        // HTML, max 1024 caractères
 UTF-8
  imagePath: string | null;
  ephemeral: boolean;
  ttlSeconds: number | null;
}

interface NotificationResult {
  success: boolean;
  error?: string;
}

interface NotificationChannel {
  /** Envoie une notification via le canal concerné. Doit respecter
      les contraintes de débit, retry et journalisation de la section 5.2. */
  send(message: NotificationMessage): Promise<NotificationResult>;
  readonly name: string;
}
```

- Le moteur de planification et les API de la GUI dépendent **uniquement** de l'interface `NotificationChannel`, jamais de l'implémentation Pushover.
- L'implémentation concrète `PushoverAdapter` encapsule : construction du payload, formatage HTML, gestion des pièces jointes (multipart puis repli Base64), retry et parsing des réponses.
- L'enregistrement des canaux s'effectue au démarrage par **injection de dépendance** ; le canal actif est désigné par la configuration (Pushover par défaut), l'ajout d'un canal futur (ex : ntfy, Gotify) se limitant à une nouvelle classe concrète.
- Toute la configuration propre à un canal (credentials, endpoints) est fournie par variables d'environnement, jamais écrite dans le volume de données.

