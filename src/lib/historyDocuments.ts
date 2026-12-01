import { getActiveFamilyContent } from './familyContent.ts';
import type {
  HistoryDocumentItem,
  HistoryDocumentPlateSpec,
} from '../types/familyContent.ts';

export type { HistoryDocumentItem, HistoryDocumentPlateSpec };

export function getHistoryDocumentPlates(): Record<string, HistoryDocumentPlateSpec> {
  return getActiveFamilyContent().documents.plates;
}

export function matchHistoryDocumentPlateIds(headingText: string): string[] {
  const clean = headingText.trim();
  const matched: string[] = [];
  for (const rule of getActiveFamilyContent().documents.headingRules) {
    let re: RegExp;
    try {
      re = new RegExp(rule.pattern, rule.flags ?? 'i');
    } catch {
      continue;
    }
    if (re.test(clean)) {
      for (const id of rule.plateIds) {
        if (!matched.includes(id)) matched.push(id);
      }
    }
  }
  return matched;
}

export function extractReferencedEntityIds(markdown: string): Set<string> {
  const ids = new Set<string>();
  const re = /\]\((?:person|media):([A-Za-z0-9_-]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    ids.add(match[1]);
  }
  return ids;
}
