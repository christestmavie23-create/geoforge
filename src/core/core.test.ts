import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { toBaseData } from './loadBase'
import { buildWorld, populationOf } from './world'
import { EMPTY_EDITS, type Territory } from './types'
import { dissolve, merge, previewMerge, resetStyle, restyle } from './edits'
import { validateEdits } from './migrate'
import { commit, createHistory, redo, undo } from './history'
import { areaKm2, bboxOf, holeCount, labelPoint, partCount } from '../geo/measure'
import { GeoOperationError } from '../geo/merge'

const dir = join(__dirname, '../../public/data')
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'))
const base = toBaseData(read('countries.geojson'), {
  dataset: 'test',
  version: 'test',
  cities: read('cities.geojson'),
  lakes: read('lakes.geojson'),
  rivers: read('rivers.geojson'),
  adm1Index: {},
})

const world = (e = EMPTY_EDITS) => buildWorld(base, e, 'aurora')
const pick = (w: Territory[], ...ids: string[]) => ids.map((id) => w.find((t) => t.id === id)!)

describe('données de base', () => {
  it('contient tous les pays avec des identifiants uniques', () => {
    expect(base.order.length).toBeGreaterThan(230)
    expect(new Set(base.order).size).toBe(base.order.length)
    expect(base.territories.get('FRA')!.info.name).toBe('France')
  })
  it('calcule des superficies réalistes', () => {
    // France métropolitaine + DROM ≈ 640 000 km² ; Allemagne ≈ 357 000 km²
    expect(areaKm2(base.territories.get('DEU')!.geometry)).toBeGreaterThan(340_000)
    expect(areaKm2(base.territories.get('DEU')!.geometry)).toBeLessThan(370_000)
  })
  it('place les étiquettes à l’intérieur et gère l’antiméridien', () => {
    const [x, y] = labelPoint(base.territories.get('DEU')!.geometry)
    expect(x).toBeGreaterThan(6)
    expect(x).toBeLessThan(15)
    expect(y).toBeGreaterThan(47)
    expect(y).toBeLessThan(55)
    const [w, , e] = bboxOf(base.territories.get('RUS')!.geometry)
    expect(e - w).toBeLessThan(200)
  })
})

describe('fusion géométrique', () => {
  it('supprime réellement la frontière commune France–Espagne', () => {
    const w = world()
    const [fra, esp] = pick(w, 'FRA', 'ESP')
    const r = previewMerge([fra, esp])
    // Frontière franco-espagnole ≈ 620 km (hors Andorre) : la géométrie ne la contient plus.
    expect(r.removedBorderKm).toBeGreaterThan(400)
    expect(r.removedBorderKm).toBeLessThan(800)
    // Superficie conservée (pas de chevauchement, pas de perte)
    expect(Math.abs(r.areaKm2 - r.inputAreaKm2) / r.inputAreaKm2).toBeLessThan(0.001)
    // Les deux masses continentales n'en forment plus qu'une
    expect(r.parts).toBe(r.inputParts - 1)
    // Andorre se retrouve enclavée : nouveau trou légitime
    expect(holeCount(r.geometry)).toBe(holeCount(fra.geometry) + holeCount(esp.geometry) + 1)
    expect(r.warnings.some((w) => w.includes('enclave'))).toBe(true)
  })

  it('fusionne un bloc de plusieurs pays d’Europe centrale en un seul polygone', () => {
    const w = world()
    const ts = pick(w, 'DEU', 'AUT', 'CHE', 'LIE', 'CZE')
    const r = previewMerge(ts)
    expect(Math.abs(r.areaKm2 - r.inputAreaKm2) / r.inputAreaKm2).toBeLessThan(0.001)
    // ≈ 2 500 km en réalité ; les tracés généralisés au 1:50m sont plus courts.
    expect(r.removedBorderKm).toBeGreaterThan(1500)
    expect(r.warnings.filter((x) => x.includes('discontinu'))).toHaveLength(0)
  })

  it('signale des territoires non contigus', () => {
    const r = previewMerge(pick(world(), 'FRA', 'JPN'))
    expect(r.removedBorderKm).toBeLessThan(1)
    expect(r.parts).toBe(r.inputParts)
    expect(r.warnings.some((w) => w.includes('discontinu'))).toBe(true)
  })

  it('refuse une fusion d’un seul territoire', () => {
    expect(() => previewMerge(pick(world(), 'FRA'))).toThrow(GeoOperationError)
  })

  it('fusionne aussi de grands pays à cheval sur l’antiméridien', () => {
    const r = previewMerge(pick(world(), 'RUS', 'KAZ', 'MNG', 'CHN'))
    expect(Math.abs(r.areaKm2 - r.inputAreaKm2) / r.inputAreaKm2).toBeLessThan(0.001)
    expect(r.removedBorderKm).toBeGreaterThan(10000)
  })
})

