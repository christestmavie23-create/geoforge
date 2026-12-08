import union from '@turf/union'
import { featureCollection, feature } from '@turf/helpers'
import type { Position } from 'geojson'
import type { AreaGeometry } from '../core/types'
import { areaKm2, holeCount, partCount, perimeterKm, polygonsOf } from './measure'
import turfArea from '@turf/area'

export class GeoOperationError extends Error {}

export interface MergeReport {
  geometry: AreaGeometry
  areaKm2: number
  /** Somme des superficies des territoires d'entrée (contrôle de cohérence). */
  inputAreaKm2: number
  /** Longueur de frontière commune supprimée (km). 0 = territoires non contigus. */
  removedBorderKm: number
  parts: number
  inputParts: number
  /** Trous artificiels (< seuil) comblés après l'union. */
  slivers: number
  warnings: string[]
}

/** En dessous de cette superficie, un trou apparu lors de la fusion est un artefact numérique. */
const SLIVER_KM2 = 1

function ringAreaKm2(ring: Position[]): number {
  return turfArea({ type: 'Polygon', coordinates: [ring] }) / 1e6
}

/**
 * Supprime les trous minuscules qui n'existaient dans aucun territoire d'entrée.
 * Les vrais trous (enclaves comme le Lesotho, ou Andorre entre la France et l'Espagne)
 * sont bien plus grands que le seuil et sont conservés.
 */
function fillSlivers(g: AreaGeometry): { geometry: AreaGeometry; filled: number } {
  let filled = 0
  const polys = polygonsOf(g).map((poly) => {
    const kept = [poly[0]]
    for (let i = 1; i < poly.length; i++) {
      if (ringAreaKm2(poly[i]) < SLIVER_KM2) filled++
      else kept.push(poly[i])
    }
    return kept
  })
  if (!filled) return { geometry: g, filled }
  return {
    geometry: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys },
    filled,
  }
}

/**
 * Fusion géométrique réelle : union booléenne des polygones. Les frontières communes
 * disparaissent de la géométrie résultante (ce n'est pas un simple masquage du trait).
 */
export function mergeGeometries(geometries: AreaGeometry[]): MergeReport {
  if (geometries.length < 2) throw new GeoOperationError('Sélectionnez au moins deux territoires à fusionner.')

  let result
  try {
    result = union(featureCollection(geometries.map((g) => feature(g))))
  } catch (e) {
    throw new GeoOperationError(
      `L'union géométrique a échoué (${e instanceof Error ? e.message : String(e)}). Essayez de fusionner les territoires deux par deux.`,
    )
  }
  if (!result || !result.geometry) throw new GeoOperationError("L'union n'a produit aucune géométrie.")

  const holesBefore = geometries.reduce((n, g) => n + holeCount(g), 0)
  const { geometry, filled } = fillSlivers(result.geometry as AreaGeometry)

  const inputAreaKm2 = geometries.reduce((s, g) => s + areaKm2(g), 0)
  const outArea = areaKm2(geometry)
  const inputPerimeter = geometries.reduce((s, g) => s + perimeterKm(g), 0)
  // Chaque kilomètre de frontière commune figurait deux fois dans les contours d'entrée.
  const removedBorderKm = Math.max(0, (inputPerimeter - perimeterKm(geometry)) / 2)

  const inputParts = geometries.reduce((n, g) => n + partCount(g), 0)
  const parts = partCount(geometry)
  const warnings: string[] = []

  if (removedBorderKm < 1) {
    warnings.push(
      "Ces territoires n'ont pas de frontière commune : le nouveau territoire sera discontinu (exclaves).",
    )
  }
  const drift = Math.abs(outArea - inputAreaKm2) / Math.max(inputAreaKm2, 1e-9)
  if (drift > 0.005) {
    warnings.push(
      `La superficie résultante diffère de ${(drift * 100).toFixed(1)} % de la somme des territoires : ils se chevauchent probablement.`,
    )
  }
  if (holeCount(geometry) > holesBefore) {
    warnings.push('La fusion encercle un ou plusieurs territoires, qui deviennent des enclaves.')
  }

  return { geometry, areaKm2: outArea, inputAreaKm2, removedBorderKm, parts, inputParts, slivers: filled, warnings }
}
