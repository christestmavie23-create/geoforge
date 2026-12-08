#!/usr/bin/env node
/**
 * Prépare les données géographiques de base de GeoForge à partir de Natural Earth.
 *
 *  - Source : Natural Earth 1:50m (https://www.naturalearthdata.com), domaine public.
 *  - Téléchargement : dépôt officiel nvkelso/natural-earth-vector (GeoJSON).
 *  - Traitements : sélection des propriétés utiles, arrondi des coordonnées à 4 décimales
 *    (~11 m, largement sous la précision du 1:50m), suppression des points dupliqués.
 *    L'arrondi est déterministe : les frontières partagées restent identiques entre voisins,
 *    ce qui garantit des fusions géométriques propres.
 *
 * Usage : npm run prepare-data   (les fichiers bruts sont mis en cache dans data-src/)
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'data-src')
const OUT = join(ROOT, 'public', 'data')
const BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson'
const FILES = [
  'ne_50m_admin_0_countries',
  'ne_50m_populated_places_simple',
  'ne_50m_lakes',
  'ne_50m_rivers_lake_centerlines',
]
const PRECISION = 1e4

async function exists(p) {
  try { await access(p); return true } catch { return false }
}

async function load(name) {
  const path = join(SRC, `${name}.geojson`)
  if (!(await exists(path))) {
    console.log(`↓ ${name}`)
    const res = await fetch(`${BASE}/${name}.geojson`)
    if (!res.ok) throw new Error(`Téléchargement impossible (${res.status}) : ${name}`)
    await writeFile(path, Buffer.from(await res.arrayBuffer()))
  }
  return JSON.parse(await readFile(path, 'utf8'))
}

const r = (n) => Math.round(n * PRECISION) / PRECISION

function roundLine(coords) {
  const out = []
  for (const [x, y] of coords) {
    const p = [r(x), r(y)]
    const last = out[out.length - 1]
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p)
  }
  return out
}

function roundRing(ring) {
  const out = roundLine(ring)
  if (out.length < 4) return null
  const a = out[0], b = out[out.length - 1]
  if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]])
  return out
}

function roundPolygon(poly) {
  const rings = []
  for (let i = 0; i < poly.length; i++) {
    const ring = roundRing(poly[i])
    if (!ring) {
      if (i === 0) return null // anneau extérieur dégénéré → polygone supprimé
      continue
    }
    rings.push(ring)
  }
  return rings
}

function roundGeometry(g) {
  switch (g.type) {
    case 'Polygon': {
      const p = roundPolygon(g.coordinates)
      return p ? { type: 'Polygon', coordinates: p } : null
    }
    case 'MultiPolygon': {
      const ps = g.coordinates.map(roundPolygon).filter(Boolean)
      if (!ps.length) return null
      return ps.length === 1 ? { type: 'Polygon', coordinates: ps[0] } : { type: 'MultiPolygon', coordinates: ps }
    }
    case 'LineString': {
      const l = roundLine(g.coordinates)
      return l.length >= 2 ? { type: 'LineString', coordinates: l } : null
    }
    case 'MultiLineString': {
      const ls = g.coordinates.map(roundLine).filter((l) => l.length >= 2)
      return ls.length ? { type: 'MultiLineString', coordinates: ls } : null
    }
    case 'Point':
      return { type: 'Point', coordinates: [r(g.coordinates[0]), r(g.coordinates[1])] }
    default:
      throw new Error(`Type de géométrie inattendu : ${g.type}`)
  }
}

const clean = (v) => (v === null || v === undefined || v === -99 || v === '-99' ? undefined : v)

function fc(features) {
  return { type: 'FeatureCollection', features }
}

async function write(name, data) {
  const json = JSON.stringify(data)
  await writeFile(join(OUT, name), json)
  console.log(`✓ ${name} (${(json.length / 1024).toFixed(0)} Ko)`)
}

async function main() {
  await mkdir(SRC, { recursive: true })
  await mkdir(OUT, { recursive: true })
  const [countries, places, lakes, rivers] = await Promise.all(FILES.map(load))

  // --- Pays et territoires -------------------------------------------------
  const seen = new Set()
  const countryFeatures = []
  for (const f of countries.features) {
    const p = f.properties
    const id = p.ADM0_A3
    if (seen.has(id)) throw new Error(`Identifiant dupliqué : ${id}`)
    seen.add(id)
    const geometry = roundGeometry(f.geometry)
    if (!geometry) continue
    countryFeatures.push({
      type: 'Feature',
      properties: {
        id,
        name: p.NAME_FR || p.NAME,
        name_en: p.NAME_EN || p.NAME,
        formal: clean(p.FORMAL_FR) || clean(p.FORMAL_EN),
        iso_a2: clean(p.ISO_A2_EH),
        iso_a3: clean(p.ISO_A3_EH),
        kind: p.TYPE,
        sovereign: p.SOVEREIGNT,
        sov_a3: p.SOV_A3,
        continent: p.CONTINENT,
        subregion: p.SUBREGION,
        pop: clean(p.POP_EST),
        pop_year: clean(p.POP_YEAR),
        gdp_md: clean(p.GDP_MD),
        color: p.MAPCOLOR9,
        wikidata: clean(p.WIKIDATAID),
      },
      geometry,
    })
  }
  await write('countries.geojson', fc(countryFeatures))

  // --- Villes (recherche + capitales) -------------------------------------
  const cityFeatures = places.features
    .filter((f) => f.properties.featurecla !== 'Scientific station' && f.properties.featurecla !== 'Historic place')
    .map((f) => {
      const p = f.properties
      return {
        type: 'Feature',
        properties: {
          name: p.name,
          country: p.adm0_a3,
          capital: p.adm0cap === 1 ? 1 : 0,
          pop: clean(p.pop_max),
          rank: p.scalerank,
        },
        geometry: roundGeometry({ type: 'Point', coordinates: [p.longitude, p.latitude] }),
      }
    })
  await write('cities.geojson', fc(cityFeatures))

  // --- Hydrographie (affichage, phase 1) ----------------------------------
  await write(
    'lakes.geojson',
    fc(
      lakes.features
        .map((f) => ({
          type: 'Feature',
          properties: { name: f.properties.name_fr || f.properties.name, rank: f.properties.scalerank },
          geometry: roundGeometry(f.geometry),
        }))
        .filter((f) => f.geometry),
    ),
  )
  await write(
    'rivers.geojson',
    fc(
      rivers.features
        .map((f) => ({
          type: 'Feature',
          properties: { name: f.properties.name, rank: f.properties.scalerank },
          geometry: roundGeometry(f.geometry),
        }))
        .filter((f) => f.geometry),
    ),
  )

  const version = (await fetch('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/VERSION')
    .then((r) => (r.ok ? r.text() : 'inconnue'))
    .catch(() => 'inconnue')).trim()
  await write('meta.json', {
    dataset: 'natural-earth-50m',
    version,
    generated: new Date().toISOString().slice(0, 10),
    license: 'Natural Earth — domaine public (https://www.naturalearthdata.com/about/terms-of-use/)',
  })
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