describe('état des modifications', () => {
  it('fusionne, refusionne puis dissocie sans perdre d’information', () => {
    let w = world()
    const before = w.length
    const m1 = merge(EMPTY_EDITS, pick(w, 'BEL', 'NLD', 'LUX'), { name: 'Benelux', color: '#22d3ee' })
    w = world(m1.edits)
    expect(w.length).toBe(before - 2)
    const benelux = w.find((t) => t.name === 'Benelux')!
    expect(benelux.baseIds.sort()).toEqual(['BEL', 'LUX', 'NLD'])
    expect(populationOf(base, benelux).value).toBe(
      ['BEL', 'NLD', 'LUX'].reduce((s, id) => s + base.territories.get(id)!.info.pop!, 0),
    )

    // Données d'origine intactes
    expect(base.territories.get('BEL')!.info.name).toBe('Belgique')

    const m2 = merge(m1.edits, [benelux, w.find((t) => t.id === 'DEU')!], { name: 'Grand Rhin', color: '#fbbf24' })
    w = world(m2.edits)
    expect(w.length).toBe(before - 3)
    expect(partCount(m2.territory.geometry)).toBeLessThanOrEqual(
      partCount(benelux.geometry) + partCount(base.territories.get('DEU')!.geometry),
    )

    // Dissocier « Grand Rhin » restitue Benelux (tel quel) et l'Allemagne
    const d = dissolve(m2.edits, m2.territory.id)
    w = world(d.edits)
    expect(w.find((t) => t.name === 'Benelux')).toBeTruthy()
    expect(w.find((t) => t.id === 'DEU')).toBeTruthy()
    expect(w.length).toBe(before - 2)
    expect(validateEdits(JSON.parse(JSON.stringify(d.edits)), base)).toBeTruthy()
  })

  it('renomme, recolore et réinitialise un territoire d’origine', () => {
    const fra = pick(world(), 'FRA')[0]
    let e = restyle(EMPTY_EDITS, fra, { name: '  Gaule  ', color: '#FF0000' })
    expect(pick(world(e), 'FRA')[0].name).toBe('Gaule')
    expect(pick(world(e), 'FRA')[0].color).toBe('#ff0000')
    expect(() => restyle(e, fra, { name: '   ' })).toThrow()
    expect(() => restyle(e, fra, { color: 'rouge' })).toThrow()
    e = resetStyle(e, 'FRA')
    expect(pick(world(e), 'FRA')[0].name).toBe('France')
  })

  it('annule et rétablit', () => {
    const fra = pick(world(), 'FRA')[0]
    let h = createHistory(EMPTY_EDITS)
    h = commit(h, restyle(h.present, fra, { name: 'A' }), 'Renommer')
    h = commit(h, restyle(h.present, fra, { name: 'B' }), 'Renommer')
    h = undo(h)
    expect(h.present.overrides.FRA.name).toBe('A')
    h = undo(h)
    expect(h.present).toBe(EMPTY_EDITS)
    h = redo(redo(h))
    expect(h.present.overrides.FRA.name).toBe('B')
    h = undo(h)
    h = commit(h, restyle(h.present, fra, { name: 'C' }), 'Renommer')
    expect(h.future).toHaveLength(0)
  })

  it('rejette un projet incohérent', () => {
    expect(() => validateEdits({ overrides: {}, absorbed: { ZZZ: 'x' }, custom: {}, customOrder: [] }, base)).toThrow()
    expect(() => validateEdits({ foo: 1 }, base)).toThrow()
  })
})
