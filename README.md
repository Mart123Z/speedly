# Speedly 🏁

**Plateforme de jeux multijoueurs** dans le navigateur : un **grand écran** (PC, tablette, TV) sert
uniquement d'affichage, et chaque joueur utilise **son téléphone comme manette** en scannant un QR code.
Jusqu'à **4 joueurs**. Jeux disponibles : **Car Race** 🏎️ et **Sabres** ⚔️.

## Jouer

1. Ouvre le site sur l'ordinateur / la tablette → **Grand écran**.
2. Chaque joueur scanne le QR code (ou ouvre le site → **Manette** et tape le code à 4 lettres).
3. Au premier lancement, le téléphone crée un **compte** (pseudo + personnage).
4. Sur le menu des jeux, **vise l'écran avec ton téléphone** (comme une Wiimote) ou glisse sur le pavé
   tactile, puis appuie sur **A** pour choisir. **B** = retour, 🎯 = recentrer le pointeur.

### Téléphone toujours en portrait
Sur iPhone, active le **verrouillage de la rotation** : l'interface reste en portrait, et quand un jeu
se joue à l'horizontale (Car Race), la manette **pivote toute seule**. L'inclinaison (volant) est calculée
par rapport à la position de départ, donc elle marche quel que soit le sens dans lequel on tient le téléphone
(bouton 🎯 Recentrer pendant la course).

### Calibrage
Sur la télécommande, **🎯 Calibrer la visée et le volant** : on vise 5 cibles affichées sur le grand écran
(appui sur A à chaque fois), puis on montre au téléphone la position « volant droit » et « tourné à droite ».
Le calibrage apprend tout seul le bon sens et la bonne amplitude, il est enregistré dans le profil.

## ⚔️ Sabres
Duel au sabre sur un ponton : on pousse l'adversaire à l'eau.
- **Duel 1 contre 1** entre deux joueurs ; à 3 ou 4, **le gagnant reste** et le perdant passe son tour.
- **Solo** : défi contre 8 ordinateurs de plus en plus forts, avec 3 vies.
- Téléphone tenu debout comme une poignée : un **coup** avec le téléphone = une attaque (ou glisser le doigt).
  **PARER** (maintenir) + lame tenue **en travers** du coup adverse = parade, l'attaquant est déséquilibré.
- 3 arènes, manches gagnantes réglables. Clavier : flèches = coups, K = parer.

## Ajouter un jeu
Le catalogue est dans `js/games/index.js`, chaque jeu a son dossier dans `js/games/<id>/`.

### Écran partagé
| Joueurs | Disposition |
|---|---|
| 1 | plein écran, carte sur le côté |
| 2 | côte à côte, carte au milieu en bas |
| 3 | 3 quarts d'écran, la carte + le classement occupent le 4e quart |
| 4 | 4 quarts, carte au centre |

### Contenu
- **12 pilotes** (léger / moyen / lourd) et **7 véhicules** (karts, motos, buggy, monster…), parties **mélangées** ou réservées aux karts / aux motos.
- **7 circuits** : Prairie Pétillante, Canyon Doré, Sommet Givré, Néon City, Volcan Ardent, Plage Tropicale, Station Orbitale (gravité réduite).
- **Tremplins** (appuie sur DÉRAPE en l'air pour une figure = turbo à l'atterrissage), **obstacles** qui traversent la piste (moutons, rochers, crabes, drones…).
- **Événements aléatoires** : pluie de pièces, festival d'objets, brouillard, vent arrière, apesanteur, turbo pour tous, chutes d'objets à éviter (éruption, éboulement, avalanche…).
- Modes **Course** et **Grand Prix** (4 courses, points cumulés, podium).
- Dérapage avec mini-turbos (bleu → orange → violet), départ canon, plaques de boost, pièces.
- Objets : Turbo, Triple Turbo, Peau de banane, Boule de neige, Fusée chercheuse, Bouclier, Super Nova, Orage, Aimant.
- Adversaires ordinateur (8 pilotes au total), 3 difficultés.

### Progression (sur le téléphone)
XP et niveaux, pièces, statistiques (victoires, podiums, km parcourus…), meilleurs temps par circuit,
historique, 13 badges, et un **garage** pour débloquer pilotes et véhicules (par niveau ou avec les pièces).
Le compte est enregistré sur le téléphone ; un **code de sauvegarde** permet de le transférer sur un autre appareil.

### Manette
Direction au choix : glisser, boutons ◀ ▶, ou inclinaison du téléphone. Accélération automatique en option
(pratique pour les enfants), vibrations (Android).

### Aussi au clavier / à la manette
Sur l'écran, « ⌨️ Joueur clavier » ajoute un joueur local (Flèches + K/L, ou ZQSD/WASD + Maj/E). Entrée = valider, Retour arrière = revenir.
Les manettes USB/Bluetooth (Gamepad) sont détectées automatiquement. `Échap` = pause.

## Installer comme appli (PWA)
- **iPhone** : dans Safari → Partager → « Sur l'écran d'accueil ».
- **Android** : menu ⋮ → « Installer l'application ».

## Mise en ligne (GitHub Pages)
Settings → Pages → *Deploy from a branch* → `main` / `(root)`. Le site sera sur
`https://<utilisateur>.github.io/speedly/`. Tout est statique, aucun serveur à installer.

## Technique
- HTML/CSS/JS sans build. Rendu 3D avec [three.js](https://threejs.org) (dans `vendor/`).
- Connexion téléphone ↔ écran en **WebRTC pair-à-pair** via [PeerJS](https://peerjs.com) : le serveur public gratuit de PeerJS
  sert uniquement à la mise en relation. Il faut donc une connexion Internet ; sur certains réseaux très
  filtrés (Wi-Fi d'entreprise, 4G de certains opérateurs) la connexion directe peut échouer.
- `js/games/carrace/` : circuits, modèles, physique, IA. `js/ecran.js` : grand écran (plateforme + Car Race). `js/manette.js` : télécommande, manette + compte.
