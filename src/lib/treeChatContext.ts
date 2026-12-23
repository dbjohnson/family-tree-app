import type { FamilyTreeData, MediaItem, Person } from '../types/familyTree.ts';
import { extractYear, formatLifespan, formatShortPlace, isDocumentMedia, isVideoMedia } from './dates.ts';
import { getActiveFamilyContent } from './familyContent.ts';
import { getNoteBody } from './noteFormat.ts';
import {
  buildGrandparentalLineIndex,
  computeTreeStats,
  describeRelationship,
  getImmediateRelatives,
} from './relationships.ts';
import { getMediaBacklinks } from './treeOps.ts';
import type { TreeViewMode } from './treeLayout.ts';
import type { ActiveSection, DataSubTab } from './urlState.ts';

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface TreeChatUiContext {
  section: ActiveSection;
  dataTab: DataSubTab;
  viewMode: TreeViewMode;
  focusPersonId: string;
  selectedPersonId: string | null;
  historyPersonId: string | null;
}

export const MAX_CHAT_CONTEXT_CHARS = 14_000;

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'between', 'born', 'by', 'can',
  'could', 'did', 'do', 'does', 'find', 'for', 'from', 'get', 'go', 'has', 'have', 'he', 'help',
  'her', 'here', 'him', 'his', 'how', 'i', 'in', 'into', 'is', 'it', 'its', 'me', 'my', 'navigate',
  'of', 'on', 'open', 'or', 'our', 'person', 'people', 'please', 'related', 'relationship', 'see',
  'she', 'show', 'take', 'tell', 'that', 'the', 'their', 'them', 'there', 'they', 'this', 'to',
  'tree', 'us', 'view', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'with',
  'would', 'you', 'your',
]);

function cleanSnippet(raw: string, maxLen = 180): string {
  const plain = raw
    .replace(/\[([^\]]+)\]\((?:person|media|https?):[^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/#+\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen - 3).replace(/\s+\S*$/, '')}...`;
}

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ''))
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function formatPersonLink(person: Person): string {
  return `[${person.fullName}](person:${person.id})`;
}

function formatPersonSummaryLine(
  data: FamilyTreeData,
  person: Person,
  rootId: string,
  includeDetails = true,
): string {
  const parts: string[] = [];
  const life = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
  const nick = person.nickname ? ` "${person.nickname}"` : '';
  parts.push(`${formatPersonLink(person)}${nick}${life ? ` (${life})` : ''}`);

  const relToRoot = rootId && rootId !== person.id ? describeRelationship(data, rootId, person.id) : null;
  if (relToRoot) parts.push(`rel to root: ${relToRoot}`);

  if (person.birth?.date || person.birth?.place) {
    parts.push(`b. ${[person.birth.date, formatShortPlace(person.birth.place)].filter(Boolean).join(', ')}`);
  }
  if (person.death?.deceased && (person.death.date || person.death.place || person.death.cause)) {
    const deathParts = [person.death.date, formatShortPlace(person.death.place)].filter(Boolean).join(', ');
    parts.push(`d. ${deathParts || 'deceased'}${person.death.cause ? ` (cause: ${person.death.cause})` : ''}`);
  } else if (!person.death?.deceased) {
    parts.push('living');
  }

  if (includeDetails) {
    const imm = getImmediateRelatives(data, person.id);
    const parentList = [imm.parents.father, imm.parents.mother]
      .filter((p): p is Person => Boolean(p))
      .map(formatPersonLink);
    if (parentList.length > 0) parts.push(`parents: ${parentList.join(', ')}`);

    const spouseList = imm.spouses
      .map((s) => s.person)
      .filter((p): p is Person => Boolean(p))
      .map(formatPersonLink);
    if (spouseList.length > 0) parts.push(`spouses: ${spouseList.join(', ')}`);

    const childList = imm.spouses.flatMap((s) => s.children).slice(0, 8).map(formatPersonLink);
    if (childList.length > 0) {
      const totalChildren = imm.spouses.reduce((sum, s) => sum + s.children.length, 0);
      parts.push(`children(${totalChildren}): ${childList.join(', ')}`);
    }

    if (person.media.length > 0) {
      parts.push(`media: ${person.media.length}`);
    }

    const firstNote = person.notes.map((n) => getNoteBody(n)).find((b) => b.trim().length > 0);
    if (firstNote) {
      parts.push(`note: ${cleanSnippet(firstNote, 150)}`);
    }
  }

  return `- ${parts.join(' | ')}`;
}

