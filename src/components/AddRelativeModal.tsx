import React, { useMemo, useState } from 'react';
import { Link2, Search, Unlink, UserPlus, Users, X } from 'lucide-react';
import type { FamilyTreeData, Sex } from '../types/familyTree.ts';
import { formatLifespan } from '../lib/dates.ts';
import type { NewPersonDraft } from '../lib/treeOps.ts';
import { DateInput, isDateFieldValid } from './DateInput.tsx';

export type RelativeKind = 'father' | 'mother' | 'spouse' | 'child' | 'standalone';

export interface StandaloneLinkSelection {
  childOfFamilyId?: string;
  childOfPersonId?: string;
  spouseOfPersonId?: string;
  parentOfPersonId?: string;
}

export interface AddRelativeExtra {
  marriageDate?: string;
  marriagePlace?: string;
  divorced?: boolean;
  divorceDate?: string;
  divorcePlace?: string;
  familyId?: string;
  standaloneLink?: StandaloneLinkSelection;
}

interface AddRelativeModalProps {
  data: FamilyTreeData;
  anchorPersonId?: string;
  contextPersonId?: string;
  kind: RelativeKind;
  preferredFamilyId?: string;
  onClose: () => void;
  onCreateNew: (draft: NewPersonDraft, extra: AddRelativeExtra) => void;
  onLinkExisting: (existingPersonId: string, extra: AddRelativeExtra) => void;
}

const TITLES: Record<RelativeKind, string> = {
  father: 'Add Father',
  mother: 'Add Mother',
  spouse: 'Add Spouse',
  child: 'Add Child',
  standalone: 'Add New Person',
};

function numericId(id: string): number {
  const n = Number(id.replace(/^\D+/, ''));
  return Number.isNaN(n) ? 0 : n;
}

