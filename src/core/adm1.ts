import type { FeatureCollection } from 'geojson'
import type { AreaGeometry, BaseUnitInfo, CountryUnits } from './types'

interface Adm1File {
  country: string
  units: FeatureCollection<AreaGeometry, BaseUnitInfo>
  regions: FeatureCollection<AreaGeometry, { name: string; units: string[] }> | null
}

export function parseCountryUnits(json: Adm1File): CountryUnits {
  return {
    country: json.country,
    units: json.units.features.map((f) => ({ info: Object.freeze({ ...f.properties }), country: json.country, geometry: f.geometry })),
    regions: (json.regions?.features ?? []).map((f) => ({ name: f.properties.name, units: f.properties.units, geometry: f.geometry })),
  }
}

const inflight = new Map<string, Promise<CountryUnits>>()

/** Charge (une seule fois) les subdivisions d'un pays. */
export function fetchCountryUnits(code: string, root = `${import.meta.env.BASE_URL}data/adm1`): Promise<CountryUnits> {
  let p = inflight.get(code)
  if (!p) {
    p = fetch(`${root}/${code}.json`).then(async (res) => {
      if (!res.ok) throw new Error(`Subdivisions indisponibles pour ${code} (HTTP ${res.status})`)
      return parseCountryUnits((await res.json()) as Adm1File)
    })
    p.catch(() => inflight.delete(code))
    inflight.set(code, p)
  }
  return p
}
