#!/usr/bin/env node
/**
 * Prépare les données géographiques de base de GeoForge à partir de Natural Earth
 * (https://www.naturalearthdata.com, domaine public).
 *
 * Principe : les pays ne sont PAS lus tels quels. On construit une topologie unique à partir
 * des subdivisions administratives 1:10m (admin-1), on la simplifie (Visvalingam sphérique,
 * en préservant la topologie), puis :
 *   - chaque pays = fusion topologique de ses subdivisions ;
 *   - chaque subdivision est écrite dans un fichier par pays, chargé à la demande.
 * Pays et subdivisions partagent donc exactement les mêmes sommets le long de leurs limites :
 * détacher une région, la rattacher à un voisin ou fusionner des pays ne crée ni trou ni
 * chevauchement.
 *
 * Usage : npm run prepare-data   (les fichiers bruts sont mis en cache dans data-src/)
 */
import { mkdir, readFile, writeFile, access, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { topology } from 'topojson-server'
import { presimplify, simplify, quantile, sphericalTriangleArea } from 'topojson-simplify'
import { merge, feature } from 'topojson-client'
import turfArea from '@turf/area'
import * as polyclip from 'polyclip-ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'data-src')
const OUT = join(ROOT, 'public', 'data')
const BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson'
const FILES = [
  'ne_10m_admin_1_states_provinces',
  'ne_10m_admin_0_countries',
  'ne_50m_populated_places_simple',
  'ne_50m_lakes',
  'ne_50m_rivers_lake_centerlines',
]
/** Quantification de la topologie : 1e6 pas sur l'étendue du monde (~40 m). */
const QUANTIZATION = 1e6
/** Part des sommets conservés par la simplification. */
const KEEP = 0.1
/** Les entités plus petites que ce seuil (km²) gardent tous leurs sommets (Vatican, Monaco…). */
const PROTECT_KM2 = 300
const PRECISION = 1e4

const exists = (p) => access(p).then(() => true, () => false)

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

/* --- Arrondi déterministe (les sommets partagés restent identiques) -------- */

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
  return out.length < 4 ? null : out
}

function roundPolygon(poly) {
  const rings = []
  for (let i = 0; i < poly.length; i++) {
    const ring = roundRing(poly[i])
    if (!ring) {
      if (i === 0) return null
      continue
    }
    rings.push(ring)
  }
  return rings
}

function roundGeometry(g) {
  if (!g) return null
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
      if (!ls.length) return null
      return ls.length === 1 ? { type: 'LineString', coordinates: ls[0] } : { type: 'MultiLineString', coordinates: ls }
    }
    case 'Point':
      return { type: 'Point', coordinates: [r(g.coordinates[0]), r(g.coordinates[1])] }
    default:
      throw new Error(`Type de géométrie inattendu : ${g.type}`)
  }
}

const clean = (v) => (v === null || v === undefined || v === -99 || v === '-99' || v === '' ? undefined : v)
const fc = (features) => ({ type: 'FeatureCollection', features })
const area = (g) => (g ? turfArea(g) / 1e6 : 0)

async function write(name, data, quiet = false) {
  const json = JSON.stringify(data)
  await writeFile(join(OUT, name), json)
  if (!quiet) console.log(`✓ ${name} (${(json.length / 1024).toFixed(0)} Ko)`)
  return json.length
}

/** Met un poids infini sur tous les sommets des arcs utilisés par une géométrie. */
function protect(topo, geom) {
  const visit = (a) => {
    if (Array.isArray(a)) return a.forEach(visit)
    const arc = topo.arcs[a < 0 ? ~a : a]
    for (const p of arc) p[2] = Infinity
  }
  visit(geom.arcs)
}

const polys = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
function bboxOf(g) {
  const b = [Infinity, Infinity, -Infinity, -Infinity]
  for (const p of polys(g))
    for (const [x, y] of p[0]) {
      if (x < b[0]) b[0] = x
      if (y < b[1]) b[1] = y
      if (x > b[2]) b[2] = x
      if (y > b[3]) b[3] = y
    }
  return b
}
const overlaps = (a, b) => !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1])
const fromPolys = (ps) => (ps.length === 0 ? null : ps.length === 1 ? { type: 'Polygon', coordinates: ps[0] } : { type: 'MultiPolygon', coordinates: ps })

/**
 * Certaines entités se recouvrent dans Natural Earth (zone tampon de Chypre et Bir Tawil,
 * définies seulement au niveau pays ; Macao qui déborde sur le Guangdong). On garantit une
 * partition stricte : une entité « pays seul » largement recouverte est retirée, sinon le
 * plus petit territoire est soustrait du plus grand (et de ses subdivisions).
 */