export const AddRelativeModal: React.FC<AddRelativeModalProps> = ({
  data,
  anchorPersonId,
  contextPersonId,
  kind,
  preferredFamilyId,
  onClose,
  onCreateNew,
  onLinkExisting,
}) => {
  const anchor = anchorPersonId ? data.people[anchorPersonId] : undefined;
  const contextPerson = contextPersonId ? data.people[contextPersonId] : undefined;
  const [tab, setTab] = useState<'new' | 'existing'>('new');

  const defaultSex: Sex =
    kind === 'father'
      ? 'M'
      : kind === 'mother'
        ? 'F'
        : kind === 'spouse'
          ? anchor?.sex === 'M'
            ? 'F'
            : anchor?.sex === 'F'
              ? 'M'
              : 'U'
          : 'U';

  const defaultSurname =
    kind === 'father' || kind === 'child' ? anchor?.surname || '' : '';

  const [givenName, setGivenName] = useState('');
  const [surname, setSurname] = useState(defaultSurname);
  const [nickname, setNickname] = useState('');
  const [sex, setSex] = useState<Sex>(defaultSex);
  const [birthDate, setBirthDate] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [deceased, setDeceased] = useState(false);
  const [deathDate, setDeathDate] = useState('');
  const [deathPlace, setDeathPlace] = useState('');
  const [marriageDate, setMarriageDate] = useState('');
  const [marriagePlace, setMarriagePlace] = useState('');
  const [divorced, setDivorced] = useState(false);
  const [divorceDate, setDivorceDate] = useState('');
  const [divorcePlace, setDivorcePlace] = useState('');
  const [familyId, setFamilyId] = useState(preferredFamilyId || anchor?.familyAsSpouseIds[0] || '');

  // Optional parent/family linking when using the top-bar "Add New Person"
  const [linkMode, setLinkMode] = useState<'none' | 'child_of_family' | 'child_of_person' | 'spouse_of'>('none');
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkQuery, setLinkQuery] = useState('');

  const [search, setSearch] = useState('');

  // Quick-suggest the context person's primary family (if they have one)
  const suggestedFamily = useMemo(() => {
    if (kind !== 'standalone' || !contextPerson) return null;
    const fid = contextPerson.familyAsSpouseIds[0];
    if (!fid || !data.families[fid]) return null;
    const fam = data.families[fid];
    const h = fam.husbandId ? data.people[fam.husbandId] : undefined;
    const w = fam.wifeId ? data.people[fam.wifeId] : undefined;
    const label = [h?.fullName, w?.fullName].filter(Boolean).join(' & ');
    return {
      familyId: fid,
      label,
      surname: h?.surname || contextPerson.surname || '',
    };
  }, [kind, contextPerson, data.families, data.people]);

  const familyOptions = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return Object.values(data.families)
      .map((fam) => {
        const h = fam.husbandId ? data.people[fam.husbandId] : undefined;
        const w = fam.wifeId ? data.people[fam.wifeId] : undefined;
        const label = [h?.fullName, w?.fullName].filter(Boolean).join(' & ');
        return {
          id: fam.id,
          label: label || fam.id,
          surname: h?.surname || w?.surname || '',
          childrenCount: fam.childIds.length,
        };
      })
      .filter((f) => (q ? `${f.label} ${f.id}`.toLowerCase().includes(q) : true))
      .slice(0, 30);
  }, [data.families, data.people, linkQuery]);

  const linkPersonOptions = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return Object.values(data.people)
      .filter((p) => {
        if (!q) return true;
        const nickFull = p.nickname ? `${p.nickname} ${p.surname}` : '';
        return `${p.fullName} ${p.nickname || ''} ${nickFull} ${p.id}`.toLowerCase().includes(q);
      })
      .slice(0, 30);
  }, [data.people, linkQuery]);

  // Prioritize unlinked and most recently created people in "Link Existing Person"
  const candidatePeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(data.people)
      .filter((p) => p.id !== anchorPersonId)
      .filter((p) => {
        if (!q) return true;
        const nickFull = p.nickname ? `${p.nickname} ${p.surname}` : '';
        return `${p.fullName} ${p.nickname || ''} ${nickFull} ${p.id} ${p.birth?.date || ''} ${p.birth?.place || ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        if (!q) {
          const aUnlinked = a.familyAsChildIds.length === 0 && a.familyAsSpouseIds.length === 0 ? 1 : 0;
          const bUnlinked = b.familyAsChildIds.length === 0 && b.familyAsSpouseIds.length === 0 ? 1 : 0;
          if (aUnlinked !== bUnlinked) return bUnlinked - aUnlinked;
          return numericId(b.id) - numericId(a.id);
        }
        return a.fullName.localeCompare(b.fullName);
      })
      .slice(0, 60);
  }, [data.people, anchorPersonId, search]);

  const newFormDatesValid =
    isDateFieldValid(birthDate) &&
    (!deceased || isDateFieldValid(deathDate)) &&
    isDateFieldValid(marriageDate) &&
    (!divorced || isDateFieldValid(divorceDate));

  const handleSubmitNew = (e: React.FormEvent) => {
    e.preventDefault();
    if ((!givenName.trim() && !surname.trim()) || !newFormDatesValid) return;

    const standaloneLink: StandaloneLinkSelection | undefined =
      kind === 'standalone' && linkMode !== 'none' && linkTargetId
        ? linkMode === 'child_of_family'
          ? { childOfFamilyId: linkTargetId }
          : linkMode === 'child_of_person'
            ? { childOfPersonId: linkTargetId }
            : { spouseOfPersonId: linkTargetId }
        : undefined;

    onCreateNew(
      {
        givenName,
        surname,
        nickname,
        sex,
        birthDate,
        birthPlace,
        deceased,
        deathDate,
        deathPlace,
      },
      {
        marriageDate,
        marriagePlace,
        divorced: divorced || undefined,
        divorceDate: divorced ? divorceDate : undefined,
        divorcePlace: divorced ? divorcePlace : undefined,
        familyId: familyId || undefined,
        standaloneLink,
      },
    );
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#181C19]/55 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[#E7E0D3] bg-[#FAF6EE] px-5 py-3.5">
          <div>
            <h3 className="font-display text-xl font-bold text-[#1E2420]">{TITLES[kind]}</h3>
            {anchor && <p className="text-xs text-[#6B736D]">For {anchor.fullName}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-[#6B736D] hover:bg-[#ECE5D8]">
            <X className="h-5 w-5" />
          </button>
        </div>

        {kind !== 'standalone' && (
          <div className="flex shrink-0 border-b border-[#E7E0D3] bg-[#FAF6EE]/60 px-5 pt-2">
            <button
              type="button"
              onClick={() => setTab('new')}
              className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
                tab === 'new'
                  ? 'border-[#2C5B46] text-[#2C5B46]'
                  : 'border-transparent text-[#6B736D] hover:text-[#1E2420]'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              Create New Person
            </button>
            <button
              type="button"
              onClick={() => setTab('existing')}
              className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
                tab === 'existing'
                  ? 'border-[#2C5B46] text-[#2C5B46]'
                  : 'border-transparent text-[#6B736D] hover:text-[#1E2420]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Link Existing Person
            </button>
          </div>
        )}

        {/* Family selector if adding child to someone with multiple spouse families */}
        {kind === 'child' && anchor && anchor.familyAsSpouseIds.length > 1 && (
          <div className="shrink-0 border-b border-[#EFE8DC] bg-[#FCF9F3] px-5 py-2.5">
            <label className="block text-[11px] font-semibold text-[#5E6761]">Add to union</label>
            <select
              value={familyId}
              onChange={(e) => setFamilyId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs text-[#1E2420] outline-none focus:border-[#2C5B46]"
            >
              {anchor.familyAsSpouseIds.map((fid) => {
                const fam = data.families[fid];
                const spId = fam?.husbandId === anchor.id ? fam?.wifeId : fam?.husbandId;
                const spName = spId ? data.people[spId]?.fullName : 'Unknown spouse';
                return (
                  <option key={fid} value={fid}>
                    With {spName}
                  </option>
                );
              })}
            </select>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === 'new' ? (
            <form onSubmit={handleSubmitNew} className="space-y-3.5 p-5">
              {/* Immediate family linking when adding via top-bar Add Person */}
              {kind === 'standalone' && (
                <div className="space-y-2 rounded-xl border border-[#E5DEC9] bg-[#FAF6EE] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#3C453F] uppercase">
                      <Users className="h-3.5 w-3.5 text-[#2C5B46]" />
                      Connect to family (optional)
                    </span>
                    {suggestedFamily && linkTargetId !== suggestedFamily.familyId && (
                      <button
                        type="button"
                        onClick={() => {
                          setLinkMode('child_of_family');
                          setLinkTargetId(suggestedFamily.familyId);
                          if (!surname) setSurname(suggestedFamily.surname);
                        }}
                        className="rounded-md bg-[#2C5B46]/10 px-2 py-0.5 text-[11px] font-medium text-[#2C5B46] hover:bg-[#2C5B46]/20"
                      >
                        Child of {suggestedFamily.label.split(' & ')[0]}...
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'none', label: 'Unlinked' },
                        { id: 'child_of_family', label: 'Child of couple' },
                        { id: 'spouse_of', label: 'Spouse of' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setLinkMode(opt.id);
                          setLinkTargetId('');
                          setLinkQuery('');
                        }}
                        className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                          linkMode === opt.id
                            ? 'border-[#2C5B46] bg-[#2C5B46] text-white'
                            : 'border-[#D8D0C2] bg-white text-[#4E5751] hover:bg-[#F3EEE4]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {linkMode === 'child_of_family' && (
                    <div className="space-y-1.5">
                      <input
                        value={linkQuery}
                        onChange={(e) => setLinkQuery(e.target.value)}
                        placeholder="Search parent couple by name..."
                        className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                      />
                      <select
                        value={linkTargetId}
                        onChange={(e) => {
                          setLinkTargetId(e.target.value);
                          const chosen = familyOptions.find((f) => f.id === e.target.value);
                          if (chosen?.surname && !surname) setSurname(chosen.surname);
                        }}
                        className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                      >
                        <option value="">Select parent couple...</option>
                        {familyOptions.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {linkMode === 'spouse_of' && (
                    <div className="space-y-1.5">
                      <input
                        value={linkQuery}
                        onChange={(e) => setLinkQuery(e.target.value)}
                        placeholder="Search spouse by name..."
                        className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                      />
                      <select
                        value={linkTargetId}
                        onChange={(e) => setLinkTargetId(e.target.value)}
                        className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                      >
                        <option value="">Select spouse...</option>
                        {linkPersonOptions.map((p) => {
                          const life = formatLifespan(p.birth?.date, p.death?.date, p.death?.deceased);
                          return (
                            <option key={p.id} value={p.id}>
                              {life ? `${p.fullName} (${life})` : p.fullName}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4E5751]">Given name(s)</label>
                  <input
                    autoFocus
                    value={givenName}
                    onChange={(e) => setGivenName(e.target.value)}
                    placeholder="e.g. Mary Elizabeth"
                    className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-sm outline-none focus:border-[#2C5B46]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4E5751]">Surname</label>
                  <input
                    value={surname}
                    onChange={(e) => setSurname(e.target.value)}
                    placeholder="Surname"
                    className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-sm outline-none focus:border-[#2C5B46]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4E5751]">
                  Known as / Nickname (optional)
                </label>
                <input
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="e.g. Bryan, Pap, Polly (call name or nickname)"
                  className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-sm outline-none focus:border-[#2C5B46]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4E5751]">Sex</label>
                <div className="mt-1 flex gap-2">
                  {(
                    [
                      { v: 'M', label: 'Male' },
                      { v: 'F', label: 'Female' },
                      { v: 'U', label: 'Unknown' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => setSex(opt.v)}
                      className={`flex-1 rounded-lg border py-1.5 text-xs font-medium transition ${
                        sex === opt.v
                          ? 'border-[#2C5B46] bg-[#2C5B46] text-white'
                          : 'border-[#D8D0C2] bg-white text-[#4E5751] hover:bg-[#F5F0E6]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4E5751]">Birth date</label>
                  <DateInput
                    value={birthDate}
                    onChange={setBirthDate}
                    placeholder="e.g. 15 MAR 1902"
                    className="mt-1"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4E5751]">Birth place</label>
                  <input
                    value={birthPlace}
                    onChange={(e) => setBirthPlace(e.target.value)}
                    placeholder="City, County, State"
                    className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-[#4E5751]">
                <input
                  type="checkbox"
                  checked={deceased}
                  onChange={(e) => setDeceased(e.target.checked)}
                  className="rounded border-[#D8D0C2] accent-[#2C5B46]"
                />
                Deceased
              </label>

              {deceased && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#4E5751]">Death date</label>
                    <DateInput
                      value={deathDate}
                      onChange={setDeathDate}
                      placeholder="e.g. ABT 1980"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#4E5751]">Death place</label>
                    <input
                      value={deathPlace}
                      onChange={(e) => setDeathPlace(e.target.value)}
                      placeholder="City, State"
                      className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                    />
                  </div>
                </div>
              )}

              {(kind === 'spouse' || (kind === 'standalone' && linkMode === 'spouse_of')) && (
                <div className="space-y-3 border-t border-[#EFE8DC] pt-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#4E5751]">Marriage date</label>
                      <DateInput
                        value={marriageDate}
                        onChange={setMarriageDate}
                        placeholder="Optional"
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4E5751]">Marriage place</label>
                      <input
                        value={marriagePlace}
                        onChange={(e) => setMarriagePlace(e.target.value)}
                        placeholder="Optional"
                        className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-[#4E5751]">
                    <input
                      type="checkbox"
                      checked={divorced}
                      onChange={(e) => setDivorced(e.target.checked)}
                      className="rounded border-[#D8D0C2] accent-[#2C5B46]"
                    />
                    Divorced
                  </label>

                  {divorced && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#4E5751]">Divorce date</label>
                        <DateInput
                          value={divorceDate}
                          onChange={setDivorceDate}
                          placeholder="Optional"
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#4E5751]">Divorce place</label>
                        <input
                          value={divorcePlace}
                          onChange={(e) => setDivorcePlace(e.target.value)}
                          placeholder="Optional"
                          className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-[#D8D0C2] px-4 py-1.5 text-xs font-medium text-[#4E5751] hover:bg-[#F5F0E6]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={(!givenName.trim() && !surname.trim()) || !newFormDatesValid}
                  className="rounded-lg bg-[#2C5B46] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#224837] disabled:opacity-40"
                >
                  {kind === 'standalone' && linkMode === 'none' ? 'Create Person' : 'Save & Link'}
                </button>
              </div>
            </form>
          ) : (
            <div className="p-5">
              {kind === 'spouse' && (
                <div className="mb-3 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <DateInput
                      value={marriageDate}
                      onChange={setMarriageDate}
                      placeholder="Marriage date (optional)"
                    />
                    <input
                      value={marriagePlace}
                      onChange={(e) => setMarriagePlace(e.target.value)}
                      placeholder="Marriage place (optional)"
                      className="h-fit rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium text-[#4E5751]">
                    <input
                      type="checkbox"
                      checked={divorced}
                      onChange={(e) => setDivorced(e.target.checked)}
                      className="rounded border-[#D8D0C2] accent-[#2C5B46]"
                    />
                    Divorced
                  </label>
                  {divorced && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <DateInput
                        value={divorceDate}
                        onChange={setDivorceDate}
                        placeholder="Divorce date (optional)"
                      />
                      <input
                        value={divorcePlace}
                        onChange={(e) => setDivorcePlace(e.target.value)}
                        placeholder="Divorce place (optional)"
                        className="h-fit rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                      />
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center gap-2 rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5">
                <Search className="h-4 w-4 text-[#7C847E]" />
                <input
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search existing person by name..."
                  className="w-full bg-transparent text-sm outline-none"
                />
              </div>

              <div className="mt-3 max-h-72 space-y-1 overflow-y-auto">
                {candidatePeople.map((p) => {
                  const life = formatLifespan(p.birth?.date, p.death?.date, p.death?.deceased);
                  const isUnlinked =
                    p.familyAsChildIds.length === 0 && p.familyAsSpouseIds.length === 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={
                        kind === 'spouse' &&
                        (!isDateFieldValid(marriageDate) ||
                          (divorced && !isDateFieldValid(divorceDate)))
                      }
                      onClick={() => {
                        if (
                          kind === 'spouse' &&
                          (!isDateFieldValid(marriageDate) ||
                            (divorced && !isDateFieldValid(divorceDate)))
                        ) {
                          return;
                        }
                        onLinkExisting(p.id, {
                          marriageDate,
                          marriagePlace,
                          divorced: divorced || undefined,
                          divorceDate: divorced ? divorceDate : undefined,
                          divorcePlace: divorced ? divorcePlace : undefined,
                          familyId: familyId || undefined,
                        });
                        onClose();
                      }}
                      className="flex w-full items-center justify-between rounded-lg border border-transparent px-3 py-2 text-left transition hover:border-[#DDD5C7] hover:bg-[#F7F3EA] disabled:opacity-40"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-[#1E2420]">
                            {p.fullName}
                          </span>
                          {p.nickname && (
                            <span className="shrink-0 rounded bg-[#2C5B46]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2C5B46]">
                              "{p.nickname}"
                            </span>
                          )}
                          {isUnlinked && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              <Unlink className="h-2.5 w-2.5" /> Unlinked
                            </span>
                          )}
                        </div>
                        <div className="truncate text-xs text-[#6B736D]">
                          {[life, p.birth?.place].filter(Boolean).join(' · ') || 'No vitals recorded'}
                        </div>
                      </div>
                    </button>
                  );
                })}
                {candidatePeople.length === 0 && (
                  <div className="py-8 text-center text-xs text-[#7D847E]">No matching people.</div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
