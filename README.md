# GeoForge — le bac à sable géographique

Explorer le monde tel qu'il est, l'imaginer autrement et concrétiser ses idées sur une carte.

## Démarrer

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # tests des opérations géographiques (données réelles)
npm run build      # build de production dans dist/
```

Les données préparées sont déjà dans `public/data/`. Pour les régénérer depuis Natural Earth :
`npm run prepare-data`.

## Ce qui fonctionne

L'application travaille à trois **niveaux**, choisis en haut de la boîte à outils (ou touches
`1`, `2`, `3`) : **Pays**, **Subdivisions** et **Eau**. Chaque niveau a ses outils ; chaque
opération affiche un aperçu sur la carte et un bilan chiffré avant validation.

### Pays et territoires

| Outil | Détail |
| --- | --- |
| Fiche territoire | Superficie géodésique, population (≈ estimée au prorata des surfaces après modification), capitale(s), continent, statut, ISO, parties, territoires d'origine |
| Renommer / recolorer | Nuancier, sélecteur libre, code hexadécimal, 4 palettes globales |
| Fusionner (`F`) | Union géométrique réelle ; frontières supprimées mesurées, enclaves et discontinuités signalées |
| Dissocier | Une fusion redonne ses composants, noms et couleurs compris |
| Couper | Ligne tracée à travers le territoire : deux territoires, la plus grande partie garde l'identité |
| Zone | Polygone dessiné : **nouveau territoire** (sécession), **annexion** par un territoire au choix (avec ou sans la mer), **nouvelle terre**, **submersion** |
| Île | Terre nouvelle en mer ou contre une côte (polder) |
| Détroit | Bande de mer de largeur réglable (1–150 km) percée le long d'un tracé |
| Contours | Édition sommet par sommet : déplacer, insérer (point blanc), supprimer (clic droit) ; les voisins et les subdivisions qui partagent le sommet suivent |

### Subdivisions (4 596 unités de premier niveau, 251 pays)

Chargées à la demande, par pays, quand on zoome ou qu'on clique un pays.

| Outil | Détail |
| --- | --- |
| Fiche | Type (département, État, province…), région, pays d'origine, territoire d'appartenance actuel, code |
| Fusionner / Dissocier | Suppression de limites internes, réversible |
| Couper | Nouvelle limite tracée à travers une subdivision |
| Étendre | Déplacer une limite interne : la subdivision absorbe la zone dessinée |
| Indépendance | La subdivision devient un territoire ; le pays d'origine perd exactement cette surface |
| Rattacher | La subdivision rejoint un autre territoire, choisi d'un clic sur la carte |
| Régions | Regroupe les subdivisions d'un pays par région (départements → régions, 44 pays) |

### Eau

| Outil | Détail |
| --- | --- |
| Lac | Polygone dessiné |
| Rivière, canal | Lignes aimantées aux lacs et cours d'eau existants |
| Agrandir / assécher | Union ou différence avec une zone dessinée |
| Relier des lacs | Union simple, ou inondation de l'espace entre eux (enveloppe convexe) : ex. Michigan + Huron |
| Contours, renommer, supprimer | Sur les lacs, rivières et canaux d'origine comme créés |

### Commun

| Fonction | Détail |
| --- | --- |
| Tracé | Clic par point, double-clic / `Entrée` / clic sur le premier point pour terminer, `Retour arrière` retire un point, mode main levée, `Échap` annule |
| Annuler / rétablir | `Ctrl+Z` / `Ctrl+Maj+Z`, 100 étapes, historique visible ; la sélection suit les éléments modifiés |
| Sauvegarde | Automatique dans IndexedDB, `Ctrl+S` ; export / import JSON (les projets de la phase 1 sont migrés) ; export PNG |

## Architecture

```
src/
  geo/    géométrie pure : booléens (polyclip-ts), coupe par ligne, tampon, enveloppe,
          sommets partagés, mesures géodésiques
  core/   modèle et opérations (territoires, subdivisions, eau), migration, historique,
          persistance — sans React ni carte
  map/    MapLibre : style autonome, outil de tracé, éditeur de sommets
  ui/     composants React : niveaux et outils, dialogues d'opération, inspecteurs
