# notifications-app

Application personnelle d'envoi de notifications push via **Pushover**, déployée sur un **Raspberry Pi** dans un conteneur **Docker**, avec une interface web locale pour créer les messages et planifier les envois.

## Objectif

Fabriquer, depuis une interface graphique accessible sur le réseau local, des notifications (titre, texte enrichi HTML, image optionnelle, tags) et les distribuer automatiquement sur un smartphone :

- à une **heure fixe** (envoi unique, quotidien ou hebdomadaire) ;
- ou par **tirage aléatoire** de contenus sur un thème (tags), à heures déterministes réparties sur une plage horaire configurable jour par jour.

## Caractéristiques principales

| Domaine | Choix |
| --- | --- |
| Stack | Node.js 22 + TypeScript |
| Runtime | Docker / Docker Compose, `restart: always`, image ARM64 légère (alpine) |
| GUI | Web, responsive, accessible en LAN (DNS local via PiHole), port configurables via `PORT` |
| Stockage | Fichiers JSON individuels par message (`Tag1_Tag2_SeqNum.json`) + dossier `images/`, volume persistant `/data` |
| Notifications | API REST Pushover : HTML (`html=1`), pièces jointes (multipart, repli Base64), TTL pour les messages éphémères |
| Résilience | Aucun rattrapage rétroactif (Drop-on-Miss) : un envoi manqué n'est jamais renvoyé en retard |
| Architecture | Canal de notification abstrait (`NotificationChannel`), Pushover isolé derrière un adapter |

## Organisation du dépôt

- [`SPECIFICATIONS.md`](./SPECIFICATIONS.md) : cahier des charges complet.
- [`src/`](./src) : code source TypeScript (serveur, stockage, scheduler, adapter Pushover, GUI statique).
- [`Dockerfile`](./Dockerfile) / [`docker-compose.yml`](./docker-compose.yml) : conteneurisation prête à l'emploi.

## Démarrage rapide

```bash
cp .env.example .env   # renseigner PUSHOVER_TOKEN et PUSHOVER_USER
docker compose up -d --build
```

L'interface est accessible sur `http://<ip-du-pi>:${PORT}` (défaut 80).

## Développement local

```bash
npm ci
npm run build
npm test        # tests unitaires (node:test)
npm start       # lance le serveur (nécessite PUSHOVER_TOKEN/PUSHOVER_USER et DATA_DIR)
```

## Licence

Usage strictement personnel.
