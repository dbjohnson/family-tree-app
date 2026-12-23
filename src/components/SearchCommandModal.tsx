import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Search, User, X } from 'lucide-react';
import type { FamilyTreeData, MediaItem, Person } from '../types/familyTree.ts';
import { formatLifespan, formatShortPlace } from '../lib/dates.ts';
import { getGrandparentalLinesForPerson } from '../lib/relationships.ts';
import { GrandparentLineChips } from './GrandparentLineChip.tsx';

interface SearchCommandModalProps {
  data: FamilyTreeData;
  onClose: () => void;
  onSelectPerson: (personId: string, centerTree?: boolean) => void;
  onOpenMedia: (item: MediaItem) => void;
}

export const SearchCommandModal: React.FC<SearchCommandModalProps> = ({
  data,
  onClose,
  onSelectPerson,
  onOpenMedia,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const peopleList = Object.values(data.people);
    const mediaList = Object.values(data.media);

    const matchedPeople: Person[] = !q
      ? peopleList.slice(0, 12)
      : peopleList
          .filter((p) => {
            const hay = [
              p.fullName,
              p.nickname,
              p.nickname ? `${p.nickname} ${p.surname}` : undefined,
              p.id,
              p.birth?.date,
              p.birth?.place,
              p.death?.date,
              p.death?.place,
              ...p.residences.map((r) => `${r.date || ''} ${r.place || ''}`),
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            return hay.includes(q);
          })
          .slice(0, 14);

    const matchedMedia: MediaItem[] = !q
      ? []
      : mediaList
          .filter((m) => `${m.title} ${m.filename} ${m.note || ''}`.toLowerCase().includes(q))
          .slice(0, 6);

    return {
      people: matchedPeople,
      media: matchedMedia,
      flat: [
        ...matchedPeople.map((p) => ({ kind: 'person' as const, item: p })),
        ...matchedMedia.map((m) => ({ kind: 'media' as const, item: m })),
      ],
    };
  }, [data, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(results.flat.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && results.flat[activeIdx]) {
      e.preventDefault();
      const chosen = results.flat[activeIdx];
      if (chosen.kind === 'person') {
        onSelectPerson(chosen.item.id, true);
      } else {
        onOpenMedia(chosen.item);
      }
      onClose();
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#181C19]/50 px-3 pt-4 backdrop-blur-xs sm:px-4 sm:pt-20"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-[#E8E1D5] px-4 py-3">
          <Search className="h-4 w-4 text-[#6B736D]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people by name, year, place, or media..."
            className="w-full bg-transparent text-base text-[#1E2420] placeholder-[#949B96] outline-none sm:text-sm"
          />
          <button onClick={onClose} className="rounded p-1 text-[#6B736D] hover:bg-[#EFE9DC]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {results.flat.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#7B837D]">
              No matching people or media found.
            </div>
          ) : (
            <>
              {results.people.length > 0 && (
                <div className="px-2 pt-1 pb-1 text-[10px] font-semibold tracking-wider text-[#7B837D] uppercase">
                  People
                </div>
              )}
              {results.people.map((person, idx) => {
                const active = idx === activeIdx;
                const life = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
                const place = formatShortPlace(person.birth?.place || person.death?.place);
                const gpLines = getGrandparentalLinesForPerson(data, data.meta.rootPersonId, person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => {
                      onSelectPerson(person.id, true);
                      onClose();
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition ${
                      active ? 'bg-[#2C5B46]/10 text-[#1E2420]' : 'hover:bg-[#F5F0E6]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <User className="h-4 w-4 shrink-0 text-[#6B736D]" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-medium text-[#1E2420]">
                          <span className="truncate">{person.fullName}</span>
                          {person.nickname && (
                            <span className="shrink-0 rounded bg-[#2C5B46]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2C5B46]">
                              "{person.nickname}"
                            </span>
                          )}
                        </div>
                        <div className="truncate text-xs text-[#6B736D]">
                          {[life, place].filter(Boolean).join(' · ') || 'No vitals recorded'}
                        </div>
                      </div>
                    </div>
                    {gpLines.length > 0 && (
                      <div className="flex shrink-0 flex-wrap justify-end gap-1">
                        <GrandparentLineChips lines={gpLines} compact />
                      </div>
                    )}
                  </button>
                );
              })}

              {results.media.length > 0 && (
                <div className="mt-2 px-2 pt-1 pb-1 text-[10px] font-semibold tracking-wider text-[#7B837D] uppercase">
                  Media & Documents
                </div>
              )}
              {results.media.map((item, mIdx) => {
                const flatIdx = results.people.length + mIdx;
                const active = flatIdx === activeIdx;
                const isDoc = item.format === 'htm' || item.type === 'DOCUMENT';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(flatIdx)}
                    onClick={() => {
                      onOpenMedia(item);
                      onClose();
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition ${
                      active ? 'bg-[#2C5B46]/10 text-[#1E2420]' : 'hover:bg-[#F5F0E6]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isDoc ? (
                        <FileText className="h-4 w-4 shrink-0 text-[#8C4D2D]" />
                      ) : (
                        <ImageIcon className="h-4 w-4 shrink-0 text-[#2C5B46]" />
                      )}
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[#1E2420]">
                          {item.title}
                        </div>
                        <div className="truncate font-mono-code text-[11px] text-[#6B736D]">
                          {item.file}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
