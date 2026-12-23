import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BookOpen,
  Check,
  Edit3,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Play,
  Plus,
  Search,
  User,
} from 'lucide-react';
import type { Citation, FamilyTreeData, MediaItem, Person, SourceRecord } from '../types/familyTree.ts';
import { formatMediaUrl, getMediaAssetUrl, isDocumentMedia, isVideoMedia } from '../lib/dates.ts';
import { getResearchArchiveForUrl } from '../lib/treeOps.ts';
import { sanitizeLinkUrl } from '../lib/noteFormat.ts';
import type { LightboxMediaEntry } from './MediaLightbox.tsx';

interface SourcesViewProps {
  data: FamilyTreeData;
  selectedSourceId?: string | null;
  search?: string;
  onSelectSource?: (sourceId: string | null) => void;
  onChangeSearch?: (search: string) => void;
  onSelectPerson: (personId: string) => void;
  onOpenMedia: (item: MediaItem, gallery?: LightboxMediaEntry[]) => void;
  onRequireContributor?: (action: (author: string) => void) => void;
  onUpdateSource?: (sourceId: string, patch: Partial<SourceRecord>) => void;
  onCreateSource?: (draft: { abbr: string; title: string; text?: string }) => void;
}

interface SourceLinkEntry {
  url: string;
  label: string;
  host: string;
  people: string[];
  isPublicArchive: boolean;
}

interface SourceMediaEntry {
  item: MediaItem;
  people: string[];
}

interface SourceUsage {
  count: number;
  people: Map<string, Person>;
  links: SourceLinkEntry[];
  media: SourceMediaEntry[];
}

function stripSimpleHtml(str: string): string {
  return str.replace(/<\/?(?:i|b|u|em|strong|br\s*\/?)>/gi, '');
}

function extractUrlHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

function isPublicArchiveHost(host: string): boolean {
  const h = host.toLowerCase();
  return !h.includes('ancestry.com') && !h.includes('ancestry.co');
}

