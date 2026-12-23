import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileText, Focus, Image as ImageIcon, User } from 'lucide-react';
import type { FamilyTreeData, Person } from '../types/familyTree.ts';
import { formatLifespan, formatShortPlace } from '../lib/dates.ts';
import { formatDisplayName } from '../lib/gedcom.ts';
import { getParents, getSpouseFamilies } from '../lib/treeLayout.ts';
import { getAllMediaForPerson, getPrimaryPortrait } from '../lib/treeOps.ts';
import { PersonAvatar } from './PersonAvatar.tsx';

export interface HoverCardTarget {
  personId: string;
  relation?: string;
  anchorRect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
}

export function usePersonHoverCard(delayMs = 1500) {
  const [target, setTarget] = useState<HoverCardTarget | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const showHoverCard = useCallback(
    (personId: string, anchorEl: Element | DOMRect, relation?: string) => {
      if (typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches) {
        return;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      const rect = anchorEl instanceof DOMRect ? anchorEl : anchorEl.getBoundingClientRect();
      const next: HoverCardTarget = {
        personId,
        relation,
        anchorRect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      };

      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }

      setTarget((cur) => (cur && cur.personId === personId ? cur : null));
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        setTarget(next);
      }, delayMs);
    },
    [delayMs],
  );

  const scheduleHideHoverCard = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setTarget(null);
    }, 160);
  }, []);

  const cancelHideHoverCard = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const hideHoverCardNow = useCallback(() => {
    clearTimers();
    setTarget(null);
  }, [clearTimers]);

  return {
    hoverTarget: target,
    showHoverCard,
    scheduleHideHoverCard,
    cancelHideHoverCard,
    hideHoverCardNow,
  };
}

interface PersonHoverCardProps {
  data: FamilyTreeData;
  target: HoverCardTarget | null;
  focusPersonId: string;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenProfile: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
}

function initials(person: Person): string {
  const parts = [person.givenName.trim()[0], person.surname.trim()[0]].filter(Boolean);
  return (parts.join('') || '?').toUpperCase();
}

