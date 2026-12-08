import type { StyleSpecification, ExpressionSpecification, FilterSpecification } from 'maplibre-gl'
import type { FeatureCollection, LineString } from 'geojson'

export const FONT_REGULAR = ['Noto Sans Regular']
export const FONT_MEDIUM = ['Noto Sans Medium']
export const FONT_ITALIC = ['Noto Sans Italic']

export const COLORS = {
  ocean: '#0b1022',
  graticule: '#1c2446',
  border: '#0b1022',
  water: '#13234a',
  waterLine: '#2b4a8f',
  river: '#3b6fd8',
  canal: '#5eead4',
  label: '#f5f7ff',
  halo: '#0b1022',
  select: '#ffffff',
  accent: '#7c5cff',
  accent2: '#22d3ee',
  draw: '#fbbf24',
}

function graticule(step = 15): FeatureCollection<LineString> {
  const features: FeatureCollection<LineString>['features'] = []
  for (let lon = -180; lon <= 180; lon += step) {
    const coords: [number, number][] = []
    for (let lat = -85; lat <= 85; lat += 5) coords.push([lon, lat])
    features.push({ type: 'Feature', properties: { kind: lon === 0 ? 'main' : 'minor' }, geometry: { type: 'LineString', coordinates: coords } })
  }
  for (let lat = -75; lat <= 75; lat += step) {
    const coords: [number, number][] = []
    for (let lon = -180; lon <= 180; lon += 5) coords.push([lon, lat])
    features.push({ type: 'Feature', properties: { kind: lat === 0 ? 'main' : 'minor' }, geometry: { type: 'LineString', coordinates: coords } })
  }
  return { type: 'FeatureCollection', features }
}

export const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] })

const hovered: ExpressionSpecification = ['boolean', ['feature-state', 'hover'], false]
const none: FilterSpecification = ['in', ['get', 'id'], ['literal', []]]
const isLake: FilterSpecification = ['==', ['get', 'kind'], 'lake']
const isLine: FilterSpecification = ['!=', ['get', 'kind'], 'lake']

/**
 * Style entièrement autonome : aucune tuile externe. Territoires, subdivisions, eau et
 * villes sont des sources GeoJSON mises à jour à chaque modification.
 */