export const SourcesView: React.FC<SourcesViewProps> = ({
  data,
  selectedSourceId: controlledSourceId,
  search: controlledSearch,
  onSelectSource,
  onChangeSearch,
  onSelectPerson,
  onOpenMedia,
  onRequireContributor,
  onUpdateSource,
  onCreateSource,
}) => {
  const [localSearch, setLocalSearch] = useState('');
  const [localSelectedSourceId, setLocalSelectedSourceId] = useState<string | null>(
    Object.keys(data.sources)[0] || null,
  );
  const search = controlledSearch ?? localSearch;
  const setSearch = onChangeSearch ?? setLocalSearch;
  const selectedSourceId =
    controlledSourceId !== undefined ? controlledSourceId : localSelectedSourceId;
  const setSelectedSourceId = onSelectSource ?? setLocalSelectedSourceId;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ abbr: '', title: '', text: '' });
  const [creating, setCreating] = useState(false);
  const [showAllLinks, setShowAllLinks] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(Boolean(controlledSourceId));

  // Sync mobile detail pane if a specific source is deep-linked
  useEffect(() => {
    if (controlledSourceId) {
      setMobileDetailOpen(true);
    }
  }, [controlledSourceId]);

  // Reset expanded links when switching sources
  useEffect(() => {
    setShowAllLinks(false);
  }, [selectedSourceId]);

  // Aggregate citing people, external links, and linked media per source
  const usageBySource = useMemo(() => {
    const accum = new Map<
      string,
      {
        count: number;
        people: Map<string, Person>;
        links: Map<string, { label: string; people: Set<string> }>;
        media: Map<string, { item: MediaItem; people: Set<string> }>;
      }
    >();

    const ensure = (sourceId: string) => {
      let entry = accum.get(sourceId);
      if (!entry) {
        entry = {
          count: 0,
          people: new Map(),
          links: new Map(),
          media: new Map(),
        };
        accum.set(sourceId, entry);
      }
      return entry;
    };

    const addUrl = (sourceId: string, rawUrl: string, rawLabel?: string, personName?: string) => {
      const safeUrl = sanitizeLinkUrl(rawUrl.trim());
      if (!safeUrl) return;
      const entry = ensure(sourceId);
      const existing = entry.links.get(safeUrl);
      const cleanLabel = rawLabel?.trim() || '';
      if (!existing) {
        const people = new Set<string>();
        if (personName) people.add(personName);
        entry.links.set(safeUrl, {
          label: cleanLabel || extractUrlHost(safeUrl),
          people,
        });
      } else {
        if (cleanLabel && cleanLabel.length > existing.label.length) {
          existing.label = cleanLabel;
        }
        if (personName) existing.people.add(personName);
      }
    };

    const processCitation = (c: Citation, linkedPeople: Person[]) => {
      const entry = ensure(c.sourceId);
      entry.count++;
      for (const p of linkedPeople) entry.people.set(p.id, p);
      const labelNames = linkedPeople.map((p) => p.fullName);

      for (const wt of c.webTags || []) {
        if (!wt.url) continue;
        if (labelNames.length > 0) {
          for (const pn of labelNames) addUrl(c.sourceId, wt.url, wt.name, pn);
        } else {
          addUrl(c.sourceId, wt.url, wt.name);
        }
      }

      for (const mr of c.mediaRefs || []) {
        const item = data.media[mr.mediaId];
        if (!item) continue;
        let medEntry = entry.media.get(item.id);
        if (!medEntry) {
          medEntry = { item, people: new Set<string>() };
          entry.media.set(item.id, medEntry);
        }
        for (const pn of labelNames) medEntry.people.add(pn);
        if (item.sourceUrl) {
          if (labelNames.length > 0) {
            for (const pn of labelNames) {
              addUrl(c.sourceId, item.sourceUrl, item.sourceLabel || item.title, pn);
            }
          } else {
            addUrl(c.sourceId, item.sourceUrl, item.sourceLabel || item.title);
          }
        }
      }
    };

    // Extract any direct URLs embedded in source titles or notes
    const urlRegex = /https?:\/\/[^\s)<>,"']+/gi;
    for (const s of Object.values(data.sources)) {
      const rawText = `${stripSimpleHtml(s.title)} ${s.text || ''}`;
      for (const match of rawText.match(urlRegex) || []) {
        const cleaned = match.replace(/[.,;:]+$/, '');
        addUrl(s.id, cleaned, s.abbr);
      }
    }

    for (const p of Object.values(data.people)) {
      const allCits = [
        ...p.nameCitations,
        ...p.citations,
        ...(p.birth?.citations || []),
        ...(p.death?.citations || []),
        ...(p.burial?.citations || []),
        ...p.residences.flatMap((r) => r.citations || []),
        ...p.events.flatMap((e) => e.citations || []),
      ];
      for (const c of allCits) processCitation(c, [p]);
    }

    for (const f of Object.values(data.families)) {
      const spouses: Person[] = [];
      if (f.husbandId && data.people[f.husbandId]) spouses.push(data.people[f.husbandId]);
      if (f.wifeId && data.people[f.wifeId]) spouses.push(data.people[f.wifeId]);
      for (const c of f.marriage?.citations || []) {
        processCitation(c, spouses);
      }
    }

    const out = new Map<string, SourceUsage>();
    for (const [sid, acc] of accum.entries()) {
      const links: SourceLinkEntry[] = [...acc.links.entries()]
        .map(([url, info]) => {
          const host = extractUrlHost(url);
          return {
            url,
            label: info.label,
            host,
            people: [...info.people].sort((a, b) => a.localeCompare(b)),
            isPublicArchive: isPublicArchiveHost(host),
          };
        })
        .sort((a, b) => {
          if (a.isPublicArchive !== b.isPublicArchive) return a.isPublicArchive ? -1 : 1;
          return b.people.length - a.people.length || a.label.localeCompare(b.label);
        });

      const media: SourceMediaEntry[] = [...acc.media.values()]
        .map((m) => ({
          item: m.item,
          people: [...m.people].sort((a, b) => a.localeCompare(b)),
        }))
        .sort((a, b) => a.item.title.localeCompare(b.item.title));

      out.set(sid, {
        count: acc.count,
        people: acc.people,
        links,
        media,
      });
    }
    return out;
  }, [data]);

  const sourcesList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(data.sources)
      .filter((s) =>
        q ? `${s.abbr} ${s.title} ${s.id}`.toLowerCase().includes(q) : true,
      )
      .sort((a, b) => (usageBySource.get(b.id)?.count || 0) - (usageBySource.get(a.id)?.count || 0));
  }, [data.sources, search, usageBySource]);

  const effectiveSourceId =
    selectedSourceId && data.sources[selectedSourceId]
      ? selectedSourceId
      : sourcesList[0]?.id || Object.keys(data.sources)[0] || null;
  const activeSource = effectiveSourceId ? data.sources[effectiveSourceId] : undefined;
  const activeUsage = activeSource ? usageBySource.get(activeSource.id) : undefined;
  const totalSources = Object.keys(data.sources).length;

  const activeImageGallery = useMemo<LightboxMediaEntry[]>(() => {
    if (!activeUsage) return [];
    return activeUsage.media
      .filter((m) => !isDocumentMedia(m.item) && !isVideoMedia(m.item))
      .map((m) => ({
        item: m.item,
        contextNote: m.people.length > 0 ? m.people.slice(0, 4).join(', ') : undefined,
      }));
  }, [activeUsage]);

  const guardEdit = (action: () => void) => {
    if (onRequireContributor) {
      onRequireContributor(() => action());
    } else {
      action();
    }
  };

  const startEdit = (s: SourceRecord) => {
    guardEdit(() => {
      setDraft({
        abbr: s.abbr,
        title: stripSimpleHtml(s.title),
        text: s.text || '',
      });
      setEditing(true);
      setCreating(false);
    });
  };

  const visibleLinks = activeUsage
    ? showAllLinks
      ? activeUsage.links
      : activeUsage.links.slice(0, 8)
    : [];

  return (
    <div className="flex h-full bg-[#F6F2EA]">
      {/* Left Source List (full-width on mobile until a source is opened) */}
      <div
        className={`${
          mobileDetailOpen || creating ? 'hidden md:flex' : 'flex w-full'
        } shrink-0 flex-col border-r border-[#E2DACB] bg-[#FAF6EE] md:w-80 lg:w-96`}
      >
        <div className="border-b border-[#E5DEC9] p-3.5 sm:p-4">
          <div className="flex items-center justify-between">
            <h1 className="font-display text-xl font-bold text-[#1E2420] sm:text-2xl">Sources</h1>
            {onCreateSource && (
              <button
                type="button"
                onClick={() =>
                  guardEdit(() => {
                    setCreating(true);
                    setEditing(false);
                    setMobileDetailOpen(true);
                    setDraft({ abbr: '', title: '', text: '' });
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#2C5B46] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#224837]"
              >
                <Plus className="h-3.5 w-3.5" /> New
              </button>
            )}
          </div>
          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#7D847E]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${totalSources} sources...`}
              className="w-full bg-transparent text-base outline-none sm:text-xs"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {sourcesList.map((s) => {
            const usage = usageBySource.get(s.id);
            const active = s.id === effectiveSourceId && !creating;
            const mediaCount = usage?.media.length || 0;
            const linkCount = usage?.links.length || 0;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSelectedSourceId(s.id);
                  setEditing(false);
                  setCreating(false);
                  setMobileDetailOpen(true);
                }}
                className={`mb-1 flex w-full items-start justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition ${
                  active ? 'bg-[#2C5B46] text-white shadow-xs' : 'hover:bg-[#EFE9DC]'
                }`}
              >
                <div className="min-w-0">
                  <div className={`truncate text-xs font-semibold ${active ? 'text-white' : 'text-[#1E2420]'}`}>
                    {s.abbr}
                  </div>
                  <div className={`mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10px] ${active ? 'text-white/75' : 'text-[#7A827C]'}`}>
                    <span>{usage?.people.size || 0} people</span>
                    {mediaCount > 0 && (
                      <span>· {mediaCount} {mediaCount === 1 ? 'image' : 'images'}</span>
                    )}
                    {linkCount > 0 && (
                      <span>· {linkCount} {linkCount === 1 ? 'link' : 'links'}</span>
                    )}
                  </div>
                </div>
                <span
                  className={`shrink-0 font-mono-code text-[10px] ${active ? 'text-white/70' : 'text-[#8D938E]'}`}
                >
                  {s.id}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Source Detail / Editor */}
      <div
        className={`${
          mobileDetailOpen || creating ? 'block' : 'hidden md:block'
        } min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-6`}
      >
        <div className="mb-3 md:hidden">
          <button
            type="button"
            onClick={() => {
              setMobileDetailOpen(false);
              setCreating(false);
              setEditing(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#2D3530]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Sources
          </button>
        </div>
        {creating || (editing && activeSource) ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (creating && onCreateSource) {
                onCreateSource(draft);
                setCreating(false);
              } else if (activeSource && onUpdateSource) {
                onUpdateSource(activeSource.id, draft);
                setEditing(false);
              }
            }}
            className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-6 shadow-xs"
          >
            <h2 className="font-display text-2xl font-bold text-[#1E2420]">
              {creating ? 'New Source Record' : `Edit ${activeSource?.id}`}
            </h2>
            <div>
              <label className="block text-xs font-semibold text-[#4E5751]">Short Name (ABBR)</label>
              <input
                required
                value={draft.abbr}
                onChange={(e) => setDraft((d) => ({ ...d, abbr: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-2 text-sm outline-none focus:border-[#2C5B46]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4E5751]">Full Title</label>
              <textarea
                rows={3}
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-2 text-sm outline-none focus:border-[#2C5B46]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4E5751]">Notes / Text</label>
              <textarea
                rows={3}
                value={draft.text}
                onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
                className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-2 text-xs outline-none focus:border-[#2C5B46]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setEditing(false);
                }}
                className="rounded-lg border border-[#D8D0C2] px-4 py-1.5 text-xs font-medium text-[#4E5751]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-[#2C5B46] px-4 py-1.5 text-xs font-semibold text-white"
              >
                <Check className="h-3.5 w-3.5" /> Save Source
              </button>
            </div>
          </form>
        ) : activeSource ? (
          <div className="mx-auto max-w-4xl space-y-5">
            {/* Source Header & Citation */}
            <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-6 shadow-xs">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-[#6B736D]">
                    <BookOpen className="h-4 w-4 text-[#2C5B46]" />
                    <span className="font-mono-code">{activeSource.id}</span>
                    {activeSource.repositoryId && data.repositories[activeSource.repositoryId] && (
                      <span>
                        Repository: {data.repositories[activeSource.repositoryId].name}
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1 font-display text-3xl font-bold text-[#1E2420]">
                    {activeSource.abbr}
                  </h2>
                </div>
                {onUpdateSource && (
                  <button
                    type="button"
                    onClick={() => startEdit(activeSource)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs font-medium text-[#37403A] hover:border-[#2C5B46] hover:text-[#2C5B46]"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit
                  </button>
                )}
              </div>

              <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#464E49]">
                <div>
                  <div className="font-semibold text-[#6B736D] uppercase">Full Citation</div>
                  <p className="mt-1">{stripSimpleHtml(activeSource.title)}</p>
                </div>
                {activeSource.text && (
                  <div>
                    <div className="font-semibold text-[#6B736D] uppercase">Notes</div>
                    <p className="mt-1 whitespace-pre-wrap">{activeSource.text}</p>
                  </div>
                )}
              </div>
            </div>

            {/* External Source Links */}
            {activeUsage && activeUsage.links.length > 0 && (
              <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[#646D67] uppercase">
                    <Link2 className="h-3.5 w-3.5 text-[#2C5B46]" />
                    Source Links ({activeUsage.links.length})
                  </h3>
                </div>
                <div className="space-y-1.5">
                  {visibleLinks.map((lnk) => {
                    const archived = getResearchArchiveForUrl(data, lnk.url);
                    return (
                      <div
                        key={lnk.url}
                        className="flex items-start justify-between gap-3 rounded-xl border border-[#E5DDD0] bg-[#FAF6EE] px-3 py-2 transition hover:border-[#2C5B46] hover:bg-white"
                      >
                        <a
                          href={lnk.url}
                          target="_blank"
                          rel="noreferrer"
                          className="group min-w-0 flex-1"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[#2C5B46] group-hover:underline">
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{lnk.label}</span>
                            <span className="rounded bg-[#EFE9DC] px-1.5 py-0.5 font-mono-code text-[10px] font-normal text-[#5C655F] no-underline">
                              {lnk.host}
                            </span>
                          </div>
                          {lnk.people.length > 0 && (
                            <div className="mt-0.5 truncate text-[11px] text-[#6B736D]">
                              {lnk.people.slice(0, 5).join(', ')}
                              {lnk.people.length > 5 ? ` +${lnk.people.length - 5} more` : ''}
                            </div>
                          )}
                        </a>
                        {archived && (
                          <a
                            href={formatMediaUrl(archived.file)}
                            target="_blank"
                            rel="noreferrer"
                            title={`Local archive saved ${archived.archivedAt.slice(0, 10)}${archived.captureSource === 'wayback' ? ' (via Wayback Machine)' : ''}`}
                            className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-[#C9DBD0] bg-[#EAF2ED] px-2 py-1 text-[11px] font-semibold text-[#2C5B46] transition hover:border-[#2C5B46] hover:bg-[#2C5B46] hover:text-white"
                          >
                            <Archive className="h-3 w-3" />
                            Archived
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
                {activeUsage.links.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setShowAllLinks((v) => !v)}
                    className="mt-2.5 text-xs font-medium text-[#2C5B46] hover:underline"
                  >
                    {showAllLinks
                      ? 'Show fewer links'
                      : `Show all ${activeUsage.links.length} links`}
                  </button>
                )}
              </div>
            )}

            {/* Linked Images & Document Scans */}
            {activeUsage && activeUsage.media.length > 0 && (
              <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
                <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[#646D67] uppercase">
                  <ImageIcon className="h-3.5 w-3.5 text-[#2C5B46]" />
                  Linked Images &amp; Scans ({activeUsage.media.length})
                </h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {activeUsage.media.map(({ item, people }) => {
                    const isDoc = isDocumentMedia(item);
                    const isVid = isVideoMedia(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          onOpenMedia(item, !isDoc && !isVid ? activeImageGallery : undefined)
                        }
                        className="group flex flex-col overflow-hidden rounded-xl border border-[#E2DACB] bg-[#FAF6EE] text-left transition hover:-translate-y-0.5 hover:border-[#2C5B46] hover:bg-white hover:shadow-sm"
                      >
                        <div className="relative h-28 w-full overflow-hidden bg-[#EFE9DC]">
                          {isDoc ? (
                            <div className="flex h-full flex-col items-center justify-center gap-1.5 p-3 text-[#8C4D2D]">
                              <FileText className="h-7 w-7 opacity-80" />
                              <span className="line-clamp-2 text-center font-display text-xs font-semibold">
                                {item.title}
                              </span>
                            </div>
                          ) : isVid ? (
                            <div className="relative flex h-full w-full items-center justify-center bg-[#1D211E]">
                              <video
                                src={getMediaAssetUrl(item)}
                                muted
                                playsInline
                                preload="metadata"
                                className="h-full w-full object-cover opacity-85"
                              />
                              <span className="pointer-events-none absolute flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white">
                                <Play className="ml-0.5 h-4 w-4" />
                              </span>
                            </div>
                          ) : (
                            <img
                              src={getMediaAssetUrl(item)}
                              alt={item.title}
                              loading="lazy"
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            />
                          )}
                          <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 rounded bg-[#1E2420]/70 px-1.5 py-0.5 font-mono-code text-[9px] font-medium text-white uppercase">
                            {isVid && <Film className="h-2.5 w-2.5" />}
                            {item.format}
                          </span>
                        </div>
                        <div className="p-2.5">
                          <div className="truncate text-xs font-semibold text-[#1E2420]">
                            {item.title}
                          </div>
                          {people.length > 0 && (
                            <div className="mt-0.5 truncate text-[10px] text-[#6B736D]">
                              {people.slice(0, 2).join(', ')}
                              {people.length > 2 ? ` +${people.length - 2}` : ''}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Linked People */}
            <div className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
              <h3 className="mb-3 text-xs font-semibold tracking-wider text-[#646D67] uppercase">
                People citing this source ({activeUsage?.people.size || 0})
              </h3>
              <div className="flex flex-wrap gap-2">
                {[...(activeUsage?.people.values() || [])]
                  .sort((a, b) => a.fullName.localeCompare(b.fullName))
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectPerson(p.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2DACB] bg-[#FAF6EE] px-2.5 py-1.5 text-xs font-medium text-[#1E2420] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                    >
                      <User className="h-3.5 w-3.5 text-[#6B736D]" />
                      {p.fullName}
                    </button>
                  ))}
                {(!activeUsage || activeUsage.people.size === 0) && (
                  <div className="text-xs text-[#7D847E]">No citations reference this source yet.</div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="py-20 text-center text-sm text-[#7D847E]">Select a source to inspect.</div>
        )}
      </div>
    </div>
  );
};
