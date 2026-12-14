import fs from 'node:fs';
import path from 'node:path';

export type GeoPosition = [number, number];

export interface GeoPolygonGeometry {
  type: 'Polygon';
  coordinates: GeoPosition[][];
}

export interface GeoMultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: GeoPosition[][][];
}

export type GeoAreaGeometry = GeoPolygonGeometry | GeoMultiPolygonGeometry;

export interface GeoLineStringGeometry {
  type: 'LineString';
  coordinates: GeoPosition[];
}

export interface GeoMultiLineStringGeometry {
  type: 'MultiLineString';
  coordinates: GeoPosition[][];
}

export type GeoLineGeometry = GeoLineStringGeometry | GeoMultiLineStringGeometry;

export interface GeoFeature<P, G> {
  type: 'Feature';
  properties: P;
  geometry: G;
}

export interface GeoFeatureCollection<P, G> {
  type: 'FeatureCollection';
  features: Array<GeoFeature<P, G>>;
}

export interface NaAdmin1Properties {
  id: string;
  postal: string;
  abbr: string;
  name: string;
  country: 'US' | 'CA';
  label: GeoPosition | null;
}

export interface NaLakeProperties {
  id: string | number;
  name: string;
  scalerank: number | null;
  min_zoom: number | null;
}

export interface NaRiverProperties {
  id: string | number;
  name: string;
  scalerank: number | null;
  min_zoom: number | null;
}

export interface EuropeCountryProperties {
  id: string;
  iso_a2: string;
  name: string;
  labelName: string;
  label: GeoPosition | null;
  focal: boolean;
}

export const GEO_DIR = import.meta.dirname;
export const NA_ADMIN1_PATH = path.join(GEO_DIR, 'na_10m_admin1_lakes.json');
export const NA_LAKES_PATH = path.join(GEO_DIR, 'na_10m_lakes.json');
export const NA_RIVERS_PATH = path.join(GEO_DIR, 'na_10m_rivers.json');
export const EUROPE_COUNTRIES_PATH = path.join(GEO_DIR, 'europe_10m_countries.json');

let cachedNaAdmin1: GeoFeatureCollection<NaAdmin1Properties, GeoAreaGeometry> | null = null;
let cachedNaLakes: GeoFeatureCollection<NaLakeProperties, GeoAreaGeometry> | null = null;
let cachedNaRivers: GeoFeatureCollection<NaRiverProperties, GeoLineGeometry> | null = null;
let cachedEuropeCountries: GeoFeatureCollection<EuropeCountryProperties, GeoAreaGeometry> | null = null;

export function loadNaAdmin1(): GeoFeatureCollection<NaAdmin1Properties, GeoAreaGeometry> {
  if (!cachedNaAdmin1) {
    cachedNaAdmin1 = JSON.parse(fs.readFileSync(NA_ADMIN1_PATH, 'utf-8'));
  }
  return cachedNaAdmin1!;
}

export function loadNaLakes(): GeoFeatureCollection<NaLakeProperties, GeoAreaGeometry> {
  if (!cachedNaLakes) {
    cachedNaLakes = JSON.parse(fs.readFileSync(NA_LAKES_PATH, 'utf-8'));
  }
  return cachedNaLakes!;
}

export function loadNaRivers(): GeoFeatureCollection<NaRiverProperties, GeoLineGeometry> {
  if (!cachedNaRivers) {
    cachedNaRivers = JSON.parse(fs.readFileSync(NA_RIVERS_PATH, 'utf-8'));
  }
  return cachedNaRivers!;
}

export function loadEuropeCountries(): GeoFeatureCollection<EuropeCountryProperties, GeoAreaGeometry> {
  if (!cachedEuropeCountries) {
    cachedEuropeCountries = JSON.parse(fs.readFileSync(EUROPE_COUNTRIES_PATH, 'utf-8'));
  }
  return cachedEuropeCountries!;
}

export function polygonGeometryToSvgPath(
  geometry: GeoAreaGeometry,
  proj: (lon: number, lat: number) => [number, number],
): string {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const parts: string[] = [];
  for (const poly of polygons) {
    for (const ring of poly) {
      if (ring.length < 2) continue;
      parts.push(
        ring
          .map(([lo, la], i) => {
            const [px, py] = proj(lo, la);
            return `${i === 0 ? 'M' : 'L'}${px},${py}`;
          })
          .join(' ') + ' Z',
      );
    }
  }
  return parts.join(' ');
}

export function lineGeometryToSvgPath(
  geometry: GeoLineGeometry,
  proj: (lon: number, lat: number) => [number, number],
): string {
  const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
  const parts: string[] = [];
  for (const line of lines) {
    if (line.length < 2) continue;
    parts.push(
      line
        .map(([lo, la], i) => {
          const [px, py] = proj(lo, la);
          return `${i === 0 ? 'M' : 'L'}${px},${py}`;
        })
        .join(' '),
    );
  }
  return parts.join(' ');
}

export function geometryIntersectsBbox(
  geometry: GeoAreaGeometry | GeoLineGeometry,
  lonMin: number,
  lonMax: number,
  latMin: number,
  latMax: number,
  padDeg = 4,
): boolean {
  const minX = lonMin - padDeg;
  const maxX = lonMax + padDeg;
  const minY = latMin - padDeg;
  const maxY = latMax + padDeg;

  let gMinX = Infinity;
  let gMaxX = -Infinity;
  let gMinY = Infinity;
  let gMaxY = -Infinity;

  const visitLine = (pts: GeoPosition[]) => {
    for (const [lo, la] of pts) {
      if (lo < gMinX) gMinX = lo;
      if (lo > gMaxX) gMaxX = lo;
      if (la < gMinY) gMinY = la;
      if (la > gMaxY) gMaxY = la;
    }
  };

  if (geometry.type === 'LineString') {
    visitLine(geometry.coordinates);
  } else if (geometry.type === 'MultiLineString') {
    for (const line of geometry.coordinates) visitLine(line);
  } else if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates) visitLine(ring);
  } else {
    for (const poly of geometry.coordinates) {
      for (const ring of poly) visitLine(ring);
    }
  }

  return gMaxX >= minX && gMinX <= maxX && gMaxY >= minY && gMinY <= maxY;
}
