import { getActiveFamilyContent } from './familyContent.ts';
import type {
  HistoryInsetMapSpec,
  InsetLineColorSpec,
  InsetMapArc,
  InsetMapPin,
  InsetMapRegion,
} from '../types/familyContent.ts';

export type LineColorKey = string;
export type {
  HistoryInsetMapSpec,
  InsetLineColorSpec,
  InsetMapArc,
  InsetMapPin,
  InsetMapRegion,
};

export const EVENT_MARKER_COLOR = '#3B3A37';

const FALLBACK_LINE_COLORS: InsetLineColorSpec[] = [
  { label: 'Line 1', color: '#2C5B46', pillDot: '#68C49C' },
  { label: 'Line 2', color: '#2B5B78', pillDot: '#6CB5DF' },
  { label: 'Line 3', color: '#A6721B', pillDot: '#E5B75B' },
  { label: 'Line 4', color: '#9E3E31', pillDot: '#E38472' },
];

export function getInsetLineColors(): Record<string, InsetLineColorSpec> {
  return getActiveFamilyContent().insetMaps.lineColors;
}

export function resolveInsetLineColor(key: string, index = 0): InsetLineColorSpec {
  const configured = getActiveFamilyContent().insetMaps.lineColors[key];
  if (configured) return configured;
  const fallback = FALLBACK_LINE_COLORS[index % FALLBACK_LINE_COLORS.length];
  return {
    label: key.charAt(0).toUpperCase() + key.slice(1),
    color: fallback.color,
    pillDot: fallback.pillDot,
  };
}

export function getHistoryInsetMaps(): Record<string, HistoryInsetMapSpec> {
  return getActiveFamilyContent().insetMaps.maps;
}

export function matchHistoryInsetMapId(headingText: string): string | null {
  const clean = headingText.trim();
  for (const rule of getActiveFamilyContent().insetMaps.headingRules) {
    let re: RegExp;
    try {
      re = new RegExp(rule.pattern, rule.flags ?? 'i');
    } catch {
      continue;
    }
    if (re.test(clean)) return rule.mapId;
  }
  return null;
}