function resolveOverlaps(countries, unitFiles, extraIds) {
  const t = Date.now()
  const items = countries.map((f) => ({ f, b: bboxOf(f.geometry) }))
  const drop = new Set()
  let fixed = 0
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const A = items[i], B = items[j]
      if (drop.has(A.f) || drop.has(B.f) || !overlaps(A.b, B.b)) continue
      const inter = polyclip.intersection(polys(A.f.geometry), polys(B.f.geometry))
      const ia = inter.length ? area(fromPolys(inter)) : 0
      if (ia < 0.05) continue
      const [big, small] = area(A.f.geometry) >= area(B.f.geometry) ? [A, B] : [B, A]
      if (extraIds.has(small.f.properties.id) && ia > 0.5 * area(small.f.geometry)) {
        drop.add(small.f)
        console.log(`  chevauchement ${big.f.properties.id}/${small.f.properties.id} (${ia.toFixed(1)} km²) : ${small.f.properties.id} retiré`)
        continue
      }
      const cut = polys(small.f.geometry)
      big.f.geometry = roundGeometry(fromPolys(polyclip.difference(polys(big.f.geometry), cut)))
      big.b = bboxOf(big.f.geometry)
      const file = unitFiles[big.f.properties.id]
      if (file)
        for (const u of file.units.features) {
          if (!overlaps(bboxOf(u.geometry), small.b)) continue
          u.geometry = roundGeometry(fromPolys(polyclip.difference(polys(u.geometry), cut))) ?? u.geometry
        }
      fixed++
      console.log(`  chevauchement ${big.f.properties.id}/${small.f.properties.id} (${ia.toFixed(1)} km²) : soustrait de ${big.f.properties.id}`)
    }
  for (let i = countries.length - 1; i >= 0; i--) if (drop.has(countries[i])) countries.splice(i, 1)
  console.log(`chevauchements : ${drop.size} entité(s) retirée(s), ${fixed} corrigé(s) (${((Date.now() - t) / 1000).toFixed(0)} s)`)
}