function scorePerson(
  person: Person,
  tokens: string[],
  rawLower: string,
  lineLabels: string[],
  wantsEarliest: boolean,
  wantsLiving: boolean,
  wantsMilitary: boolean,
  wantsImmigrant: boolean,
): number {
  let score = 0;
  const fullLower = person.fullName.toLowerCase();
  const givenLower = person.givenName.toLowerCase();
  const surnameLower = person.surname.toLowerCase();
  const nickLower = (person.nickname || '').toLowerCase();

  if (fullLower.length >= 4 && rawLower.includes(fullLower)) {
    score += 120;
  }
  if (nickLower.length >= 3 && rawLower.includes(nickLower)) {
    score += 70;
  }
  if (nickLower && surnameLower && rawLower.includes(`${nickLower} ${surnameLower}`)) {
    score += 110;
  }

  const birthStr = `${person.birth?.date || ''} ${person.birth?.place || ''}`.toLowerCase();
  const deathStr = `${person.death?.date || ''} ${person.death?.place || ''} ${person.death?.cause || ''} ${person.burial?.place || ''}`.toLowerCase();
  const resiStr = person.residences.map((r) => `${r.date || ''} ${r.place || ''}`).join(' ').toLowerCase();
  const eventStr = person.events
    .map((e) => `${e.type || ''} ${e.description || ''} ${e.date || ''} ${e.place || ''}`)
    .join(' ')
    .toLowerCase();
  const noteStr = person.notes
    .map((n) => getNoteBody(n))
    .join(' ')
    .toLowerCase();
  const linesStr = lineLabels.join(' ').toLowerCase();

  let matchedTokens = 0;
  for (const tok of tokens) {
    let tokScore = 0;
    if (surnameLower === tok) tokScore = Math.max(tokScore, 34);
    else if (givenLower.split(/\s+/).includes(tok)) tokScore = Math.max(tokScore, 30);
    else if (nickLower === tok) tokScore = Math.max(tokScore, 34);
    else if (fullLower.includes(tok)) tokScore = Math.max(tokScore, 22);

    if (linesStr.includes(tok)) tokScore = Math.max(tokScore, 20);
    if (birthStr.includes(tok) || deathStr.includes(tok)) tokScore = Math.max(tokScore, 14);
    if (resiStr.includes(tok)) tokScore = Math.max(tokScore, 10);
    if (eventStr.includes(tok)) tokScore = Math.max(tokScore, 12);
    if (noteStr.includes(tok)) tokScore = Math.max(tokScore, 7);

    if (tokScore > 0) {
      matchedTokens += 1;
      score += tokScore;
    }
  }

  // Reward matching multiple distinct query tokens (e.g., first + last name)
  if (matchedTokens >= 2) {
    score += matchedTokens * 18;
  }

  if (wantsEarliest) {
    const by = extractYear(person.birth?.date);
    if (by && by < 1850) {
      score += Math.max(10, Math.round((1900 - by) / 8));
    }
  }
  if (wantsLiving && !person.death?.deceased) {
    score += 12;
  }
  if (wantsMilitary && /military|army|navy|war|soldier|veteran|regiment|infantry|confederate|union|revolution/.test(`${eventStr} ${noteStr}`)) {
    score += 28;
  }
  if (wantsImmigrant && /immigra|emigra|ship|passenger|arrival|ireland|italy|england|scotland|germany|france|quebec|canada|europe/.test(`${birthStr} ${noteStr}`)) {
    score += 22;
  }

  return score;
}

