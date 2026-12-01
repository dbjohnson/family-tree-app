import React, { useEffect, useMemo, useState } from 'react';
import { Check, Eye, FileText, Film, Image as ImageIcon, Play, Search, Users, X } from 'lucide-react';
import type { FamilyTreeData, MediaItem } from '../types/familyTree.ts';
import { formatBytes, getMediaAssetUrl, isDocumentMedia, isVideoMedia } from '../lib/dates.ts';
import { getMediaBacklinks } from '../lib/treeOps.ts';

interface AttachMediaModalProps {
  data: FamilyTreeData;
  personName: string;
  alreadyLinkedIds: Set<string>;
  onClose: () => void;
  onAttach: (mediaIds: string[]) => void;
  onPreview: (item: MediaItem) => void;
}

type KindFilter = 'all' | 'photos' | 'videos' | 'documents';

export const AttachMediaModal: React.FC<AttachMediaModalProps> = ({
  data,
  personName,
  alreadyLinkedIds,
  onClose,
  onAttach,
  onPreview,
}) => {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const backlinks = useMemo(() => getMediaBacklinks(data), [data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const unattachedAll = useMemo(() => {
    // Surface personal photos and videos before bulk census microfilm scans
    const rank = (m: MediaItem) => {
      if (isVideoMedia(m)) return 0;
      if (!isDocumentMedia(m) && !m.remoteUrl && !/^\d+_\d+\.jpg$|^m-t0627/i.test(m.filename)) return 1;
      if (isDocumentMedia(m)) return 2;
      return 3;
    };
    return Object.values(data.media)
      .filter((m) => !alreadyLinkedIds.has(m.id))
      .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
  }, [data.media, alreadyLinkedIds]);

  const counts = useMemo(() => {
    let photos = 0;
    let videos = 0;
    let documents = 0;
    for (const m of unattachedAll) {
      if (isDocumentMedia(m)) documents++;
      else if (isVideoMedia(m)) videos++;
      else photos++;
    }
    return { all: unattachedAll.length, photos, videos, documents };
  }, [unattachedAll]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unattachedAll.filter((m) => {
      const isDoc = isDocumentMedia(m);
      const isVid = isVideoMedia(m);
      if (kind === 'photos' && (isDoc || isVid)) return false;
      if (kind === 'videos' && !isVid) return false;
      if (kind === 'documents' && !isDoc) return false;
      if (q) {
        const peopleNames = (backlinks.get(m.id) || []).map((p) => p.fullName).join(' ');
        const hay = `${m.title} ${m.filename} ${m.note || ''} ${m.sourceLabel || ''} ${peopleNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [unattachedAll, kind, search, backlinks]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirm = () => {
    if (selectedIds.size === 0) return;
    onAttach([...selectedIds]);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#181C19]/75 p-3 backdrop-blur-xs sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl"
      >
        {/* Header */}
        <div className="border-b border-[#E7E0D3] bg-[#FAF6EE] px-5 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate font-display text-xl font-bold text-[#1E2420]">
                Attach Existing Media
              </h2>
              <p className="truncate text-xs text-[#6B736D]">
                Select photos, videos, or documents to attach to {personName}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#5A635D] hover:bg-[#ECE5D8]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#7D847E]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by title, person, census year, or filename..."
                autoFocus
                className="w-full bg-transparent text-xs text-[#1E2420] outline-none"
              />
            </div>

            <div className="flex gap-0.5 rounded-lg border border-[#DDD5C7] bg-white p-0.5">
              {(
                [
                  { id: 'all', label: `All (${counts.all})` },
                  { id: 'photos', label: `Photos (${counts.photos})` },
                  { id: 'videos', label: `Videos (${counts.videos})` },
                  { id: 'documents', label: `Docs (${counts.documents})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setKind(opt.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    kind === opt.id
                      ? 'bg-[#2C5B46] text-white'
                      : 'text-[#5A635D] hover:bg-[#F3EEE4]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Thumbnail Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-[#F6F2EA] p-4">
          {filtered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-16 text-center text-sm text-[#7D847E]">
              <ImageIcon className="mb-2 h-8 w-8 opacity-40" />
              No matching media items available to attach.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {filtered.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const isDoc = isDocumentMedia(item);
                const isVid = isVideoMedia(item);
                const linkedPeople = backlinks.get(item.id) || [];

                return (
                  <div
                    key={item.id}
                    onClick={() => toggleSelect(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleSelect(item.id);
                      }
                    }}
                    className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-[#FFFDF9] text-left transition ${
                      isSelected
                        ? 'border-[#2C5B46] ring-2 ring-[#2C5B46]/25 shadow-md'
                        : 'border-[#E2DACB] shadow-2xs hover:border-[#2C5B46]'
                    }`}
                  >
                    <div className="relative h-32 w-full overflow-hidden bg-[#EFE9DC]">
                      {isDoc ? (
                        <div className="flex h-full flex-col items-center justify-center gap-1.5 p-3 text-[#8C4D2D]">
                          <FileText className="h-8 w-8 opacity-80" />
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
                          <span className="pointer-events-none absolute flex h-9 w-9 items-center justify-center rounded-full bg-black/65 text-white">
                            <Play className="ml-0.5 h-4 w-4" />
                          </span>
                        </div>
                      ) : (
                        <img
                          src={getMediaAssetUrl(item)}
                          alt={item.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                        />
                      )}

                      {/* Selection indicator */}
                      <span
                        className={`absolute top-2 left-2 flex h-5 w-5 items-center justify-center rounded-full border text-white transition ${
                          isSelected
                            ? 'border-[#2C5B46] bg-[#2C5B46]'
                            : 'border-white/80 bg-black/35 opacity-75 group-hover:opacity-100'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </span>

                      {/* Quick full preview button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPreview(item);
                        }}
                        title="Preview full item"
                        className="absolute right-2 bottom-2 flex h-7 w-7 items-center justify-center rounded-lg bg-black/60 text-white opacity-0 transition group-hover:opacity-100 hover:bg-black/80"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>

                      {/* Format badge */}
                      <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 rounded bg-[#1E2420]/70 px-1.5 py-0.5 font-mono-code text-[9px] font-medium text-white uppercase">
                        {isVid && <Film className="h-2.5 w-2.5" />}
                        {item.format}
                      </span>
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-2.5">
                      <div className="truncate text-xs font-semibold text-[#1E2420]">
                        {item.title}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1 text-[10px] text-[#6B736D]">
                        <span className="inline-flex min-w-0 items-center gap-1 truncate">
                          <Users className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {linkedPeople.length > 0
                              ? linkedPeople.map((p) => p.fullName).slice(0, 2).join(', ')
                              : 'Unlinked'}
                          </span>
                        </span>
                        {item.sizeBytes && (
                          <span className="shrink-0">{formatBytes(item.sizeBytes)}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#E7E0D3] bg-[#FAF6EE] px-5 py-3">
          <div className="text-xs text-[#6B736D]">
            {selectedIds.size > 0
              ? `${selectedIds.size} ${selectedIds.size === 1 ? 'item' : 'items'} selected`
              : `${filtered.length} available`}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#D8D0C2] bg-white px-3.5 py-1.5 text-xs font-medium text-[#4E5751] hover:bg-[#FAF6EE]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={handleConfirm}
              className="rounded-lg bg-[#2C5B46] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#224837] disabled:opacity-40"
            >
              Attach Selected{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