export const PersonHoverCard: React.FC<PersonHoverCardProps> = ({
  data,
  target,
  focusPersonId,
  onMouseEnter,
  onMouseLeave,
  onOpenProfile,
  onFocusPerson,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: 0,
    top: 0,
    ready: false,
  });

  const person = target ? data.people[target.personId] : undefined;

  const details = useMemo(() => {
    if (!person) return null;
    const portrait = getPrimaryPortrait(data, person.id);
    const media = getAllMediaForPerson(data, person.id);
    let photos = 0;
    let docs = 0;
    for (const m of media) {
      if (m.media.format === 'htm' || m.media.format === 'html' || m.media.type === 'DOCUMENT') {
        docs++;
      } else {
        photos++;
      }
    }
    const { fatherId, motherId } = getParents(data, person.id);
    const parentNames = [
      fatherId && data.people[fatherId] ? formatDisplayName(data.people[fatherId]) : undefined,
      motherId && data.people[motherId] ? formatDisplayName(data.people[motherId]) : undefined,
    ].filter((x): x is string => Boolean(x));

    const spFams = getSpouseFamilies(data, person.id);
    const spouseNames: string[] = [];
    let childCount = 0;
    for (const f of spFams) {
      if (f.spouseId && data.people[f.spouseId]) {
        spouseNames.push(formatDisplayName(data.people[f.spouseId]));
      }
      childCount += f.children.length;
    }

    return {
      portrait,
      photos,
      docs,
      parentNames,
      spouseNames,
      childCount,
    };
  }, [data, person]);

  useLayoutEffect(() => {
    if (!target || !person) return;
    const cardEl = cardRef.current;
    const cardW = cardEl?.offsetWidth || 288;
    const cardH = cardEl?.offsetHeight || 190;
    const margin = 12;
    const gap = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const a = target.anchorRect;

    // Prefer placing below anchor, else above, else to the right/left
    let left = a.left + a.width / 2 - cardW / 2;
    let top = a.bottom + gap;

    if (top + cardH > vh - margin) {
      const aboveTop = a.top - gap - cardH;
      if (aboveTop >= margin) {
        top = aboveTop;
      } else {
        // Try beside anchor (right then left)
        top = Math.max(margin, Math.min(vh - margin - cardH, a.top + a.height / 2 - cardH / 2));
        if (a.right + gap + cardW <= vw - margin) {
          left = a.right + gap;
        } else if (a.left - gap - cardW >= margin) {
          left = a.left - gap - cardW;
        }
      }
    }

    left = Math.max(margin, Math.min(vw - margin - cardW, left));
    top = Math.max(margin, Math.min(vh - margin - cardH, top));
    setPos({ left, top, ready: true });
  }, [target, person]);

  if (!target || !person || !details) return null;

  const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
  const birthPlace = formatShortPlace(person.birth?.place);
  const deathPlace = formatShortPlace(person.death?.place);

  const displayName = formatDisplayName(person);
  const avatarBg =
    person.sex === 'M'
      ? 'bg-[#E8F0F4] text-[#35566B]'
      : person.sex === 'F'
        ? 'bg-[#F6E9E7] text-[#8E4740]'
        : 'bg-[#ECEAE4] text-[#5D5850]';

  return (
    <div
      ref={cardRef}
      data-canvas-ui="true"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        left: pos.left,
        top: pos.top,
        opacity: pos.ready ? 1 : 0,
      }}
      className="fixed z-50 w-72 rounded-xl border border-[#DDD5C7] bg-[#FFFDF9]/98 p-3 text-left shadow-xl backdrop-blur-md transition-opacity duration-100"
    >
      {/* Header: Avatar + Name + Relation */}
      <div className="flex items-start gap-2.5">
        {details.portrait ? (
          <PersonAvatar
            photo={details.portrait.photo}
            crop={details.portrait.crop}
            alt={displayName}
            className="h-11 w-11 shrink-0 border border-[#DED6C8]"
          />
        ) : (
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#DED6C8] font-display text-sm font-bold ${avatarBg}`}
          >
            {initials(person)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold leading-snug text-[#1E2420]">{displayName}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
            {target.relation && (
              <span className="font-medium text-[#2C5B46]">{target.relation}</span>
            )}
            {target.relation && lifespan && <span className="text-[#BDB6A8]">·</span>}
            {lifespan && <span className="text-[#5B645E]">{lifespan}</span>}
          </div>
        </div>
      </div>

      {/* Vitals & Family Context */}
      <div className="mt-2.5 space-y-1 border-t border-[#EAE3D5] pt-2 text-[11px] text-[#555E58]">
        {(person.birth?.date || birthPlace) && (
          <div className="flex gap-1.5">
            <span className="w-11 shrink-0 font-medium text-[#7D847E]">Born</span>
            <span className="min-w-0 flex-1 truncate text-[#1E2420]">
              {[person.birth?.date, birthPlace].filter(Boolean).join(' · ')}
            </span>
          </div>
        )}
        {(person.death?.date || deathPlace) && (
          <div className="flex gap-1.5">
            <span className="w-11 shrink-0 font-medium text-[#7D847E]">Died</span>
            <span className="min-w-0 flex-1 truncate text-[#1E2420]">
              {[person.death?.date, deathPlace].filter(Boolean).join(' · ')}
            </span>
          </div>
        )}
        {details.parentNames.length > 0 && (
          <div className="flex gap-1.5">
            <span className="w-11 shrink-0 font-medium text-[#7D847E]">Parents</span>
            <span className="min-w-0 flex-1 truncate text-[#1E2420]">{details.parentNames.join(' & ')}</span>
          </div>
        )}
        {details.spouseNames.length > 0 && (
          <div className="flex gap-1.5">
            <span className="w-11 shrink-0 font-medium text-[#7D847E]">Spouse</span>
            <span className="min-w-0 flex-1 truncate text-[#8E4A28]">{details.spouseNames.join(', ')}</span>
          </div>
        )}
        {details.childCount > 0 && (
          <div className="flex gap-1.5">
            <span className="w-11 shrink-0 font-medium text-[#7D847E]">Children</span>
            <span className="text-[#1E2420]">{details.childCount}</span>
          </div>
        )}
      </div>

      {/* Footer: Media Counts + Quick Actions */}
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#EAE3D5] pt-2">
        <div className="flex items-center gap-1.5">
          {details.photos > 0 && (
            <span className="flex items-center gap-0.5 rounded bg-[#F1ECE2] px-1.5 py-0.5 text-[10px] font-medium text-[#5A635D]">
              <ImageIcon className="h-2.5 w-2.5" />
              {details.photos}
            </span>
          )}
          {details.docs > 0 && (
            <span className="flex items-center gap-0.5 rounded bg-[#F5ECE4] px-1.5 py-0.5 text-[10px] font-medium text-[#8C4D2D]">
              <FileText className="h-2.5 w-2.5" />
              {details.docs}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {person.id !== focusPersonId && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFocusPerson(person.id);
              }}
              className="flex items-center gap-1 rounded-lg border border-[#DDD5C7] bg-[#F5F0E6] px-2 py-1 text-[11px] font-medium text-[#1E2420] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
            >
              <Focus className="h-3 w-3" />
              Center
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenProfile(person.id);
            }}
            className="flex items-center gap-1 rounded-lg bg-[#2C5B46] px-2 py-1 text-[11px] font-medium text-white transition hover:bg-[#234938]"
          >
            <User className="h-3 w-3" />
            Profile
          </button>
        </div>
      </div>
    </div>
  );
};