function scoreMediaItem(item: MediaItem, tokens: string[], rawLower: string, linkedNames: string): number {
  let score = 0;
  const titleLower = (item.title || '').toLowerCase();
  const fileLower = (item.filename || '').toLowerCase();
  const noteLower = (item.note || '').toLowerCase();
  const dateLower = (item.date || '').toLowerCase();
  const linkedLower = linkedNames.toLowerCase();

  if (rawLower.includes('video') && isVideoMedia(item)) score += 28;
  if ((rawLower.includes('document') || rawLower.includes('letter') || rawLower.includes('census')) && isDocumentMedia(item)) {
    score += 18;
  }
  if ((rawLower.includes('photo') || rawLower.includes('picture')) && !isVideoMedia(item) && !isDocumentMedia(item)) {
    score += 10;
  }

  for (const tok of tokens) {
    if (titleLower.includes(tok)) score += 24;
    else if (linkedLower.includes(tok)) score += 16;
    else if (noteLower.includes(tok) || dateLower.includes(tok) || fileLower.includes(tok)) score += 10;
  }
  return score;
}

/**
 * Builds a compact, grounded context snapshot of the active family tree tailored to
 * the user's current question and UI state. Stays strictly within a small token budget
 * and never hardcodes any family-specific names or places.
 */
