const CONTRIBUTOR_STORAGE_KEY = 'family-tree-contributor-name';
const MAX_CONTRIBUTOR_NAME_LENGTH = 80;

export function normalizeContributorName(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_CONTRIBUTOR_NAME_LENGTH);
}

export function readStoredContributorName(): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return normalizeContributorName(localStorage.getItem(CONTRIBUTOR_STORAGE_KEY));
  } catch {
    return '';
  }
}

export function storeContributorName(name: string): string {
  const normalized = normalizeContributorName(name);
  if (typeof localStorage !== 'undefined') {
    try {
      if (normalized) {
        localStorage.setItem(CONTRIBUTOR_STORAGE_KEY, normalized);
      } else {
        localStorage.removeItem(CONTRIBUTOR_STORAGE_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }
  }
  return normalized;
}

export function getContributorHeaders(name: string | null | undefined): Record<string, string> {
  const normalized = normalizeContributorName(name);
  if (!normalized) return {};
  return { 'X-Contributor-Name': encodeURIComponent(normalized) };
}

export function decodeContributorHeader(raw: string | string[] | null | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return '';
  try {
    return normalizeContributorName(decodeURIComponent(value));
  } catch {
    return normalizeContributorName(value);
  }
}