scripts/  préparation des données, tests de bout en bout (Playwright)
```

Principes :

- **Données d'origine immuables.** `BaseData` est chargé une fois et n'est jamais modifié.
- **Modifications séparées.** `EditState` contient, pour chaque couche (territoires,
  subdivisions, eau) : surcharges de nom ou de couleur, éléments d'origine masqués et éléments
  créés. Ce qui est affiché est calculé : `buildWorld`, `buildUnits`, `buildWater`.
- **Opérations pures, planifiées.** Chaque opération calcule un *plan* (état résultant, aperçu,
  bilan, avertissements) sans rien modifier ; valider le plan l'ajoute à l'historique, qui est
  une simple pile d'états partageant les géométries inchangées.
- **Topologie exacte.** Les pays sont reconstruits à partir de leurs subdivisions
  (`topojson.merge`) : frontières nationales et limites internes partagent exactement les mêmes
  sommets. C'est ce qui permet de détacher une subdivision ou de déplacer un sommet frontalier
  sans créer de trous ni de chevauchements.
- **Identité et population.** Un territoire retouché garde son identité (`primary`) ; chaque
  territoire porte la part de superficie de chaque territoire d'origine qu'il contient
  (`shares`), ce qui permet d'estimer sa population après n'importe quelle modification.
- **Identifiants stables.** Pays : code `ADM0_A3` ; subdivisions : `adm1_code` Natural Earth ;
  éléments créés : identifiants uniques préfixés (`c-`, `u-`, `w-`).
- **100 % client.** Aucun serveur ni tuile externe : polices et données sont servies par
  l'application. Un backend (PostGIS, partage) pourra s'ajouter sans changer le modèle.

### Préparation des données

`npm run prepare-data` télécharge Natural Earth (cache dans `data-src/`, ignoré par Git), puis :
topologie unique des subdivisions 1:10m, simplification (10 % des sommets conservés, petites
entités protégées), reconstruction des pays par fusion topologique, résolution des quelques
chevauchements de la source (Chypre du Nord, Bir Tawil, Macao), un fichier de subdivisions par
pays (`public/data/adm1/`), lacs, fleuves et villes 1:50m.

## Données et licences

| Ressource | Source | Licence |
| --- | --- | --- |
| Pays et subdivisions | [Natural Earth](https://www.naturalearthdata.com) 1:10m (admin-0, admin-1) | Domaine public |
| Villes, lacs, fleuves | Natural Earth 1:50m | Domaine public |
| Polices Noto Sans (glyphes) | [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) | SIL OFL 1.1 (`public/fonts/OFL.txt`) |
| MapLibre GL JS | maplibre.org | BSD-3-Clause |
| polyclip-ts | github.com/luizbarboza/polyclip-ts | MIT |
| @turf/area, polylabel | turfjs.org, mapbox/polylabel | MIT, ISC |
| topojson (préparation uniquement) | github.com/topojson | ISC |

Les frontières Natural Earth suivent la convention « de facto » et ne valent pas position
politique. Les subdivisions Natural Earth ont été préférées à geoBoundaries : même source que
les pays, donc limites cohérentes, et domaine public (geoBoundaries gbOpen est sous CC BY 4.0
et ses limites ne coïncident pas exactement avec les frontières Natural Earth).

## Tests

```bash
npm test                         # 34 tests des opérations sur les données réelles
npm run dev                      # puis, dans un autre terminal :
npm run e2e                      # parcours complets dans Chromium (Playwright) :
                                 #   phase 1 (recherche, fusion, annulation, persistance)
                                 #   phase 2 (coupe, zones, île, détroit, subdivisions, eau, sommets)
```

## Feuille de route

- **Phase 3** : plusieurs scénarios et comparaison avant/après, statistiques, export
  (GeoJSON, image haute définition), partage, assistant IA.
- Pistes : subdivisions de second niveau, édition des sommets des rivières, accrochage du tracé
  aux frontières existantes, population par subdivision.