async function main() {
  await mkdir(SRC, { recursive: true })
  await rm(join(OUT, 'adm1'), { recursive: true, force: true })
  await mkdir(join(OUT, 'adm1'), { recursive: true })
  const [adm1, adm0, places, lakes, rivers] = await Promise.all(FILES.map(load))

  // --- 1. Topologie commune ------------------------------------------------
  const unitCountries = new Set(adm1.features.map((f) => f.properties.adm0_a3))
  const extra = adm0.features.filter((f) => !unitCountries.has(f.properties.ADM0_A3))
  const objects = {
    units: fc(
      adm1.features.map((f) => ({
        type: 'Feature',
        properties: { c: f.properties.adm0_a3, i: f.properties.adm1_code, a: area(f.geometry) },
        geometry: f.geometry,
      })),
    ),
    extra: fc(
      extra.map((f) => ({ type: 'Feature', properties: { c: f.properties.ADM0_A3, a: area(f.geometry) }, geometry: f.geometry })),
    ),
  }
  let t = Date.now()
  const topo0 = topology(objects, QUANTIZATION)
  const topo = presimplify(topo0, sphericalTriangleArea)

  // Les petites entités (et tous les pays minuscules) conservent leur tracé complet.
  const countryArea = {}
  for (const f of adm0.features) countryArea[f.properties.ADM0_A3] = area(f.geometry)
  let protectedCount = 0
  for (const obj of [topo.objects.units, topo.objects.extra]) {
    for (const g of obj.geometries) {
      if (g.properties.a < PROTECT_KM2 || (countryArea[g.properties.c] ?? 0) < 2000) {
        protect(topo, g)
        protectedCount++
      }
    }
  }
  const simp = simplify(topo, quantile(topo, KEEP))
  console.log(`topologie : ${simp.arcs.length} arcs, ${protectedCount} entités protégées (${Date.now() - t} ms)`)

  // --- 2. Pays = fusion topologique des subdivisions ----------------------
  const geomsByCountry = {}
  for (const obj of [simp.objects.units, simp.objects.extra])
    for (const g of obj.geometries) (geomsByCountry[g.properties.c] ??= []).push(g)

  const countryFeatures = []
  const adm1Index = {}
  const drift = []
  for (const f of adm0.features) {
    const p = f.properties
    const id = p.ADM0_A3
    const parts = geomsByCountry[id]
    if (!parts) throw new Error(`Aucune géométrie pour ${id}`)
    const geometry = roundGeometry(merge(simp, parts))
    if (!geometry) {
      console.warn(`! ${id} (${p.NAME}) disparaît à la simplification`)
      continue
    }
    const a = area(geometry)
    const ref = countryArea[id]
    if (ref > 1000 && Math.abs(a - ref) / ref > 0.02) drift.push(`${id} ${((a / ref - 1) * 100).toFixed(1)} %`)
    countryFeatures.push({
      type: 'Feature',
      properties: {
        id,
        name: clean(p.NAME_FR) || p.NAME,
        name_en: clean(p.NAME_EN) || p.NAME,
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
  if (drift.length) console.log(`écarts de superficie > 2 % : ${drift.join(', ')}`)

  // --- 3. Subdivisions ------------------------------------------------------
  const propsByCode = new Map(adm1.features.map((f) => [f.properties.adm1_code, f.properties]))
  const unitFiles = {}
  for (const [country, geoms] of Object.entries(geomsByCountry)) {
    const unitGeoms = geoms.filter((g) => g.properties.i)
    if (!unitGeoms.length) continue
    const units = []
    for (const g of unitGeoms) {
      const geometry = roundGeometry(feature(simp, g).geometry)
      if (!geometry) continue
      const p = propsByCode.get(g.properties.i)
      units.push({
        type: 'Feature',
        properties: {
          id: p.adm1_code,
          name: clean(p.name_fr) || clean(p.name) || p.adm1_code,
          local: clean(p.name_local) !== clean(p.name) ? clean(p.name_local) : undefined,
          type: clean(p.type),
          type_en: clean(p.type_en),
          region: clean(p.region),
          iso: clean(p.iso_3166_2),
          wikidata: clean(p.wikidataid),
        },
        geometry,
      })
    }
    // Niveau intermédiaire « régions » quand le champ est significatif (départements → régions…)
    const groups = {}
    for (const g of unitGeoms) {
      const reg = clean(propsByCode.get(g.properties.i).region)
      if (reg) (groups[reg] ??= []).push(g)
    }
    const nGroups = Object.keys(groups).length
    let regions = null
    if (nGroups > 1 && nGroups < unitGeoms.length) {
      regions = fc(
        Object.entries(groups)
          .map(([name, gs]) => ({
            type: 'Feature',
            properties: { name, units: gs.map((g) => g.properties.i) },
            geometry: roundGeometry(merge(simp, gs)),
          }))
          .filter((f) => f.geometry),
      )
    }
    unitFiles[country] = { country, units: fc(units), regions }
  }

  // --- 4. Chevauchements hérités des sources --------------------------------
  resolveOverlaps(countryFeatures, unitFiles, new Set(extra.map((f) => f.properties.ADM0_A3)))

  await write('countries.geojson', fc(countryFeatures))
  let adm1Bytes = 0
  for (const [country, file] of Object.entries(unitFiles)) {
    adm1Bytes += await write(`adm1/${country}.json`, file, true)
    adm1Index[country] = { units: file.units.features.length, regions: file.regions ? file.regions.features.length : 0 }
  }
  console.log(`✓ adm1/*.json : ${Object.keys(adm1Index).length} pays, ${(adm1Bytes / 1024 / 1024).toFixed(1)} Mo au total`)

  // --- 4. Villes ------------------------------------------------------------
  const cityFeatures = places.features
    .filter((f) => f.properties.featurecla !== 'Scientific station' && f.properties.featurecla !== 'Historic place')
    .map((f) => {
      const p = f.properties
      return {
        type: 'Feature',
        properties: { name: p.name, country: p.adm0_a3, capital: p.adm0cap === 1 ? 1 : 0, pop: clean(p.pop_max), rank: p.scalerank },
        geometry: roundGeometry({ type: 'Point', coordinates: [p.longitude, p.latitude] }),
      }
    })
  await write('cities.geojson', fc(cityFeatures))

  // --- 5. Hydrographie (identifiants stables pour l'édition) ---------------
  await write(
    'lakes.geojson',
    fc(
      lakes.features
        .map((f, i) => ({
          type: 'Feature',
          properties: { id: `lake-${i}`, name: clean(f.properties.name_fr) || clean(f.properties.name) || 'Lac sans nom', rank: f.properties.scalerank },
          geometry: roundGeometry(f.geometry),
        }))
        .filter((f) => f.geometry),
    ),
  )
  await write(
    'rivers.geojson',
    fc(
      rivers.features
        .map((f, i) => ({
          type: 'Feature',
          properties: { id: `river-${i}`, name: clean(f.properties.name) || 'Cours d’eau sans nom', rank: f.properties.scalerank },
          geometry: roundGeometry(f.geometry),
        }))
        .filter((f) => f.geometry),
    ),
  )

  const version = (
    await fetch('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/VERSION')
      .then((res) => (res.ok ? res.text() : 'inconnue'))
      .catch(() => 'inconnue')
  ).trim()
  await write('meta.json', {
    dataset: 'natural-earth-10m-topo',
    version,
    generated: new Date().toISOString().slice(0, 10),
    simplification: { keep: KEEP, quantization: QUANTIZATION, protectKm2: PROTECT_KM2 },
    license: 'Natural Earth — domaine public (https://www.naturalearthdata.com/about/terms-of-use/)',
    adm1: adm1Index,
  })
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