export function buildTreeChatContext(
  data: FamilyTreeData,
  ui: TreeChatUiContext,
  recentMessages: ChatHistoryTurn[],
): string {
  const familyContent = getActiveFamilyContent();
  const stats = computeTreeStats(data);
  const rootId = data.meta.rootPersonId;
  const rootPerson = rootId ? data.people[rootId] : undefined;
  const focusPerson = ui.focusPersonId ? data.people[ui.focusPersonId] : undefined;
  const selectedPerson = ui.selectedPersonId ? data.people[ui.selectedPersonId] : undefined;
  const gpIndex = rootId ? buildGrandparentalLineIndex(data, rootId) : null;

  const userTexts = recentMessages
    .filter((m) => m.role === 'user')
    .slice(-3)
    .map((m) => m.text);
  const latestQuery = userTexts[userTexts.length - 1] || '';
  const combinedQuery = userTexts.join(' ');
  const rawLower = combinedQuery.toLowerCase();
  const tokens = tokenizeQuery(combinedQuery);

  const wantsEarliest = /\b(earliest|oldest|first|furthest|farthest|origin|origins|begin|started)\b/.test(rawLower);
  const wantsLiving = /\b(living|alive|current|youngest)\b/.test(rawLower);
  const wantsMilitary = /\b(military|war|veteran|soldier|army|navy|civil war|revolution|wwi|wwii|world war)\b/.test(rawLower);
  const wantsImmigrant = /\b(immigra|emigra|came from|country|countries|europe|ireland|italy|england|scotland|france|germany|canada|quebec|migrat)\b/.test(rawLower);
  const wantsMedia = /\b(photo|photos|picture|pictures|video|videos|document|documents|letter|letters|census|tribute|interview|media|record|records)\b/.test(rawLower);

  const sections: string[] = [];

  // 1. Archive overview & current UI state
  const overviewLines: string[] = [
    `Archive: ${data.meta.title || familyContent.config.title}`,
    `Totals: ${stats.totalPeople} people (${stats.livingCount} living, ${stats.deceasedCount} deceased), ${stats.totalFamilies} families, ${stats.totalMedia} media (${stats.photoCount} photos, ${stats.documentCount} documents/videos), ${stats.totalSources} sources.`,
  ];
  if (stats.earliestBirthYear && stats.earliestPerson) {
    overviewLines.push(
      `Earliest recorded birth: ${stats.earliestBirthYear} (${formatPersonLink(stats.earliestPerson)}). Latest birth year: ${stats.latestBirthYear ?? 'unknown'}.`,
    );
  }
  if (stats.topSurnames.length > 0) {
    overviewLines.push(
      `Top surnames: ${stats.topSurnames.slice(0, 10).map((s) => `${s.surname} (${s.count})`).join(', ')}.`,
    );
  }
  if (stats.topPlaces.length > 0) {
    overviewLines.push(
      `Top places: ${stats.topPlaces.slice(0, 8).map((p) => `${p.place} (${p.count})`).join('; ')}.`,
    );
  }
  if (gpIndex && gpIndex.lines.length > 0) {
    overviewLines.push(
      `Grandparental lines from root: ${gpIndex.lines.map((l) => `${l.label} (${formatPersonLink(data.people[l.grandparentId])})`).join(', ')}.`,
    );
  }
  if (familyContent.config.historyTracks && familyContent.config.historyTracks.length > 0) {
    overviewLines.push(
      `Authored history tracks: ${familyContent.config.historyTracks.map((t) => t.label).join(', ')}.`,
    );
  }
  overviewLines.push(
    `Current screen: section=${ui.section}${ui.section === 'data' ? ` (tab=${ui.dataTab})` : ''}, treeView=${ui.viewMode}, root=${rootPerson ? formatPersonLink(rootPerson) : 'none'}, focused=${focusPerson ? formatPersonLink(focusPerson) : 'none'}${selectedPerson ? `, openProfile=${formatPersonLink(selectedPerson)}` : ''}.`,
  );
  sections.push(`ARCHIVE OVERVIEW\n${overviewLines.join('\n')}`);

  // 2. Active context people (root, focused, selected)
  const pinnedIds = new Set<string>();
  const pinnedLines: string[] = [];
  for (const [label, person] of [
    ['Root person', rootPerson],
    ['Focused in tree', focusPerson],
    ['Open profile', selectedPerson],
  ] as const) {
    if (!person || pinnedIds.has(person.id)) continue;
    pinnedIds.add(person.id);
    pinnedLines.push(`${label}: ${formatPersonSummaryLine(data, person, rootId, true).slice(2)}`);
  }
  if (pinnedLines.length > 0) {
    sections.push(`ACTIVE PEOPLE ON SCREEN\n${pinnedLines.map((l) => `- ${l}`).join('\n')}`);
  }

  // 3. Ranked matching people from the tree
  const scoredPeople: Array<{ person: Person; score: number }> = [];
  for (const person of Object.values(data.people)) {
    const lines = gpIndex?.personLines.get(person.id)?.map((l) => l.label) || [];
    const sc = scorePerson(
      person,
      tokens,
      rawLower,
      lines,
      wantsEarliest,
      wantsLiving,
      wantsMilitary,
      wantsImmigrant,
    );
    if (sc > 0) {
      scoredPeople.push({ person, score: sc });
    }
  }
  scoredPeople.sort((a, b) => b.score - a.score || a.person.fullName.localeCompare(b.person.fullName));
  const topPeople = scoredPeople.slice(0, 22).map((x) => x.person);

  // If no tokens matched (e.g. a general question like "who is in this tree?"), include root's immediate family + earliest ancestors
  if (topPeople.length === 0) {
    const fallbackIds = new Set<string>(pinnedIds);
    if (rootPerson) {
      const imm = getImmediateRelatives(data, rootPerson.id);
      for (const rel of [
        imm.parents.father,
        imm.parents.mother,
        ...imm.siblings,
        ...imm.spouses.map((s) => s.person),
        ...imm.spouses.flatMap((s) => s.children),
      ]) {
        if (rel && !fallbackIds.has(rel.id)) {
          fallbackIds.add(rel.id);
          topPeople.push(rel);
        }
      }
    }
    const earliestList = Object.values(data.people)
      .filter((p) => extractYear(p.birth?.date) !== undefined)
      .sort((a, b) => (extractYear(a.birth?.date) ?? 9999) - (extractYear(b.birth?.date) ?? 9999))
      .slice(0, 6);
    for (const p of earliestList) {
      if (!fallbackIds.has(p.id)) {
        fallbackIds.add(p.id);
        topPeople.push(p);
      }
    }
  }

  if (topPeople.length > 0) {
    const matchLines = topPeople.map((p, idx) =>
      formatPersonSummaryLine(data, p, rootId, idx < 12),
    );
    sections.push(`MATCHING PEOPLE IN TREE\n${matchLines.join('\n')}`);
  }

  // 4. Exact kinship relationships between top matched people (prevents LLM kinship mistakes)
  const kinshipLines: string[] = [];
  const topStrong = scoredPeople.filter((x) => x.score >= 30).slice(0, 4).map((x) => x.person);
  if (topStrong.length >= 2) {
    for (let i = 0; i < topStrong.length; i++) {
      for (let j = i + 1; j < topStrong.length; j++) {
        const a = topStrong[i];
        const b = topStrong[j];
        const relAB = describeRelationship(data, a.id, b.id);
        const relBA = describeRelationship(data, b.id, a.id);
        if (relAB) {
          kinshipLines.push(
            `- Relative to ${a.fullName}, ${b.fullName} is: ${relAB}${relBA ? ` (and relative to ${b.fullName}, ${a.fullName} is: ${relBA})` : ''}`,
          );
        }
      }
    }
  }
  if (focusPerson && topStrong.length >= 1 && topStrong[0].id !== focusPerson.id) {
    const rel = describeRelationship(data, focusPerson.id, topStrong[0].id);
    if (rel) {
      kinshipLines.push(`- Relative to focused person ${focusPerson.fullName}, ${topStrong[0].fullName} is: ${rel}`);
    }
  }
  if (kinshipLines.length > 0) {
    sections.push(`COMPUTED KINSHIP\n${kinshipLines.slice(0, 6).join('\n')}`);
  }

  // 5. Relevant media / videos / documents
  const mediaList = Object.values(data.media);
  if (mediaList.length > 0 && (wantsMedia || tokens.length > 0)) {
    const backlinks = getMediaBacklinks(data);
    const scoredMedia = mediaList
      .map((item) => {
        const linked = (backlinks.get(item.id) || []).map((p) => p.fullName).join(', ');
        return { item, linked, score: scoreMediaItem(item, tokens, rawLower, linked) };
      })
      .filter((x) => x.score >= (wantsMedia ? 10 : 20))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    if (scoredMedia.length > 0) {
      const mLines = scoredMedia.map(({ item, linked }) => {
        const kind = isVideoMedia(item) ? 'VIDEO' : isDocumentMedia(item) ? 'DOC' : 'PHOTO';
        return `- [${item.title || item.filename}](media:${item.id}) (${kind}${item.date ? `, ${item.date}` : ''}${linked ? `; linked: ${linked}` : ''})`;
      });
      sections.push(`MATCHING MEDIA\n${mLines.join('\n')}`);
    }
  }

  // 6. Relevant authored history narrative excerpts (if present)
  const narratives = Object.entries(familyContent.narratives || {});
  if (narratives.length > 0 && latestQuery.trim().length > 0) {
    const excerptHits: Array<{ score: number; text: string }> = [];
    for (const [trackId, md] of narratives) {
      if (!md) continue;
      const blocks = md.split(/\n(?=##\s+)/);
      for (const block of blocks) {
        const lower = block.toLowerCase();
        let sc = 0;
        for (const tok of tokens) {
          if (lower.includes(tok)) sc += 10;
        }
        if (sc >= 20) {
          const firstLine = block.split('\n')[0].replace(/^#+\s*/, '').trim();
          excerptHits.push({
            score: sc,
            text: `- (${trackId}) ${firstLine}: ${cleanSnippet(block.slice(firstLine.length + 3), 240)}`,
          });
        }
      }
    }
    excerptHits.sort((a, b) => b.score - a.score);
    if (excerptHits.length > 0) {
      sections.push(`HISTORY EXCERPTS\n${excerptHits.slice(0, 4).map((h) => h.text).join('\n')}`);
    }
  }

  const combined = sections.join('\n\n');
  if (combined.length <= MAX_CHAT_CONTEXT_CHARS) return combined;
  return `${combined.slice(0, MAX_CHAT_CONTEXT_CHARS - 20)}\n...(truncated)`;
}

export function buildChatStarterPrompts(data: FamilyTreeData, focusPersonId: string): string[] {
  const focus = focusPersonId ? data.people[focusPersonId] : undefined;
  const root = data.meta.rootPersonId ? data.people[data.meta.rootPersonId] : undefined;
  const target = focus || root;
  const prompts: string[] = [
    'Who are the earliest ancestors in this tree?',
    target ? `Tell me about ${target.fullName} and their family` : 'Give me an overview of this tree',
    'How do I navigate the tree, history, and photos?',
  ];
  const stats = computeTreeStats(data);
  if (stats.topPlaces.length > 0) {
    const samplePlace = stats.topPlaces[0].place.split(',')[0].trim();
    if (samplePlace) {
      prompts.push(`Who lived in ${samplePlace}?`);
    }
  }
  return prompts.slice(0, 4);
}
