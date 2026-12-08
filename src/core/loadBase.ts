import type { FeatureCollection } from 'geojson'
import type { AreaGeometry, BaseData, BaseTerritory, BaseTerritoryInfo } from './types'

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Chargement impossible de ${url} (HTTP ${res.status})`)
  return res.json() as Promise<T>
}

/** Construit les données d'origine à partir des collections GeoJSON préparées. */
export function toBaseData(
  countries: FeatureCollection<AreaGeometry, BaseTerritoryInfo>,
  rest: Omit<BaseData, 'territories' | 'order'>,
): BaseData {
  const territories = new Map<string, BaseTerritory>()
  const order: string[] = []
  for (const f of countries.features) {
    const info = Object.freeze({ ...f.properties })
    territories.set(info.id, { info, geometry: f.geometry })
    order.push(info.id)
  }
  return { ...rest, territories, order }
}

export async function loadBaseData(root = `${import.meta.env.BASE_URL}data`): Promise<BaseData> {
  const [meta, countries, cities, lakes, rivers] = await Promise.all([
    getJson<{ dataset: string; version: string; adm1?: BaseData['adm1Index'] }>(`${root}/meta.json`),
    getJson<FeatureCollection<AreaGeometry, BaseTerritoryInfo>>(`${root}/countries.geojson`),
    getJson<BaseData['cities']>(`${root}/cities.geojson`),
    getJson<BaseData['lakes']>(`${root}/lakes.geojson`),
    getJson<BaseData['rivers']>(`${root}/rivers.geojson`),
  ])
  return toBaseData(countries, { dataset: meta.dataset, version: meta.version, cities, lakes, rivers, adm1Index: meta.adm1 ?? {} })
}
