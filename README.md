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

## Phase 1 : ce qui fonctionne

| Fonction | Détail |
| --- | --- |
| Carte interactive | Globe 3D ou projection plane, zoom, déplacement, inclinaison |
| Données réelles | 242 pays et territoires, 1 200 villes, lacs et fleuves (Natural Earth 1:50m) |
| Recherche | Pays (nom actuel, d'origine, anglais, code ISO) et villes, sans tenir compte des accents |
| Fiche territoire | Superficie calculée, population, capitale(s), continent, statut, code ISO, nombre de parties |
| Renommer / recolorer | Nuancier, sélecteur libre, code hexadécimal, 4 palettes globales |
| Fusion | `Maj`+clic pour sélectionner, puis **F** ou « Fusionner » : union géométrique réelle, avec aperçu |
| Dissociation | Un territoire créé redonne ses composants tels qu'ils étaient (noms et couleurs compris) |
| Annuler / rétablir | `Ctrl+Z` / `Ctrl+Maj+Z`, 100 étapes, historique visible |
| Sauvegarde | Automatique dans IndexedDB, `Ctrl+S` ; export et import du projet en JSON ; export PNG |

## Architecture

```
src/
  core/   modèle, état des modifications, historique, persistance (sans React ni carte)
  geo/    opérations géométriques pures : fusion, mesures, placement des étiquettes
  map/    intégration MapLibre : style autonome, sources GeoJSON, interactions
  ui/     composants React
scripts/  préparation des données, test de bout en bout
```

Principes :

- **Données d'origine immuables.** `BaseData` est chargé une fois et n'est jamais modifié.
- **Modifications séparées.** `EditState` contient des surcharges (nom, couleur), les territoires
  absorbés et les territoires créés. La carte affichée est calculée : `buildWorld(base, edits)`.
- **Opérations pures.** `merge`, `dissolve` et `restyle` produisent un nouvel `EditState` sans
  toucher à l'ancien. L'historique est donc une simple pile d'états, et les géométries non
  modifiées sont partagées entre les états.
- **Identifiants stables.** Territoires d'origine : code `ADM0_A3`. Territoires créés : `c-…`
  unique, avec la liste de leurs composants d'origine (`baseIds`) et leurs membres directs (pour
  la dissociation).
- **Fusion contrôlée.** Union booléenne (`@turf/union`). On vérifie que la superficie est
  conservée, on mesure la longueur de frontière supprimée, on signale les territoires non
  contigus et les enclaves créées (ex. Andorre après France + Espagne), et on comble les
  micro-trous numériques (< 1 km²).
- **100 % client.** Aucun serveur ni tuile externe : polices et données sont servies par
  l'application. Un backend (PostGIS, partage) pourra s'ajouter sans changer le modèle.

## Données et licences

| Ressource | Source | Licence |
| --- | --- | --- |
| Pays, villes, lacs, fleuves | [Natural Earth](https://www.naturalearthdata.com) 1:50m | Domaine public |
| Polices Noto Sans (glyphes) | [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) | SIL OFL 1.1 (`public/fonts/OFL.txt`) |
| MapLibre GL JS | maplibre.org | BSD-3-Clause |
| Turf.js | turfjs.org | MIT |

Les frontières Natural Earth suivent la convention « de facto » et ne valent pas position
politique. Pour les subdivisions (phase 2), [geoBoundaries](https://www.geoboundaries.org)
(gbOpen) est sous CC BY 4.0 : il faudra afficher l'attribution.

## Feuille de route

- **Phase 2** : division d'un territoire par une ligne dessinée, édition des sommets,
  subdivisions (geoBoundaries ADM1 chargées à la demande par pays), territoires fictifs dessinés
  à main levée, puis lacs, canaux, détroits et îles.
- **Phase 3** : plusieurs scénarios, comparaison avant/après, statistiques, partage, assistant IA.
