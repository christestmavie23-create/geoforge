import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { toBaseData } from './loadBase'
import { parseCountryUnits } from './adm1'
import { buildUnits, buildWater, buildWorld, populationOf, territoryAt } from './world'
import { EMPTY_EDITS, type CountryUnits, type EditState, type Territory, type Unit } from './types'
import { merge, previewMerge } from './edits'
import { planSplit, planStrait, planZone, splitGeometry, type ZoneContext } from './reshape'
import { planVertexEdit } from './vertexOps'
import { dissolveUnit, groupRegions, mergeUnits, planAttachUnit, planDetachUnit, planSplitUnit, planUnitZone } from './unitOps'
import { createLake, createLine, deleteWater, mergeLakes, reshapeLake } from './waterOps'
import { migrateEdits, validateEdits } from './migrate'
import { areaKm2, labelPoint, partCount, polygonsOf } from '../geo/measure'
import { intersect, unionAll } from '../geo/clip'
import { bufferLine, convexHull, sidePolygon } from '../geo/lines'
import type { AreaGeometry } from './types'

const dir = join(__dirname, '../../public/data')
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'))
const meta = read('meta.json')
const base = toBaseData(read('countries.geojson'), {
  dataset: 'test',
  version: 'test',
  cities: read('cities.geojson'),
  lakes: read('lakes.geojson'),
  rivers: read('rivers.geojson'),
  adm1Index: meta.adm1,
})
const store = new Map<string, CountryUnits>(
  ['FRA', 'ESP', 'DEU', 'CHE', 'ITA', 'PRT', 'PAN', 'COL'].map((c) => [c, parseCountryUnits(read(`adm1/${c}.json`))]),
)

function ctx(edits: EditState = EMPTY_EDITS): ZoneContext {
  return { edits, world: buildWorld(base, edits, 'aurora'), units: buildUnits(store, edits), water: buildWater(base, edits) }
}
const get = (c: ZoneContext, id: string) => c.world.find((t) => t.id === id)!
const unit = (c: ZoneContext, name: string) => c.units.find((u) => u.name === name)!
const totalLand = (w: Territory[]) => w.reduce((s, t) => s + areaKm2(t.geometry), 0)
const rect = (x0: number, y0: number, x1: number, y1: number): AreaGeometry => ({
  type: 'Polygon',
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
})
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(b, 1e-9)

describe('données topologiques', () => {
  it('les subdivisions recouvrent exactement leur pays', () => {
    for (const c of ['FRA', 'ESP', 'DEU', 'ITA']) {
      const units = store.get(c)!.units.map((u) => u.geometry)
      const country = base.territories.get(c)!.geometry
      const u = unionAll(units)!
      expect(rel(areaKm2(u), areaKm2(country))).toBeLessThan(0.001)
      // Les sommets de la frontière nationale existent dans les subdivisions
      const unitPts = new Set(units.flatMap((g) => polygonsOf(g).flat(2)).map((p) => `${p[0]},${p[1]}`))
      const ring = polygonsOf(country).sort((a, b) => b[0].length - a[0].length)[0][0]
      const shared = ring.filter((p) => unitPts.has(`${p[0]},${p[1]}`)).length
      expect(shared / ring.length).toBeGreaterThan(0.99)
    }
  })
  it('les régions françaises regroupent les départements', () => {
    const fr = store.get('FRA')!
    expect(fr.units.length).toBeGreaterThan(90)
    expect(fr.regions.length).toBeGreaterThanOrEqual(13)
    expect(fr.regions.find((r) => r.name === 'Bretagne')!.units).toHaveLength(4)
  })
})

describe('outils géométriques', () => {
  it('le polygone de coupe ne se referme pas sur lui-même', () => {
    const g = sidePolygon([[0, 0], [1, 1], [2, 0]], [0, -1, 2, 2])
    expect(areaKm2(g)).toBeGreaterThan(0)
  })
  it('le tampon d’une ligne a la largeur demandée', () => {
    const b = bufferLine([[0, 0], [1, 0]], 10)
    // ~111 km × 10 km + deux demi-disques
    expect(areaKm2(b)).toBeGreaterThan(1100)
    expect(areaKm2(b)).toBeLessThan(1250)
  })
  it('enveloppe convexe', () => {
    expect(areaKm2(convexHull([[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]]))).toBeGreaterThan(12000)
  })
})