export function buildStyle(): StyleSpecification {
  return {
    version: 8,
    projection: { type: 'globe' },
    glyphs: `${location.origin}${import.meta.env.BASE_URL}fonts/{fontstack}/{range}.pbf`,
    sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0] },
    sources: {
      graticule: { type: 'geojson', data: graticule() },
      territories: { type: 'geojson', data: empty(), promoteId: 'id' },
      labels: { type: 'geojson', data: empty() },
      units: { type: 'geojson', data: empty(), promoteId: 'id' },
      unitLabels: { type: 'geojson', data: empty() },
      water: { type: 'geojson', data: empty(), promoteId: 'id' },
      cities: { type: 'geojson', data: empty() },
      preview: { type: 'geojson', data: empty() },
      vertexPreview: { type: 'geojson', data: empty() },
      draw: { type: 'geojson', data: empty() },
      handles: { type: 'geojson', data: empty() },
    },
    layers: [
      { id: 'ocean', type: 'background', paint: { 'background-color': COLORS.ocean } },
      {
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        paint: { 'line-color': COLORS.graticule, 'line-width': ['match', ['get', 'kind'], 'main', 1.2, 0.6] },
      },
      // Lueur sous les terres, pour détacher les continents de l'océan.
      {
        id: 'territory-glow',
        type: 'line',
        source: 'territories',
        paint: { 'line-color': '#2a3570', 'line-width': 6, 'line-blur': 6, 'line-opacity': 0.55 },
      },
      {
        id: 'territory-fill',
        type: 'fill',
        source: 'territories',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['case', hovered, 0.98, 0.82],
          'fill-opacity-transition': { duration: 150 },
        },
      },
      {
        id: 'unit-fill',
        type: 'fill',
        source: 'units',
        paint: { 'fill-color': '#ffffff', 'fill-opacity': ['case', hovered, 0.16, 0] },
      },
      {
        id: 'unit-selected-fill',
        type: 'fill',
        source: 'units',
        filter: none,
        paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.22 },
      },
      {
        id: 'lake-fill',
        type: 'fill',
        source: 'water',
        filter: isLake,
        paint: { 'fill-color': ['case', hovered, '#1d3470', COLORS.water], 'fill-outline-color': COLORS.waterLine },
      },
      {
        id: 'river-line',
        type: 'line',
        source: 'water',
        filter: ['==', ['get', 'kind'], 'river'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['case', hovered, '#7aa5ff', COLORS.river],
          'line-opacity': 0.85,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 5, 1.4, 8, 2.6],
        },
      },
      {
        id: 'canal-line',
        type: 'line',
        source: 'water',
        filter: ['==', ['get', 'kind'], 'canal'],
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': ['case', hovered, '#a7f3d0', COLORS.canal],
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1, 5, 2, 8, 3],
          'line-dasharray': [3, 1.5],
        },
      },
      // Ligne invisible et large : les cours d'eau restent faciles à cliquer.
      {
        id: 'river-hit',
        type: 'line',
        source: 'water',
        filter: isLine,
        paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': 12 },
      },
      {
        id: 'unit-line',
        type: 'line',
        source: 'units',
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': '#e6eaff',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.25, 6, 0.55],
          'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.4, 6, 1],
          'line-dasharray': [3, 2],
        },
      },
      {
        id: 'territory-border',
        type: 'line',
        source: 'territories',
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': COLORS.border,
          'line-opacity': 0.9,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 4, 1.1, 8, 2],
        },
      },
      {
        id: 'territory-hover',
        type: 'line',
        source: 'territories',
        paint: { 'line-color': '#ffffff', 'line-width': 1.4, 'line-opacity': ['case', hovered, 0.8, 0] },
      },
      {
        id: 'unit-selected',
        type: 'line',
        source: 'units',
        filter: none,
        layout: { 'line-join': 'round' },
        paint: { 'line-color': COLORS.accent2, 'line-width': 2.4 },
      },
      {
        id: 'water-selected',
        type: 'line',
        source: 'water',
        filter: none,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': COLORS.accent2, 'line-width': ['case', ['==', ['get', 'kind'], 'lake'], 2.4, 4] },
      },
      {
        id: 'territory-selected-halo',
        type: 'line',
        source: 'territories',
        filter: none,
        layout: { 'line-join': 'round' },
        paint: { 'line-color': COLORS.accent, 'line-width': 7, 'line-blur': 3, 'line-opacity': 0.75 },
      },
      {
        id: 'territory-selected',
        type: 'line',
        source: 'territories',
        filter: none,
        layout: { 'line-join': 'round' },
        paint: { 'line-color': COLORS.select, 'line-width': 2.2 },
      },
      // Aperçu d'une opération : résultat en couleur + contour en pointillés.
      {
        id: 'preview-fill',
        type: 'fill',
        source: 'preview',
        paint: { 'fill-color': ['coalesce', ['get', 'color'], '#ffffff'], 'fill-opacity': ['coalesce', ['get', 'opacity'], 0.85] },
      },
      {
        id: 'preview-line',
        type: 'line',
        source: 'preview',
        layout: { 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 2.5, 'line-dasharray': [2, 1.5] },
      },
      {
        id: 'vertex-preview',
        type: 'line',
        source: 'vertexPreview',
        paint: { 'line-color': COLORS.draw, 'line-width': 2, 'line-dasharray': [1.5, 1] },
      },
      // Dessin en cours
      {
        id: 'draw-fill',
        type: 'fill',
        source: 'draw',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': COLORS.draw, 'fill-opacity': 0.18 },
      },
      {
        id: 'draw-line',
        type: 'line',
        source: 'draw',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['get', 'rubber']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': COLORS.draw, 'line-width': 2.5 },
      },
      {
        id: 'draw-rubber',
        type: 'line',
        source: 'draw',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['get', 'rubber']],
        paint: { 'line-color': COLORS.draw, 'line-width': 2, 'line-dasharray': [1.5, 1.5] },
      },
      {
        id: 'draw-points',
        type: 'circle',
        source: 'draw',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': ['case', ['get', 'first'], 6, 4],
          'circle-color': ['case', ['get', 'first'], COLORS.draw, '#ffffff'],
          'circle-stroke-color': COLORS.draw,
          'circle-stroke-width': 2,
        },
      },
      // Poignées d'édition de sommets
      {
        id: 'handle-mid',
        type: 'circle',
        source: 'handles',
        filter: ['==', ['get', 'kind'], 'm'],
        paint: { 'circle-radius': 3.5, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.3, 'circle-stroke-opacity': 0.8 },
      },
      {
        id: 'handle-vertex',
        type: 'circle',
        source: 'handles',
        filter: ['==', ['get', 'kind'], 'v'],
        paint: { 'circle-radius': 4.5, 'circle-color': '#ffffff', 'circle-stroke-color': COLORS.accent, 'circle-stroke-width': 2 },
      },
      {
        id: 'river-labels',
        type: 'symbol',
        source: 'water',
        filter: isLine,
        minzoom: 4,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['get', 'name'],
          'text-font': FONT_ITALIC,
          'text-size': 11,
          'symbol-spacing': 400,
        },
        paint: { 'text-color': '#9cc0ff', 'text-halo-color': COLORS.halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'cities',
        type: 'circle',
        source: 'cities',
        filter: ['any', ['==', ['get', 'capital'], 1], ['>=', ['zoom'], ['+', 2, ['/', ['get', 'rank'], 1.6]]]],
        paint: {
          'circle-radius': ['case', ['==', ['get', 'capital'], 1], 3.2, 2],
          'circle-color': ['case', ['==', ['get', 'capital'], 1], '#ffffff', '#cbd5f5'],
          'circle-stroke-color': COLORS.halo,
          'circle-stroke-width': 1.2,
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, 0, 2.5, 1],
          'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, 0, 2.5, 1],
        },
      },
      {
        id: 'city-labels',
        type: 'symbol',
        source: 'cities',
        minzoom: 3,
        filter: ['any', ['==', ['get', 'capital'], 1], ['>=', ['zoom'], ['+', 2, ['/', ['get', 'rank'], 1.6]]]],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT_REGULAR,
          'text-size': ['case', ['==', ['get', 'capital'], 1], 12, 11],
          'text-offset': [0, 0.9],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: { 'text-color': '#dfe6ff', 'text-halo-color': COLORS.halo, 'text-halo-width': 1.3 },
      },
      {
        id: 'unit-labels',
        type: 'symbol',
        source: 'unitLabels',
        minzoom: 4.5,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT_ITALIC,
          'text-size': ['interpolate', ['linear'], ['zoom'], 4.5, 10, 8, 13],
          'text-max-width': 7,
          'symbol-sort-key': ['-', 0, ['get', 'size']],
        },
        paint: { 'text-color': '#e6eaff', 'text-opacity': 0.85, 'text-halo-color': COLORS.halo, 'text-halo-width': 1.3 },
      },
      {
        id: 'territory-labels',
        type: 'symbol',
        source: 'labels',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT_MEDIUM,
          'text-size': ['interpolate', ['linear'], ['zoom'], 1, ['case', ['get', 'big'], 12, 9], 5, ['case', ['get', 'big'], 18, 14]],
          'text-max-width': 8,
          'text-letter-spacing': 0.02,
          'symbol-sort-key': ['-', 0, ['get', 'size']],
        },
        paint: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo, 'text-halo-width': 1.6, 'text-halo-blur': 0.5 },
      },
    ],
  }
}

/** Correspondance couche visible ↔ identifiants de calques MapLibre. */
export const LAYER_GROUPS = {
  territories: ['territory-glow', 'territory-fill', 'territory-border', 'territory-hover'],
  labels: ['territory-labels'],
  units: ['unit-line', 'unit-labels'],
  cities: ['cities', 'city-labels'],
  hydro: ['lake-fill', 'river-line', 'canal-line', 'river-labels'],
  graticule: ['graticule'],
} as const

export type LayerGroup = keyof typeof LAYER_GROUPS
