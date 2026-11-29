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
| Architecture | Canal de notification abstrait (`NotificationChannel`), Pushover isolé derrière un adapter pour permettre d'autres canaux plus tard (ntfy, Gotify...)

## Organisation du dépôt

- [`SPECIFICATIONS.md`](./SPECIFICATIONS.md) : cahier des charges complet, rédigé comme prompt normatif à destination d'une IA générative chargée de produire le code.

## État du projet

Spécification terminée et validée. Le développement de l'application (sections 1 à 6 de la spécification) est la prochaine étape.

## Licence

Usage strictement personnel. Aucune licence open source accordée pour l'instant.