describe('coupe d’un territoire', () => {
  it('coupe la France en deux morceaux complémentaires', () => {
    const c = ctx()
    const fra = get(c, 'FRA')
    const [keep, other] = splitGeometry(fra.geometry, [[-6, 46.6], [9, 46.4]])
    expect(rel(areaKm2(keep) + areaKm2(other), areaKm2(fra.geometry))).toBeLessThan(0.0005)
    expect(intersect(keep, other) ? areaKm2(intersect(keep, other)!) : 0).toBeLessThan(0.5)
    // Les deux morceaux se refusionnent le long de la coupe
    const back = previewMerge([{ ...fra, geometry: keep }, { ...fra, geometry: other }])
    expect(back.removedBorderKm).toBeGreaterThan(500)
    expect(rel(back.areaKm2, areaKm2(fra.geometry))).toBeLessThan(0.0005)
  })
  it('conserve la population totale et l’identité du plus grand morceau', () => {
    const c = ctx()
    const fra = get(c, 'FRA')
    const plan = planSplit(c, fra, [[-6, 46.6], [9, 46.4]])
    const c2 = ctx(plan.edits)
    expect(c2.world.length).toBe(c.world.length + 1)
    const kept = get(c2, plan.targetId!)
    const created = get(c2, plan.createdId!)
    expect(kept.name).toBe('France')
    expect(kept.base?.id).toBe('FRA')
    expect(created.name).toMatch(/^France (du|de l')/)
    // Cette ligne longe la rive sud du Léman et isole des morceaux de Haute-Savoie : signalé.
    expect(plan.warnings.length).toBe(1)
    // Coupe nette (frontière du Rhin franchie une fois) : pas d'alerte malgré les îles et l'outre-mer
    expect(planSplit(c, fra, [[-6, 48.0], [9, 48.3]]).warnings).toEqual([])
    const pop = populationOf(base, kept).value + populationOf(base, created).value
    expect(rel(pop, base.territories.get('FRA')!.info.pop!)).toBeLessThan(0.001)
  })
  it('refuse une ligne qui ne traverse pas', () => {
    expect(() => planSplit(ctx(), get(ctx(), 'FRA'), [[-40, 30], [-39, 31]])).toThrow(/ne traverse pas/)
  })
})

describe('zones dessinées', () => {
  const alsace = rect(7, 47.3, 8.5, 48.8)

  it('crée un nouveau territoire pris sur plusieurs pays, superficie totale conservée', () => {
    const c = ctx()
    const plan = planZone(c, alsace, { mode: 'new-territory', name: 'Rhénanie' })
    const c2 = ctx(plan.edits)
    expect(plan.affected.map((a) => a.id).sort()).toEqual(expect.arrayContaining(['CHE', 'DEU', 'FRA']))
    expect(rel(totalLand(c2.world), totalLand(c.world))).toBeLessThan(1e-5)
    const t = get(c2, plan.createdId!)
    expect(t.name).toBe('Rhénanie')
    expect(Object.keys(t.shares).sort()).toEqual(expect.arrayContaining(['CHE', 'DEU', 'FRA']))
    // Plus aucun chevauchement avec la France modifiée
    const fra = c2.world.find((x) => x.base?.id === 'FRA')!
    expect(intersect(fra.geometry, t.geometry) ? areaKm2(intersect(fra.geometry, t.geometry)!) : 0).toBeLessThan(0.5)
  })

  it('crée une île en pleine mer', () => {
    const c = ctx()
    const island = rect(-30, 40, -29, 41)
    const plan = planZone(c, island, { mode: 'new-land', name: 'Atlantide' })
    expect(plan.affected).toHaveLength(0)
    expect(rel(totalLand(ctx(plan.edits).world) - totalLand(c.world), areaKm2(island))).toBeLessThan(1e-4)
  })

  it('annexe une zone de l’Espagne au Portugal', () => {
    const c = ctx()
    const zone = rect(-7.5, 38, -6, 42)
    const prt = get(c, 'PRT')
    const plan = planZone(c, zone, { mode: 'annex', target: prt })
    const c2 = ctx(plan.edits)
    const prt2 = get(c2, plan.targetId!)
    expect(prt2.name).toBe('Portugal')
    expect(areaKm2(prt2.geometry)).toBeGreaterThan(areaKm2(prt.geometry) + 10_000)
    expect(rel(totalLand(c2.world), totalLand(c.world))).toBeLessThan(1e-5)
    expect(prt2.shares.ESP).toBeGreaterThan(0)
  })

  it('creuse un détroit à travers le Panama', () => {
    const c = ctx()
    const pan = get(c, 'PAN')
    const plan = planStrait(c, [[-80.2, 9.7], [-79.3, 8.6]], 8)
    const c2 = ctx(plan.edits)
    const pan2 = c2.world.find((t) => t.base?.id === 'PAN')!
    expect(partCount(pan2.geometry)).toBeGreaterThan(partCount(pan.geometry))
    expect(totalLand(c2.world)).toBeLessThan(totalLand(c.world))
    // Les subdivisions sont rognées elles aussi
    expect(Object.keys(plan.edits.units.hidden).length).toBeGreaterThan(0)
  })
})

describe('édition de sommets', () => {
  it('déplace un sommet frontalier commun sans créer de trou ni de chevauchement', () => {
    const c = ctx()
    const fra = get(c, 'FRA'), esp = get(c, 'ESP')
    const espPts = new Set(polygonsOf(esp.geometry).flat(2).map((p) => `${p[0]},${p[1]}`))
    const shared = polygonsOf(fra.geometry).flat(2).find((p) => espPts.has(`${p[0]},${p[1]}`) && p[0] > 0 && p[0] < 2)!
    expect(shared).toBeTruthy()
    const plan = planVertexEdit(c, { type: 'move', from: shared, to: [shared[0], shared[1] - 0.3] })
    const c2 = ctx(plan.edits)
    const fra2 = c2.world.find((t) => t.base?.id === 'FRA')!
    const esp2 = c2.world.find((t) => t.base?.id === 'ESP')!
    expect(areaKm2(fra2.geometry)).toBeGreaterThan(areaKm2(fra.geometry))
    expect(areaKm2(esp2.geometry)).toBeLessThan(areaKm2(esp.geometry))
    expect(rel(totalLand(c2.world), totalLand(c.world))).toBeLessThan(1e-5)
    const ov = intersect(fra2.geometry, esp2.geometry)
    expect(ov ? areaKm2(ov) : 0).toBeLessThan(0.5)
    // Les départements frontaliers suivent
    expect(Object.keys(plan.edits.units.hidden).length).toBeGreaterThanOrEqual(1)
  })
})

describe('subdivisions', () => {
  it('fusionne puis dissocie deux départements', () => {
    const c = ctx()
    const a = unit(c, 'Finistère'), b = unit(c, "Côtes-d'Armor")
    const r = mergeUnits(c.edits, [a, b], 'Basse-Bretagne')
    const c2 = ctx(r.edits)
    expect(c2.units.length).toBe(c.units.length - 1)
    expect(rel(areaKm2(r.unit.geometry), areaKm2(a.geometry) + areaKm2(b.geometry))).toBeLessThan(0.001)
    const d = dissolveUnit(r.edits, r.unit.id)
    expect(ctx(d.edits).units.length).toBe(c.units.length)
  })

  it('regroupe les départements français en régions', () => {
    const c = ctx()
    const r = groupRegions(c.edits, store, c.units, 'FRA')
    const c2 = ctx(r.edits)
    const fr = c2.units.filter((u) => u.country === 'FRA')
    expect(fr.length).toBeLessThan(25)
    expect(fr.find((u) => u.name === 'Bretagne')).toBeTruthy()
    expect(rel(fr.reduce((s, u) => s + areaKm2(u.geometry), 0), areaKm2(base.territories.get('FRA')!.geometry))).toBeLessThan(0.001)
  })

  it('ne regroupe pas une région dont une subdivision a changé de pays', () => {
    const c = ctx()
    const po = unit(c, 'Pyrénées-Orientales')
    const plan = planAttachUnit(c, po, get(c, 'ESP'))
    const c2 = ctx(plan.edits)
    const r = groupRegions(c2.edits, store, c2.units, 'FRA', (u) => territoryAt(c2.world, labelPoint(u.geometry))?.id)
    expect(r.skipped).toContain('Occitanie')
    const c3 = ctx(r.edits)
    expect(c3.units.find((u) => u.name === 'Pyrénées-Orientales')).toBeTruthy()
    expect(c3.units.find((u) => u.name === 'Bretagne')).toBeTruthy()
  })

  it('rend une subdivision indépendante, frontière nationale exacte', () => {
    const c = ctx()
    const fin = unit(c, 'Finistère')
    const plan = planDetachUnit(c, fin)
    const c2 = ctx(plan.edits)
    const t = get(c2, plan.createdId!)
    expect(t.name).toBe('Finistère')
    expect(rel(areaKm2(t.geometry), areaKm2(fin.geometry))).toBeLessThan(0.001)
    const fra2 = c2.world.find((x) => x.base?.id === 'FRA')!
    expect(rel(areaKm2(fra2.geometry), areaKm2(get(c, 'FRA').geometry) - areaKm2(fin.geometry))).toBeLessThan(0.001)
    // Le point d'étiquette du Finistère est désormais dans le nouveau territoire
    expect(territoryAt(c2.world, [-4.1, 48.2])?.id).toBe(t.id)
  })

  it('rattache une subdivision à un pays voisin', () => {
    const c = ctx()
    const po = unit(c, 'Pyrénées-Orientales')
    const plan = planAttachUnit(c, po, get(c, 'ESP'))
    const esp2 = get(ctx(plan.edits), plan.targetId!)
    expect(rel(areaKm2(esp2.geometry), areaKm2(get(c, 'ESP').geometry) + areaKm2(po.geometry))).toBeLessThan(0.001)
  })

  it('coupe une subdivision et déplace une limite interne', () => {
    const c = ctx()
    const gironde = unit(c, 'Gironde')
    const s = planSplitUnit(c.edits, gironde, [[-1.5, 44.9], [0.5, 44.8]])
    expect(ctx(s.edits).units.length).toBe(c.units.length + 1)
    const landes = unit(c, 'Landes')
    const z = planUnitZone(c.edits, c.units, landes, rect(-1.2, 44.3, -0.2, 44.7))
    expect(z.takenKm2).toBeGreaterThan(100)
    const landes2 = ctx(z.edits).units.find((u: Unit) => u.name === 'Landes')!
    expect(areaKm2(landes2.geometry)).toBeGreaterThan(areaKm2(landes.geometry))
  })
})

describe('hydrographie', () => {
  it('crée, agrandit, réduit et supprime des lacs ; trace un cours d’eau', () => {
    const c = ctx()
    const l = createLake(c.edits, rect(2, 46, 2.5, 46.3), 'Lac du Centre')
    let c2 = ctx(l.edits)
    const lake = c2.water.find((w) => w.id === l.id)!
    expect(lake.kind).toBe('lake')
    const grown = reshapeLake(c2.edits, lake, rect(2.4, 46, 2.8, 46.3), 'add')
    expect(areaKm2(grown.geometry!)).toBeGreaterThan(areaKm2(lake.geometry as AreaGeometry))
    c2 = ctx(grown.edits)
    const shrunk = reshapeLake(c2.edits, c2.water.find((w) => w.id === l.id)!, rect(2, 46, 2.2, 46.3), 'remove')
    expect(areaKm2(shrunk.geometry!)).toBeLessThan(areaKm2(grown.geometry!))
    const r = createLine(shrunk.edits, [[2, 46], [3, 47], [4, 47]], 'canal')
    expect(r.lengthKm).toBeGreaterThan(200)
    const c3 = ctx(r.edits)
    expect(c3.water.find((w) => w.id === r.id)!.kind).toBe('canal')
    const del = deleteWater(c3.edits, c3.water.find((w) => w.id === l.id)!)
    expect(ctx(del).water.find((w) => w.id === l.id)).toBeUndefined()
  })

  it('fusionne deux Grands Lacs, avec ou sans inondation de l’isthme', () => {
    const c = ctx()
    const lakes = c.water.filter((w) => w.kind === 'lake' && /Michigan|Huron/.test(w.name))
    expect(lakes).toHaveLength(2)
    const plain = mergeLakes(c.edits, lakes, 'Michigan-Huron', false)
    const bridged = mergeLakes(c.edits, lakes, 'Mer intérieure', true)
    expect(areaKm2(bridged.geometry)).toBeGreaterThan(areaKm2(plain.geometry))
    expect(ctx(plain.edits).water.filter((w) => w.kind === 'lake').length).toBe(c.water.filter((w) => w.kind === 'lake').length - 1)
    const sub = deleteWater(c.edits, lakes[0])
    expect(sub.water.hidden[lakes[0].id]).toBe(true)
  })
})

describe('compatibilité', () => {
  it('migre un projet de la phase 1', () => {
    const w = buildWorld(base, EMPTY_EDITS, 'aurora')
    const m = merge(EMPTY_EDITS, ['BEL', 'NLD'].map((id) => w.find((t) => t.id === id)!), { name: 'Pays-Bas du Sud', color: '#22d3ee' })
    const c = m.territory
    const v1 = {
      overrides: {},
      absorbed: { BEL: c.id, NLD: c.id },
      custom: { [c.id]: { ...c, shares: undefined, baseIds: ['BEL', 'NLD'] } },
      customOrder: [c.id],
    }
    const e = validateEdits(JSON.parse(JSON.stringify(v1)), base)
    expect(e.hidden).toEqual({ BEL: true, NLD: true })
    expect(e.custom[c.id].shares).toEqual({ BEL: 1, NLD: 1 })
    expect(migrateEdits(e)).toEqual(e)
  })
})
