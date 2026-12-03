import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Crop,
  Edit3,
  ExternalLink,
  FileText,
  Film,
  Focus,
  Heart,
  Home,
  Image as ImageIcon,
  Link2,
  MapPin,
  Paperclip,
  Plus,
  Printer,
  RefreshCw,
  Save,
  ScrollText,
  Star,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Citation,
  CustomEvent,
  FamilyTreeData,
  MediaCrop,
  MediaItem,
  Person,
  PersonNote,
  ResidenceEvent,
  Sex,
} from '../types/familyTree.ts';
import { getNoteBody, getNoteTitle, toPersonNote } from '../lib/noteFormat.ts';
import { resampleContainerImagesForPrint } from '../lib/printImageResample.ts';
import {
  formatLifespan,
  getMediaAssetUrl,
  isDocumentMedia,
  isVideoMedia,
  parseGenealogyDate,
} from '../lib/dates.ts';
import {
  extractDroppedFiles,
  formatUploadBatchError,
  formatUploadButtonLabel,
  hasDraggedFiles,
  type MediaUploadBatchResult,
  type MediaUploadProgress,
} from '../lib/mediaUpload.ts';
import {
  describeRelationship,
  getGrandparentalLinesForPerson,
  getImmediateRelatives,
} from '../lib/relationships.ts';
import {
  generateAncestorHistory,
  getHistorySubjectInfo,
  resolvePersonAncestorHistory,
  type HistoryBranchFilter,
} from '../lib/ancestorHistory.ts';
import { buildHistoryStoriesAppendix } from '../lib/historyStories.ts';
import { getActiveFamilyContent } from '../lib/familyContent.ts';
import { buildRootPersonUrl } from '../lib/personLinks.ts';
import type { DrawerTab } from '../lib/urlState.ts';
import {
  getAllMediaForPerson,
  getPersonResearchLinks,
  getPrimaryPortrait,
  type PersonMediaEntry,
  type PersonResearchLink,
} from '../lib/treeOps.ts';
import { extractYear } from '../lib/dates.ts';
import type { RelativeKind } from './AddRelativeModal.tsx';
import { DateInput, isDateFieldValid } from './DateInput.tsx';
import { GrandparentLineChips } from './GrandparentLineChip.tsx';
import { useLoadedStoryBlocks } from './HistoryStoriesAppendix.tsx';
import { NoteContent } from './NoteContent.tsx';
import { NoteEditor } from './NoteEditor.tsx';
import { PersonAvatar } from './PersonAvatar.tsx';
import { PortraitCropModal } from './PortraitCropModal.tsx';
import { AttachMediaModal } from './AttachMediaModal.tsx';
import type { LightboxMediaEntry } from './MediaLightbox.tsx';
import { MigrationView, StaticMigrationMap } from './MigrationView.tsx';

interface PersonDrawerProps {
  data: FamilyTreeData;
  personId: string;
  readOnly?: boolean;
  hasOverlayOpen?: boolean;
  activeTab?: DrawerTab;
  onChangeTab?: (tab: DrawerTab) => void;
  onClose: () => void;
  onSelectPerson: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
  onSetRootPerson: (personId: string) => void;
  onUpdatePerson: (personId: string, updater: (p: Person) => Person) => void;
  onDeletePerson: (personId: string) => void;
  onUpdateMarriage: (familyId: string, date: string, place: string) => void;
  onUnlinkChild: (familyId: string, childId: string) => void;
  onOpenAddRelative: (anchorPersonId: string, kind: RelativeKind, preferredFamilyId?: string) => void;
  onOpenMedia: (item: MediaItem, contextNote?: string, gallery?: LightboxMediaEntry[]) => void;
  onUploadMediaForPerson: (
    personId: string,
    files: File[],
    onProgress?: (progress: MediaUploadProgress) => void,
  ) => Promise<MediaUploadBatchResult>;
  onUpdateMediaCrop?: (personId: string, mediaId: string, crop: MediaCrop | undefined) => void;
}

interface TimelineItem {
  id: string;
  kind: 'birth' | 'marriage' | 'residence' | 'event' | 'death' | 'burial';
  label: string;
  date?: string;
  place?: string;
  detail?: string;
  sortKey: number;
  citations?: Citation[];
  mediaIds?: string[];
}

export const PersonDrawer: React.FC<PersonDrawerProps> = ({
  data,
  personId,
  readOnly = false,
  hasOverlayOpen = false,
  activeTab,
  onChangeTab,
  onClose,
  onSelectPerson,
  onFocusPerson,
  onSetRootPerson,
  onUpdatePerson,
  onDeletePerson,
  onUpdateMarriage,
  onUnlinkChild,
  onOpenAddRelative,
  onOpenMedia,
  onUploadMediaForPerson,
  onUpdateMediaCrop,
}) => {
  const person = data.people[personId];
  const [internalTab, setInternalTab] = useState<DrawerTab>('overview');
  const rawTab = activeTab ?? internalTab;
  const tab: DrawerTab = readOnly && rawTab === 'edit' ? 'overview' : rawTab;
  const setTab = (next: DrawerTab) => {
    setInternalTab(next);
    onChangeTab?.(next);
  };
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});
  const [editingMarriageFamId, setEditingMarriageFamId] = useState<string | null>(null);
  const [marriageDraft, setMarriageDraft] = useState({ date: '', place: '' });
  const [showAttachExisting, setShowAttachExisting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragOverMedia, setIsDragOverMedia] = useState(false);
  const mediaDragDepthRef = useRef(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [addingNote, setAddingNote] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteText, setNewNoteText] = useState('');
  const [editingNoteIdx, setEditingNoteIdx] = useState<number | null>(null);
  const [editingNoteTitle, setEditingNoteTitle] = useState('');
  const [editingNoteText, setEditingNoteText] = useState('');
  const [editingHistory, setEditingHistory] = useState(false);
  const [historyDraft, setHistoryDraft] = useState('');
  const [historyReaderOpen, setHistoryReaderOpen] = useState(false);
  const [historyTrack, setHistoryTrack] = useState<HistoryBranchFilter>('all');
  const [historyPrintView, setHistoryPrintView] = useState(false);
  const [printIncludeMaps, setPrintIncludeMaps] = useState(true);
  const [printIncludeDocs, setPrintIncludeDocs] = useState(true);
  const [printIncludeStories, setPrintIncludeStories] = useState(true);
  const [printIncludeToc, setPrintIncludeToc] = useState(true);
  const [printLayout, setPrintLayout] = useState<'continuous' | 'letter'>('continuous');
  const [printShowPageNumbers, setPrintShowPageNumbers] = useState(true);
  const [printBookBleed, setPrintBookBleed] = useState(false);
  const [printMirrorPages, setPrintMirrorPages] = useState(true);
  const [printPageCount, setPrintPageCount] = useState<number | null>(null);
  const [preparingPrint, setPreparingPrint] = useState(false);
  const printSheetWrapRef = useRef<HTMLDivElement>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [showAllResearchLinks, setShowAllResearchLinks] = useState(false);
  const [croppingPhoto, setCroppingPhoto] = useState<MediaItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Edit form state
  const [draft, setDraft] = useState({
    givenName: '',
    surname: '',
    nickname: '',
    sex: 'U' as Sex,
    birthDate: '',
    birthPlace: '',
    deceased: false,
    deathDate: '',
    deathPlace: '',
    deathCause: '',
    burialDate: '',
    burialPlace: '',
    notes: [] as Array<{ title: string; body: string }>,
    residences: [] as ResidenceEvent[],
    events: [] as CustomEvent[],
  });

  useEffect(() => {
    if (!person) return;
    setDraft({
      givenName: person.givenName,
      surname: person.surname,
      nickname: person.nickname || '',
      sex: person.sex,
      birthDate: person.birth?.date || '',
      birthPlace: person.birth?.place || '',
      deceased: Boolean(person.death?.deceased),
      deathDate: person.death?.date || '',
      deathPlace: person.death?.place || '',
      deathCause: person.death?.cause || '',
      burialDate: person.burial?.date || '',
      burialPlace: person.burial?.place || '',
      notes: person.notes.map((n) => ({ title: getNoteTitle(n), body: getNoteBody(n) })),
      residences: person.residences.map((r) => ({ ...r })),
      events: person.events.map((e) => ({ ...e })),
    });
    setConfirmDelete(false);
    setEditingMarriageFamId(null);
    setShowAttachExisting(false);
    setAddingNote(false);
    setNewNoteTitle('');
    setNewNoteText('');
    setEditingNoteIdx(null);
    setEditingNoteTitle('');
    setEditingNoteText('');
    setEditingHistory(false);
    setHistoryDraft('');
    setHistoryReaderOpen(false);
    setHistoryTrack('all');
    setHistoryPrintView(false);
    setLinkCopied(false);
    setShowAllResearchLinks(false);
    setCroppingPhoto(null);
  }, [person]);

  useEffect(() => {
    setUploadError(null);
    setIsDragOverMedia(false);
    mediaDragDepthRef.current = 0;
  }, [personId]);

  const relatives = useMemo(
    () =>
      person
        ? getImmediateRelatives(data, person.id)
        : { parents: {}, spouses: [], siblings: [], halfSiblings: [] },
    [data, person],
  );

  const showHistoryTrackSwitcher = useMemo(() => {
    const tracks = getActiveFamilyContent().config.historyTracks || [];
    const hasConfiguredTracks = tracks.some((t) => t.id === 'paternal' || t.id === 'maternal');
    const hasParentHistory = Boolean(
      relatives.parents.father?.ancestorHistory?.trim() ||
        relatives.parents.mother?.ancestorHistory?.trim(),
    );
    return hasConfiguredTracks || hasParentHistory;
  }, [relatives]);

  const resolvedHistory = useMemo(() => {
    if (!person || !historyReaderOpen) {
      return { markdown: '', source: 'generated' as const };
    }
    return resolvePersonAncestorHistory(data, person.id, { track: historyTrack });
  }, [data, person, historyReaderOpen, historyTrack]);

  const storiesAppendix = useMemo(() => {
    if (!person || !historyReaderOpen) {
      return { sections: [], totalStories: 0, totalReferences: 0 };
    }
    return buildHistoryStoriesAppendix(data, person.id, { track: historyTrack });
  }, [data, person, historyReaderOpen, historyTrack]);

  const hasStoriesAppendix =
    storiesAppendix.totalStories + storiesAppendix.totalReferences > 0;

  const loadedStories = useLoadedStoryBlocks(
    storiesAppendix,
    historyReaderOpen && !editingHistory && hasStoriesAppendix,
  );

  const historySubject = useMemo(
    () =>
      person
        ? getHistorySubjectInfo(data, person.id, historyTrack)
        : { title: 'History', subjectLabel: '', headerSubtitle: '', usesParents: false },
    [data, person, historyTrack],
  );

  const hasSavedHistory = resolvedHistory.source === 'own';
  const sharedHistoryFrom =
    resolvedHistory.source === 'sibling' ? resolvedHistory.sourcePerson : undefined;
  const activeHistoryMarkdown = resolvedHistory.markdown;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (historyReaderOpen) {
        if (historyPrintView) {
          setHistoryPrintView(false);
        } else {
          setHistoryReaderOpen(false);
          setEditingHistory(false);
        }
        return;
      }
      if (hasOverlayOpen || showAttachExisting || croppingPhoto) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [historyReaderOpen, historyPrintView, hasOverlayOpen, showAttachExisting, croppingPhoto, onClose]);

  useEffect(() => {
    const active = historyReaderOpen && !editingHistory;
    document.body.classList.toggle('has-history-print', active);
    return () => {
      document.body.classList.remove('has-history-print');
    };
  }, [historyReaderOpen, editingHistory]);

  const handleOpenMediaById = (mediaId: string) => {
    const item = data.media[mediaId];
    if (item) onOpenMedia(item);
  };

  const handleSaveGeneratedHistory = (markdownToSave: string) => {
    if (!person || readOnly) return;
    const trimmed = markdownToSave.trim();
    onUpdatePerson(person.id, (p) => ({
      ...p,
      ancestorHistory: trimmed || undefined,
    }));
    setEditingHistory(false);
  };

  const relationshipLabel = useMemo(
    () => (person ? describeRelationship(data, data.meta.rootPersonId, person.id) : null),
    [data, person],
  );

  const grandparentalLines = useMemo(
    () => (person ? getGrandparentalLinesForPerson(data, data.meta.rootPersonId, person.id) : []),
    [data, person],
  );

  const printDateLabel = useMemo(
    () =>
      new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
    [],
  );

  const printBottomSlot = useMemo(
    () =>
      printIncludeMaps && person
        ? (sectionNumber?: number) => (
            <StaticMigrationMap
              data={data}
              rootPersonId={person.id}
              sectionNumber={sectionNumber}
            />
          )
        : undefined,
    [printIncludeMaps, data, person],
  );

  const letterPaginationConfig = useMemo(
    () =>
      printLayout === 'letter'
        ? {
            footerLabel: historySubject.title,
            coverTitle: historySubject.title,
            showPageNumbers: printShowPageNumbers,
            includeBleed: printBookBleed,
            mirrorFacingPages: printMirrorPages,
            onPageCountChange: setPrintPageCount,
          }
        : undefined,
    [printLayout, historySubject.title, printShowPageNumbers, printBookBleed, printMirrorPages],
  );

  const primaryPortrait = useMemo(
    () => (person ? getPrimaryPortrait(data, person.id) : undefined),
    [data, person],
  );

  const allMedia: PersonMediaEntry[] = useMemo(
    () => (person ? getAllMediaForPerson(data, person.id) : []),
    [data, person],
  );

  const linkedVideos: PersonMediaEntry[] = useMemo(
    () => allMedia.filter((entry) => isVideoMedia(entry.media)),
    [allMedia],
  );

  const researchLinks: PersonResearchLink[] = useMemo(
    () => (person ? getPersonResearchLinks(data, person.id) : []),
    [data, person],
  );

  const imageGallery: LightboxMediaEntry[] = useMemo(
    () =>
      allMedia
        .filter((entry) => !isDocumentMedia(entry.media) && !isVideoMedia(entry.media))
        .map((entry) => ({ item: entry.media, contextNote: entry.context })),
    [allMedia],
  );

  const timeline = useMemo<TimelineItem[]>(() => {
    if (!person) return [];
    const items: TimelineItem[] = [];

    if (person.birth) {
      items.push({
        id: 'birth',
        kind: 'birth',
        label: 'Birth',
        date: person.birth.date,
        place: person.birth.place,
        sortKey: parseGenealogyDate(person.birth.date)?.sortKey ?? 1,
        citations: person.birth.citations,
        mediaIds: person.birth.mediaRefs?.map((m) => m.mediaId),
      });
    }

    person.residences.forEach((r, idx) => {
      items.push({
        id: `resi-${idx}`,
        kind: 'residence',
        label: 'Residence',
        date: r.date,
        place: r.place,
        sortKey: parseGenealogyDate(r.date)?.sortKey ?? 50000000 + idx,
        citations: r.citations,
        mediaIds: r.mediaRefs?.map((m) => m.mediaId),
      });
    });

    person.events.forEach((ev, idx) => {
      items.push({
        id: `ev-${idx}`,
        kind: 'event',
        label: ev.type || 'Event',
        date: ev.date,
        place: ev.place,
        detail: ev.description,
        sortKey: parseGenealogyDate(ev.date)?.sortKey ?? 60000000 + idx,
        citations: ev.citations,
      });
    });

    relatives.spouses.forEach((sp, idx) => {
      const fam = data.families[sp.familyId];
      if (fam?.marriage || sp.person) {
        items.push({
          id: `marr-${sp.familyId}`,
          kind: 'marriage',
          label: sp.person ? `Marriage to ${sp.person.fullName}` : 'Marriage',
          date: fam?.marriage?.date,
          place: fam?.marriage?.place,
          sortKey: parseGenealogyDate(fam?.marriage?.date)?.sortKey ?? 55000000 + idx,
          citations: fam?.marriage?.citations,
        });
      }
    });

    if (person.death?.deceased) {
      items.push({
        id: 'death',
        kind: 'death',
        label: 'Death',
        date: person.death.date,
        place: person.death.place,
        detail: person.death.cause ? `Cause: ${person.death.cause}` : undefined,
        sortKey: parseGenealogyDate(person.death.date)?.sortKey ?? 99999990,
        citations: person.death.citations,
        mediaIds: person.death.mediaRefs?.map((m) => m.mediaId),
      });
    }

    if (person.burial) {
      items.push({
        id: 'burial',
        kind: 'burial',
        label: 'Burial',
        date: person.burial.date,
        place: person.burial.place,
        sortKey: parseGenealogyDate(person.burial.date)?.sortKey ?? 99999995,
        citations: person.burial.citations,
      });
    }

    return items.sort((a, b) => a.sortKey - b.sortKey);
  }, [person, relatives.spouses, data.families]);

  if (!person) return null;

  const lifespan = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);

  const editDatesValid =
    isDateFieldValid(draft.birthDate) &&
    (!draft.deceased || (isDateFieldValid(draft.deathDate) && isDateFieldValid(draft.burialDate))) &&
    draft.residences.every((r) => isDateFieldValid(r.date)) &&
    draft.events.every((ev) => isDateFieldValid(ev.date));

  const chronologyWarnings: string[] = [];
  const draftBirthY = extractYear(draft.birthDate);
  const draftDeathY = draft.deceased ? extractYear(draft.deathDate) : undefined;
  const draftBurialY = draft.deceased ? extractYear(draft.burialDate) : undefined;
  if (draftBirthY && draftDeathY && draftDeathY < draftBirthY) {
    chronologyWarnings.push(`Death year (${draftDeathY}) is before birth year (${draftBirthY}).`);
  }
  if (draftDeathY && draftBurialY && draftBurialY < draftDeathY) {
    chronologyWarnings.push(`Burial year (${draftBurialY}) is before death year (${draftDeathY}).`);
  }

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDatesValid) return;
    onUpdatePerson(person.id, (prev) => ({
      ...prev,
      givenName: draft.givenName.trim(),
      surname: draft.surname.trim(),
      nickname: draft.nickname.trim() || undefined,
      sex: draft.sex,
      birth:
        draft.birthDate.trim() || draft.birthPlace.trim() || prev.birth?.citations?.length
          ? {
              ...prev.birth,
              date: draft.birthDate.trim() || undefined,
              place: draft.birthPlace.trim() || undefined,
            }
          : undefined,
      death: draft.deceased
        ? {
            ...prev.death,
            deceased: true,
            date: draft.deathDate.trim() || undefined,
            place: draft.deathPlace.trim() || undefined,
            cause: draft.deathCause.trim() || undefined,
          }
        : undefined,
      burial:
        draft.burialDate.trim() || draft.burialPlace.trim() || prev.burial?.citations?.length
          ? {
              ...prev.burial,
              date: draft.burialDate.trim() || undefined,
              place: draft.burialPlace.trim() || undefined,
            }
          : undefined,
      notes: draft.notes
        .map((n) => toPersonNote(n.title, n.body))
        .filter((n): n is PersonNote => n !== null),
      residences: draft.residences.filter((r) => r.date?.trim() || r.place?.trim()),
      events: draft.events.filter((ev) => ev.type.trim() || ev.description?.trim()),
    }));
    setTab('overview');
  };

  const startMediaUpload = async (files: File[]) => {
    if (files.length === 0 || readOnly || uploading) return;
    const targetPersonId = person.id;
    setUploading(true);
    setUploadError(null);
    setUploadProgress({ completed: 0, total: files.length, currentFile: files[0].name });
    try {
      const result = await onUploadMediaForPerson(targetPersonId, files, setUploadProgress);
      const errMsg = formatUploadBatchError(result);
      if (errMsg) setUploadError(errMsg);
    } catch (err) {
      setUploadError(err instanceof Error && err.message ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await startMediaUpload(files);
  };

  const handleMediaDragEnter = (e: React.DragEvent) => {
    if (readOnly || uploading || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    mediaDragDepthRef.current += 1;
    setIsDragOverMedia(true);
  };

  const handleMediaDragOver = (e: React.DragEvent) => {
    if (readOnly || uploading || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleMediaDragLeave = (e: React.DragEvent) => {
    if (readOnly || !isDragOverMedia) return;
    e.preventDefault();
    mediaDragDepthRef.current = Math.max(0, mediaDragDepthRef.current - 1);
    if (mediaDragDepthRef.current === 0) {
      setIsDragOverMedia(false);
    }
  };

  const handleMediaDrop = (e: React.DragEvent) => {
    if (readOnly || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    mediaDragDepthRef.current = 0;
    setIsDragOverMedia(false);
    if (uploading) return;
    const files = extractDroppedFiles(e.dataTransfer);
    void startMediaUpload(files);
  };

  const handleAttachExisting = (mediaIds: string[]) => {
    if (mediaIds.length === 0) return;
    onUpdatePerson(person.id, (prev) => {
      const existing = new Set(prev.media.map((m) => m.mediaId));
      const added = mediaIds
        .filter((id) => !existing.has(id))
        .map((mediaId) =>
          data.media[mediaId]?.iconCrop ? { mediaId, isPrimary: false } : { mediaId },
        );
      if (added.length === 0) return prev;
      return { ...prev, media: [...prev.media, ...added] };
    });
    setShowAttachExisting(false);
  };

  const handleSetPrimary = (mediaId: string) => {
    onUpdatePerson(person.id, (prev) => {
      const has = prev.media.some((m) => m.mediaId === mediaId);
      const list = has ? prev.media : [...prev.media, { mediaId }];
      return {
        ...prev,
        media: list.map((m) => ({ ...m, isPrimary: m.mediaId === mediaId })),
      };
    });
  };

  const handleClearPrimary = (mediaId: string) => {
    onUpdatePerson(person.id, (prev) => ({
      ...prev,
      media: prev.media.map((m) => (m.mediaId === mediaId ? { ...m, isPrimary: false } : m)),
    }));
  };

  const handleDetachDirectMedia = (mediaId: string) => {
    onUpdatePerson(person.id, (prev) => ({
      ...prev,
      media: prev.media.filter((m) => m.mediaId !== mediaId),
    }));
  };

  const linkedDirectMediaIds = useMemo(
    () => new Set(person.media.map((pm) => pm.mediaId)),
    [person.media],
  );

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 flex items-center justify-center bg-[#181C19]/55 p-2.5 backdrop-blur-xs sm:p-5 lg:p-6"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={person.fullName}
          onClick={(e) => e.stopPropagation()}
          className="flex h-full w-full max-w-[1360px] flex-col overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl"
        >
          {/* Top Profile Banner */}
          <div className="border-b border-[#E7E0D3] bg-[#FAF6EE] px-5 pt-4 pb-3.5 sm:px-7 sm:pt-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 flex-1 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 items-center gap-4">
                  {primaryPortrait ? (
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenMedia(primaryPortrait.photo, 'Primary portrait')}
                        title="Open cover portrait"
                        className="group relative block h-14 w-14 overflow-hidden rounded-full border-2 border-[#D4CBB9] shadow-xs sm:h-16 sm:w-16"
                      >
                        <PersonAvatar
                          photo={primaryPortrait.photo}
                          crop={primaryPortrait.crop}
                          alt={person.fullName}
                          className="h-full w-full"
                          imgClassName="transition group-hover:scale-105"
                        />
                      </button>
                      {!readOnly && onUpdateMediaCrop && (
                        <button
                          type="button"
                          onClick={() => setCroppingPhoto(primaryPortrait.photo)}
                          title="Center and zoom thumbnail"
                          aria-label="Center and zoom thumbnail"
                          className="absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full border border-[#D4CBB9] bg-[#FFFDF9] text-[#2C5B46] shadow-xs transition hover:border-[#2C5B46] hover:bg-[#FAF6EE]"
                        >
                          <Crop className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div
                      className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full font-display text-xl font-bold sm:h-16 sm:w-16 sm:text-2xl ${
                        person.sex === 'M'
                          ? 'bg-[#E8F0F4] text-[#35566B]'
                          : person.sex === 'F'
                            ? 'bg-[#F6E9E7] text-[#8E4740]'
                            : 'bg-[#ECEAE4] text-[#5D5850]'
                      }`}
                    >
                      {(person.givenName[0] || '') + (person.surname[0] || '') || '?'}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate font-display text-2xl font-bold leading-tight text-[#1E2420] sm:text-3xl">
                        {person.fullName}
                      </h2>
                    </div>
                    {person.nickname && (
                      <div className="mt-0.5 truncate text-xs font-medium text-[#2C5B46]">
                        Known as "{person.nickname}"
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#646D67]">
                      {lifespan && <span className="font-medium text-[#37403A]">{lifespan}</span>}
                      {relationshipLabel && (
                        <span className="rounded-full bg-[#2C5B46]/10 px-2 py-0.5 text-[11px] font-medium text-[#2C5B46]">
                          {relationshipLabel}
                        </span>
                      )}
                      <GrandparentLineChips lines={grandparentalLines} />
                    </div>
                  </div>
                </div>

                {/* Action Strip */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingHistory(false);
                      setHistoryReaderOpen(true);
                    }}
                    title={`Open ancestor history for ${person.fullName} in reader view`}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium whitespace-nowrap text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                  >
                    <ScrollText className="h-3.5 w-3.5 shrink-0" />
                    History
                  </button>
                  {linkedVideos.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMedia(linkedVideos[0].media, linkedVideos[0].context)
                      }
                      title={`Play ${linkedVideos[0].media.title || linkedVideos[0].media.filename}`}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#2C5B46]/45 bg-[#EDF5F0] px-2.5 text-xs font-semibold whitespace-nowrap text-[#2C5B46] transition hover:border-[#2C5B46] hover:bg-[#E1EFE7]"
                    >
                      <Film className="h-3.5 w-3.5 shrink-0" />
                      Watch Video
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onFocusPerson(person.id)}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium whitespace-nowrap text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                  >
                    <Focus className="h-3.5 w-3.5 shrink-0" />
                    Center Tree
                  </button>
                  {data.meta.rootPersonId !== person.id && (
                    <button
                      type="button"
                      onClick={() => onSetRootPerson(person.id)}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium whitespace-nowrap text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                    >
                      <Home className="h-3.5 w-3.5 shrink-0" />
                      Set as Root
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const shareUrl = buildRootPersonUrl(data, person.id, window.location.href);
                      void navigator.clipboard?.writeText(shareUrl).then(() => {
                        setLinkCopied(true);
                        window.setTimeout(() => setLinkCopied(false), 1800);
                      });
                    }}
                    title={`Copy shareable link with ${person.fullName} as root`}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium whitespace-nowrap text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                  >
                    {linkCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#2C5B46]" />
                        <span className="text-[#2C5B46]">Copied link</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5 shrink-0" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                title="Close person view"
                aria-label="Close person view"
                className="shrink-0 rounded-lg p-1.5 text-[#6B736D] transition hover:bg-[#ECE5D8] hover:text-[#1E2420]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Segmented Tabs */}
            <div
              className={`mt-4 grid w-full gap-0.5 rounded-lg border border-[#E5DDD0] bg-[#EFEAE0] p-0.5 sm:inline-grid sm:w-auto ${
                readOnly ? 'grid-cols-3' : 'grid-cols-4'
              }`}
            >
              {(
                [
                  { id: 'overview', label: 'Overview', count: undefined },
                  { id: 'timeline', label: 'Timeline', count: timeline.length },
                  { id: 'media', label: 'Media', count: allMedia.length },
                  ...(!readOnly ? [{ id: 'edit' as const, label: 'Edit', count: undefined }] : []),
                ] as const
              ).map((t) => {
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`flex h-7 items-center justify-center gap-1.5 rounded-md px-3.5 text-xs font-semibold whitespace-nowrap transition ${
                      active
                        ? 'bg-[#2C5B46] text-white shadow-2xs'
                        : 'text-[#5D6660] hover:text-[#1E2420]'
                    }`}
                  >
                    <span>{t.label}</span>
                    {t.count !== undefined && t.count > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.2 text-[10px] font-medium tabular-nums ${
                          active ? 'bg-white/20 text-white' : 'bg-[#E2DACB] text-[#4E5751]'
                        }`}
                      >
                        {t.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
            {/* ================= OVERVIEW TAB ================= */}
            {tab === 'overview' && (
              <div className="space-y-5">
                {person.familyAsChildIds.length === 0 && person.familyAsSpouseIds.length === 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
                    This person is not linked to the family tree yet. Use the buttons below to link a parent, spouse, or child.
                  </div>
                )}

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)] lg:items-start">
                  <div className="space-y-5">
                    {/* Vitals Summary */}
                    <section className="rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-4">
                      <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                        <div className="flex items-start gap-2.5">
                          <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2C5B46]" />
                          <div>
                            <div className="font-semibold text-[#3C453F]">Birth</div>
                            <div className="text-[#59625C]">
                              {person.birth?.date || person.birth?.place
                                ? [person.birth.date, person.birth.place].filter(Boolean).join(' · ')
                                : 'Not recorded'}
                            </div>
                          </div>
                        </div>

                        {person.death?.deceased && (
                          <div className="flex items-start gap-2.5">
                            <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9B4D38]" />
                            <div>
                              <div className="font-semibold text-[#3C453F]">Death</div>
                              <div className="text-[#59625C]">
                                {person.death.date || person.death.place
                                  ? [person.death.date, person.death.place].filter(Boolean).join(' · ')
                                  : 'Deceased (date unknown)'}
                              </div>
                              {person.death.cause && (
                                <div className="mt-0.5 text-[11px] text-[#7B837D]">
                                  Cause: {person.death.cause}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {person.burial && (
                          <div className="flex items-start gap-2.5 sm:col-span-2">
                            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6F7872]" />
                            <div>
                              <div className="font-semibold text-[#3C453F]">Burial</div>
                              <div className="text-[#59625C]">
                                {[person.burial.date, person.burial.place].filter(Boolean).join(' · ')}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </section>

            {/* Notes */}
            <section className="rounded-xl border border-[#E8DEC9] bg-[#FDF8EC] p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-[#8C5B2D] uppercase">
                  Notes{person.notes.length > 0 ? ` (${person.notes.length})` : ''}
                </span>
                {!readOnly && !addingNote && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingNoteIdx(null);
                      setNewNoteTitle('');
                      setNewNoteText('');
                      setAddingNote(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-[#EFE9DC] px-2 py-0.5 text-[11px] font-medium text-[#2C5B46] transition hover:bg-[#E4DCCB]"
                  >
                    <Plus className="h-3 w-3" /> Add Note
                  </button>
                )}
              </div>

              {addingNote && (
                <div className="mb-2.5">
                  <NoteEditor
                    title={newNoteTitle}
                    onTitleChange={setNewNoteTitle}
                    value={newNoteText}
                    onChange={setNewNoteText}
                    autoFocus
                    submitLabel="Save note"
                    onCancel={() => {
                      setAddingNote(false);
                      setNewNoteTitle('');
                      setNewNoteText('');
                    }}
                    onSubmit={() => {
                      const nextNote = toPersonNote(newNoteTitle, newNoteText);
                      if (!nextNote) return;
                      onUpdatePerson(person.id, (p) => ({
                        ...p,
                        notes: [...p.notes, nextNote],
                      }));
                      setAddingNote(false);
                      setNewNoteTitle('');
                      setNewNoteText('');
                    }}
                  />
                </div>
              )}

              {person.notes.length === 0 && !addingNote ? (
                <div className="text-xs text-[#8A918B]">
                  No notes yet. Add stories, research links, or citations here.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {person.notes.map((n, i) => {
                    const noteTitle = getNoteTitle(n);
                    const noteBody = getNoteBody(n);
                    return editingNoteIdx === i ? (
                      <NoteEditor
                        key={i}
                        title={editingNoteTitle}
                        onTitleChange={setEditingNoteTitle}
                        value={editingNoteText}
                        onChange={setEditingNoteText}
                        autoFocus
                        submitLabel="Save note"
                        onCancel={() => {
                          setEditingNoteIdx(null);
                          setEditingNoteTitle('');
                          setEditingNoteText('');
                        }}
                        onSubmit={() => {
                          const nextNote = toPersonNote(editingNoteTitle, editingNoteText);
                          onUpdatePerson(person.id, (p) => ({
                            ...p,
                            notes: nextNote
                              ? p.notes.map((item, idx) => (idx === i ? nextNote : item))
                              : p.notes.filter((_, idx) => idx !== i),
                          }));
                          setEditingNoteIdx(null);
                          setEditingNoteTitle('');
                          setEditingNoteText('');
                        }}
                      />
                    ) : (
                      <div
                        key={i}
                        className="group relative rounded-lg border border-[#E8DEC9]/80 bg-[#FFFDF9]/80 p-2.5 pr-12"
                      >
                        {noteTitle && (
                          <div className="mb-1 text-xs font-semibold text-[#6F4C24]">
                            {noteTitle}
                          </div>
                        )}
                        <NoteContent
                          text={noteBody}
                          treeData={data}
                          onSelectPerson={onSelectPerson}
                          onOpenMediaById={handleOpenMediaById}
                        />
                        {!readOnly && (
                          <div className="absolute top-1.5 right-1.5 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => {
                                setAddingNote(false);
                                setEditingNoteIdx(i);
                                setEditingNoteTitle(noteTitle);
                                setEditingNoteText(noteBody);
                              }}
                              title="Edit note"
                              className="rounded p-1 text-[#7D847E] hover:bg-[#EFE9DC] hover:text-[#2C5B46]"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdatePerson(person.id, (p) => ({
                                  ...p,
                                  notes: p.notes.filter((_, idx) => idx !== i),
                                }))
                              }
                              title="Delete note"
                              className="rounded p-1 text-[#7D847E] hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Research Links */}
            {researchLinks.length > 0 && (
              <section className="rounded-xl border border-[#DCE5DF] bg-[#F6FAF7] p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[#2C5B46] uppercase">
                    <ExternalLink className="h-3.5 w-3.5" />
                    Research Links ({researchLinks.length})
                  </span>
                </div>
                <div className="space-y-1.5">
                  {(showAllResearchLinks ? researchLinks : researchLinks.slice(0, 6)).map((link) => (
                    <a
                      key={link.url}
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                      className="group flex items-start justify-between gap-2 rounded-lg border border-[#DFE7E2] bg-white/90 px-2.5 py-2 text-xs transition hover:border-[#2C5B46] hover:bg-white"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[#1E2420] group-hover:text-[#2C5B46] group-hover:underline">
                          {link.label}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#6B736D]">
                          <span className="rounded bg-[#EAF2ED] px-1.5 py-0.2 font-semibold text-[#2C5B46]">
                            {link.provider}
                          </span>
                          <span className="truncate">{link.contexts.join(' · ')}</span>
                        </div>
                      </div>
                      <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7A847D] transition group-hover:text-[#2C5B46]" />
                    </a>
                  ))}
                </div>
                {researchLinks.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllResearchLinks((v) => !v)}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[#2C5B46] hover:underline"
                  >
                    {showAllResearchLinks
                      ? 'Show fewer links'
                      : `Show all ${researchLinks.length} research links`}
                  </button>
                )}
              </section>
            )}
                  </div>

                  {/* Right Column: Immediate Family */}
                  <div className="space-y-5">
            {/* Parents */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[11px] font-semibold tracking-wider text-[#6B736D] uppercase">
                  Parents
                </h3>
                <div className="flex gap-1.5">
                  {!relatives.parents.father && (
                    <button
                      type="button"
                      onClick={() => onOpenAddRelative(person.id, 'father')}
                      className="inline-flex items-center gap-1 rounded-md bg-[#EFE9DC] px-2 py-0.5 text-[11px] font-medium text-[#2C5B46] hover:bg-[#E4DCCB]"
                    >
                      <Plus className="h-3 w-3" /> Father
                    </button>
                  )}
                  {!relatives.parents.mother && (
                    <button
                      type="button"
                      onClick={() => onOpenAddRelative(person.id, 'mother')}
                      className="inline-flex items-center gap-1 rounded-md bg-[#EFE9DC] px-2 py-0.5 text-[11px] font-medium text-[#2C5B46] hover:bg-[#E4DCCB]"
                    >
                      <Plus className="h-3 w-3" /> Mother
                    </button>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                {relatives.parents.father && (
                  <RelativeChip
                    person={relatives.parents.father}
                    role="Father"
                    onClick={() => onSelectPerson(relatives.parents.father!.id)}
                  />
                )}
                {relatives.parents.mother && (
                  <RelativeChip
                    person={relatives.parents.mother}
                    role="Mother"
                    onClick={() => onSelectPerson(relatives.parents.mother!.id)}
                  />
                )}
                {!relatives.parents.father && !relatives.parents.mother && (
                  <div className="rounded-lg border border-dashed border-[#DDD5C7] px-3 py-2.5 text-xs text-[#8A918B]">
                    No parents recorded yet.
                  </div>
                )}
              </div>
            </section>

            {/* Spouses & Children */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[11px] font-semibold tracking-wider text-[#6B736D] uppercase">
                  Spouses & Children
                </h3>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenAddRelative(person.id, 'spouse')}
                    className="inline-flex items-center gap-1 rounded-md bg-[#EFE9DC] px-2 py-0.5 text-[11px] font-medium text-[#2C5B46] hover:bg-[#E4DCCB]"
                  >
                    <Heart className="h-3 w-3" /> Add Spouse
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAddRelative(person.id, 'child')}
                    className="inline-flex items-center gap-1 rounded-md bg-[#EFE9DC] px-2 py-0.5 text-[11px] font-medium text-[#2C5B46] hover:bg-[#E4DCCB]"
                  >
                    <UserPlus className="h-3 w-3" /> Add Child
                  </button>
                </div>
              </div>

              {relatives.spouses.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#DDD5C7] px-3 py-2.5 text-xs text-[#8A918B]">
                  No spouse or children recorded.
                </div>
              ) : (
                <div className="space-y-3">
                  {relatives.spouses.map((sp) => (
                    <div
                      key={sp.familyId}
                      className="rounded-xl border border-[#E6DFD2] bg-[#FCF9F3] p-3"
                    >
                      {sp.person ? (
                        <RelativeChip
                          person={sp.person}
                          role="Spouse"
                          onClick={() => onSelectPerson(sp.person!.id)}
                        />
                      ) : (
                        <div className="text-xs font-medium text-[#7A827C]">Unknown spouse</div>
                      )}

                      {/* Marriage details + inline editor */}
                      {editingMarriageFamId === sp.familyId ? (
                        <div className="mt-2 space-y-2 rounded-lg border border-[#DDD5C7] bg-white p-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            <DateInput
                              compact
                              value={marriageDraft.date}
                              onChange={(val) =>
                                setMarriageDraft((m) => ({ ...m, date: val }))
                              }
                              placeholder="Marriage date"
                            />
                            <input
                              value={marriageDraft.place}
                              onChange={(e) =>
                                setMarriageDraft((m) => ({ ...m, place: e.target.value }))
                              }
                              placeholder="Marriage place"
                              className="h-fit rounded-lg border border-[#D8D0C2] px-2 py-1 text-xs outline-none focus:border-[#2C5B46]"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingMarriageFamId(null)}
                              className="rounded px-2 py-0.5 text-[11px] text-[#6B736D] hover:bg-[#EFE9DC]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={!isDateFieldValid(marriageDraft.date)}
                              onClick={() => {
                                if (!isDateFieldValid(marriageDraft.date)) return;
                                onUpdateMarriage(sp.familyId, marriageDraft.date, marriageDraft.place);
                                setEditingMarriageFamId(null);
                              }}
                              className="inline-flex items-center gap-1 rounded bg-[#2C5B46] px-2.5 py-0.5 text-[11px] font-medium text-white disabled:opacity-40"
                            >
                              <Check className="h-3 w-3" /> Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[11px] text-[#7A543E]">
                          <div className="flex items-center gap-1.5">
                            <Heart className="h-3 w-3 shrink-0" />
                            <span>
                              {sp.marriageDate || sp.marriagePlace
                                ? `Married ${[sp.marriageDate, sp.marriagePlace].filter(Boolean).join(' · ')}`
                                : 'Marriage details not recorded'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMarriageFamId(sp.familyId);
                              setMarriageDraft({
                                date: sp.marriageDate || '',
                                place: sp.marriagePlace || '',
                              });
                            }}
                            className="text-[11px] font-medium text-[#2C5B46] hover:underline"
                          >
                            Edit
                          </button>
                        </div>
                      )}

                      {/* Children list */}
                      <div className="mt-2.5 border-t border-[#ECE6DA] pt-2">
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-[10px] font-semibold tracking-wider text-[#7A827C] uppercase">
                            Children ({sp.children.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => onOpenAddRelative(person.id, 'child', sp.familyId)}
                            className="text-[11px] font-medium text-[#2C5B46] hover:underline"
                          >
                            + Add child
                          </button>
                        </div>
                        <div className="space-y-1">
                          {sp.children.map((ch) => (
                            <div key={ch.id} className="group flex items-center gap-1">
                              <div className="min-w-0 flex-1">
                                <RelativeChip
                                  person={ch}
                                  compact
                                  onClick={() => onSelectPerson(ch.id)}
                                />
                              </div>
                              <button
                                type="button"
                                title="Unlink child from this family"
                                onClick={() => onUnlinkChild(sp.familyId, ch.id)}
                                className="rounded p-1 text-[#999F9A] opacity-0 transition group-hover:opacity-100 hover:bg-red-50 hover:text-red-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Siblings */}
            {relatives.siblings.length > 0 && (
              <section>
                <div className="mb-2 flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-[#6B736D]" />
                  <h3 className="text-[11px] font-semibold tracking-wider text-[#6B736D] uppercase">
                    Siblings ({relatives.siblings.length})
                  </h3>
                </div>
                <div className="space-y-1">
                  {relatives.siblings.map((sib) => (
                    <RelativeChip
                      key={sib.id}
                      person={sib}
                      compact
                      onClick={() => onSelectPerson(sib.id)}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Half-Siblings */}
            {relatives.halfSiblings.length > 0 && (
              <section>
                <div className="mb-2 flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-[#6B736D]" />
                  <h3 className="text-[11px] font-semibold tracking-wider text-[#6B736D] uppercase">
                    Half-Siblings ({relatives.halfSiblings.length})
                  </h3>
                </div>
                <div className="space-y-1">
                  {relatives.halfSiblings.map((sib) => (
                    <RelativeChip
                      key={sib.id}
                      person={sib}
                      compact
                      onClick={() => onSelectPerson(sib.id)}
                    />
                  ))}
                </div>
              </section>
            )}
                  </div>
                </div>
              </div>
            )}

        {/* ================= TIMELINE TAB ================= */}
        {tab === 'timeline' && (
          <div className="mx-auto max-w-4xl space-y-4">
            {timeline.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#DDD5C7] py-10 text-center text-xs text-[#7D847E]">
                No dated life events recorded yet. Switch to Edit to add vitals or residences.
              </div>
            ) : (
              <div className="relative space-y-3 border-l-2 border-[#E2DACB] pl-4">
                {timeline.map((ev) => {
                  const citCount = ev.citations?.length || 0;
                  const isExpanded = Boolean(expandedCitations[ev.id]);
                  return (
                    <div
                      key={ev.id}
                      className="relative rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3"
                    >
                      <div
                        className={`absolute top-4 -left-[21px] h-2.5 w-2.5 rounded-full border-2 border-[#FFFDF9] ${
                          ev.kind === 'birth'
                            ? 'bg-[#2C5B46]'
                            : ev.kind === 'death' || ev.kind === 'burial'
                              ? 'bg-[#9B4D38]'
                              : ev.kind === 'marriage'
                                ? 'bg-[#C06B3E]'
                                : 'bg-[#6F8593]'
                        }`}
                      />
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-[#1E2420]">{ev.label}</div>
                        {ev.date && (
                          <span className="shrink-0 rounded bg-[#EFE9DC] px-1.5 py-0.5 font-mono-code text-[10px] font-medium text-[#464F49]">
                            {ev.date}
                          </span>
                        )}
                      </div>
                      {ev.place && (
                        <div className="mt-1 flex items-start gap-1 text-xs text-[#59625C]">
                          <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-[#868F89]" />
                          <span>{ev.place}</span>
                        </div>
                      )}
                      {ev.detail && (
                        <p className="mt-1 text-xs text-[#4C554F]">{ev.detail}</p>
                      )}

                      {citCount > 0 && (
                        <div className="mt-2 border-t border-[#ECE6DA] pt-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCitations((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }))
                            }
                            className="flex items-center gap-1 text-[11px] font-medium text-[#2C5B46] hover:underline"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            <BookOpen className="h-3 w-3" />
                            {citCount} source citation{citCount === 1 ? '' : 's'}
                          </button>

                          {isExpanded && (
                            <div className="mt-2 space-y-2">
                              {ev.citations!.map((cit, ci) => {
                                const src = data.sources[cit.sourceId];
                                return (
                                  <div
                                    key={ci}
                                    className="rounded-lg border border-[#E5DEC9] bg-white p-2.5 text-[11px]"
                                  >
                                    <div className="font-semibold text-[#1E2420]">
                                      {src?.abbr || cit.sourceId}
                                    </div>
                                    {cit.page && (
                                      <div className="mt-0.5 text-[#5D6660]">{cit.page}</div>
                                    )}
                                    {cit.text && (
                                      <div className="mt-1 whitespace-pre-wrap rounded bg-[#FAF6EE] p-1.5 text-[11px] text-[#454E48]">
                                        {cit.text}
                                      </div>
                                    )}
                                    {cit.webTags && cit.webTags.length > 0 && (
                                      <div className="mt-1.5 flex flex-wrap gap-2">
                                        {cit.webTags.map((wt, wi) => (
                                          <a
                                            key={wi}
                                            href={wt.url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 text-[#2C5B46] hover:underline"
                                          >
                                            <ExternalLink className="h-3 w-3" />
                                            {wt.name || 'Source link'}
                                          </a>
                                        ))}
                                      </div>
                                    )}
                                    {cit.mediaRefs && cit.mediaRefs.length > 0 && (
                                      <div className="mt-2 flex flex-wrap gap-1.5">
                                        {cit.mediaRefs.map((mr, mi) => {
                                          const mItem = data.media[mr.mediaId];
                                          if (!mItem) return null;
                                          return (
                                            <button
                                              key={mi}
                                              type="button"
                                              onClick={() => onOpenMedia(mItem, src?.abbr)}
                                              className="inline-flex items-center gap-1 rounded border border-[#DDD5C7] bg-[#FAF6EE] px-2 py-0.5 text-[10px] font-medium text-[#2E3631] hover:border-[#2C5B46]"
                                            >
                                              <ImageIcon className="h-3 w-3 text-[#2C5B46]" />
                                              {mItem.filename}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Person-level Research Citations if present */}
            {person.citations.length > 0 && (
              <div className="rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCitations((prev) => ({ ...prev, _person: !(prev._person ?? true) }))
                  }
                  className="flex w-full items-center justify-between text-xs font-semibold text-[#3B443E]"
                >
                  <span className="flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-[#2C5B46]" />
                    Research citations ({person.citations.length})
                  </span>
                  {(expandedCitations._person ?? true) ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
                {(expandedCitations._person ?? true) && (
                  <div className="mt-2 space-y-2">
                    {person.citations.map((cit, i) => {
                      const src = data.sources[cit.sourceId];
                      return (
                        <div key={i} className="rounded-lg border border-[#E5DEC9] bg-white p-2.5 text-[11px]">
                          <div className="font-semibold text-[#1E2420]">
                            {src?.abbr || src?.title || cit.sourceId}
                          </div>
                          {cit.page && <div className="mt-0.5 text-[#5D6660]">{cit.page}</div>}
                          {cit.text && (
                            <div className="mt-1 whitespace-pre-wrap rounded bg-[#FAF6EE] p-1.5 text-[11px] text-[#454E48]">
                              {cit.text}
                            </div>
                          )}
                          {cit.webTags && cit.webTags.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-2">
                              {cit.webTags.map((wt, wi) => (
                                <a
                                  key={wi}
                                  href={wt.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[#2C5B46] hover:underline"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  {wt.name || 'Source link'}
                                </a>
                              ))}
                            </div>
                          )}
                          {cit.mediaRefs && cit.mediaRefs.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {cit.mediaRefs.map((mr, mi) => {
                                const mItem = data.media[mr.mediaId];
                                if (!mItem) return null;
                                return (
                                  <button
                                    key={mi}
                                    type="button"
                                    onClick={() => onOpenMedia(mItem, src?.abbr)}
                                    className="inline-flex items-center gap-1 rounded border border-[#DDD5C7] bg-[#FAF6EE] px-2 py-0.5 text-[10px] font-medium text-[#2E3631] hover:border-[#2C5B46]"
                                  >
                                    <ImageIcon className="h-3 w-3 text-[#2C5B46]" />
                                    {mItem.filename}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Name Citations if present */}
            {person.nameCitations.length > 0 && (
              <div className="rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCitations((prev) => ({ ...prev, _name: !prev._name }))
                  }
                  className="flex w-full items-center justify-between text-xs font-semibold text-[#3B443E]"
                >
                  <span className="flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5 text-[#2C5B46]" />
                    Name citations ({person.nameCitations.length})
                  </span>
                  {expandedCitations._name ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </button>
                {expandedCitations._name && (
                  <div className="mt-2 space-y-1.5">
                    {person.nameCitations.map((cit, i) => (
                      <div key={i} className="rounded-lg border border-[#ECE6DA] bg-white p-2 text-[11px]">
                        <div className="font-medium text-[#1E2420]">
                          {data.sources[cit.sourceId]?.abbr || cit.sourceId}
                        </div>
                        {cit.page && <div className="text-[#666E68]">{cit.page}</div>}
                        {cit.webTags && cit.webTags.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-2">
                            {cit.webTags.map((wt, wi) => (
                              <a
                                key={wi}
                                href={wt.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[#2C5B46] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                {wt.name || 'Source link'}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================= MEDIA TAB ================= */}
        {tab === 'media' && (
          <div
            onDragEnter={handleMediaDragEnter}
            onDragOver={handleMediaDragOver}
            onDragLeave={handleMediaDragLeave}
            onDrop={handleMediaDrop}
            className={`relative space-y-3 rounded-xl transition ${
              isDragOverMedia ? 'ring-2 ring-[#2C5B46] ring-offset-2' : ''
            }`}
          >
            {isDragOverMedia && (
              <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#2C5B46] bg-[#FAF6EE]/90 px-4 text-center text-[#2C5B46] backdrop-blur-xs">
                <Upload className="mb-1.5 h-6 w-6" />
                <div className="text-xs font-semibold">Drop files to upload</div>
                <div className="mt-0.5 text-[11px] text-[#5A635D]">
                  Files will be attached to {person.fullName}
                </div>
              </div>
            )}
            {!readOnly && (
              <div className="flex flex-wrap gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*,.htm,.html,.pdf,.txt"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  title="Upload one or more photos, videos, or documents"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#224837] disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {formatUploadButtonLabel(uploading, uploadProgress)}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAttachExisting(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs font-medium text-[#37403A] hover:bg-[#F5F0E6]"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  Attach Existing
                </button>
              </div>
            )}

            {uploadError && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <span>{uploadError}</span>
                <button
                  type="button"
                  onClick={() => setUploadError(null)}
                  aria-label="Dismiss upload error"
                  className="rounded p-0.5 text-red-600 hover:bg-red-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {allMedia.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#DDD5C7] py-10 text-center text-xs text-[#7D847E]">
                No photos, videos, or documents linked to this person yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
                {allMedia.map((entry) => {
                  const isDoc = isDocumentMedia(entry.media);
                  const isVideo = isVideoMedia(entry.media);
                  const isActivePortrait = primaryPortrait?.photo.id === entry.media.id;
                  return (
                    <div
                      key={entry.media.id}
                      className="group overflow-hidden rounded-xl border border-[#E5DEC9] bg-white shadow-2xs transition hover:border-[#2C5B46]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onOpenMedia(
                            entry.media,
                            entry.context,
                            !isDoc && !isVideo ? imageGallery : undefined,
                          )
                        }
                        className="relative block h-36 w-full overflow-hidden bg-[#F1ECE2] sm:h-40"
                      >
                        {isDoc ? (
                          <div className="flex h-full flex-col items-center justify-center gap-1.5 p-3 text-[#8C4D2D]">
                            <FileText className="h-7 w-7" />
                            <span className="line-clamp-2 text-center text-[11px] font-medium">
                              {entry.media.title}
                            </span>
                          </div>
                        ) : isVideo ? (
                          <div className="relative flex h-full w-full items-center justify-center bg-[#1D211E]">
                            <video
                              src={getMediaAssetUrl(entry.media)}
                              muted
                              playsInline
                              preload="metadata"
                              className="h-full w-full object-cover opacity-85 transition group-hover:scale-105"
                            />
                            <span className="pointer-events-none absolute rounded-full bg-black/65 px-2.5 py-1 text-[10px] font-semibold text-white">
                              Play video
                            </span>
                          </div>
                        ) : (
                          <img
                            src={getMediaAssetUrl(entry.media)}
                            alt={entry.media.title}
                            loading="lazy"
                            className="h-full w-full object-cover transition group-hover:scale-105"
                          />
                        )}
                        {isActivePortrait && (
                          <span className="absolute top-1.5 left-1.5 rounded-full bg-[#2C5B46] px-2 py-0.5 text-[9px] font-semibold text-white">
                            Portrait
                          </span>
                        )}
                      </button>
                      <div className="p-2">
                        <div className="truncate text-[11px] font-semibold text-[#1E2420]">
                          {entry.media.title}
                        </div>
                        <div className="truncate text-[10px] text-[#7D847E]">{entry.context}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          {entry.media.sourceUrl && (
                            <a
                              href={entry.media.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              title={entry.media.sourceLabel || entry.media.sourceUrl}
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#2C5B46] hover:underline"
                            >
                              <ExternalLink className="h-2.5 w-2.5" /> Source
                            </a>
                          )}
                          {!readOnly && !isDoc && !isVideo && !isActivePortrait && (
                            <button
                              type="button"
                              onClick={() => handleSetPrimary(entry.media.id)}
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#2C5B46] hover:underline"
                            >
                              <Star className="h-2.5 w-2.5" /> Set portrait
                            </button>
                          )}
                          {!readOnly && !isDoc && !isVideo && isActivePortrait && onUpdateMediaCrop && (
                            <button
                              type="button"
                              onClick={() => setCroppingPhoto(entry.media)}
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#2C5B46] hover:underline"
                            >
                              <Crop className="h-2.5 w-2.5" /> Frame
                            </button>
                          )}
                          {!readOnly && !isDoc && !isVideo && isActivePortrait && (
                            <button
                              type="button"
                              onClick={() => handleClearPrimary(entry.media.id)}
                              className="text-[10px] text-[#6B736D] hover:underline"
                            >
                              Clear portrait
                            </button>
                          )}
                          {!readOnly && entry.isDirect && (
                            <button
                              type="button"
                              onClick={() => handleDetachDirectMedia(entry.media.id)}
                              className="ml-auto text-[10px] text-[#9B4D38] hover:underline"
                            >
                              Detach
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= EDIT TAB ================= */}
        {tab === 'edit' && (
          <form onSubmit={handleSaveEdit} className="mx-auto max-w-4xl space-y-4">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[#4E5751]">Given name(s)</label>
                <input
                  value={draft.givenName}
                  onChange={(e) => setDraft((d) => ({ ...d, givenName: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-sm outline-none focus:border-[#2C5B46]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4E5751]">Surname</label>
                <input
                  value={draft.surname}
                  onChange={(e) => setDraft((d) => ({ ...d, surname: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-sm outline-none focus:border-[#2C5B46]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#4E5751]">
                Known as / Nickname
              </label>
              <input
                value={draft.nickname}
                onChange={(e) => setDraft((d) => ({ ...d, nickname: e.target.value }))}
                placeholder="e.g. Bryan, Pap, Polly (call name or nickname)"
                className="mt-1 w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-sm outline-none focus:border-[#2C5B46]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#4E5751]">Sex</label>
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
                    onClick={() => setDraft((d) => ({ ...d, sex: opt.v }))}
                    className={`flex-1 rounded-lg border py-1.5 text-xs font-medium ${
                      draft.sex === opt.v
                        ? 'border-[#2C5B46] bg-[#2C5B46] text-white'
                        : 'border-[#D8D0C2] bg-white text-[#4E5751]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-start">
            <div className="space-y-2 rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3">
              <div className="text-[11px] font-semibold text-[#2C5B46] uppercase">Birth</div>
              <DateInput
                value={draft.birthDate}
                onChange={(val) => setDraft((d) => ({ ...d, birthDate: val }))}
                placeholder="Date (e.g. 15 MAR 1974 or ABT 1850)"
              />
              <input
                value={draft.birthPlace}
                onChange={(e) => setDraft((d) => ({ ...d, birthPlace: e.target.value }))}
                placeholder="Place"
                className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#9B4D38]">
                <input
                  type="checkbox"
                  checked={draft.deceased}
                  onChange={(e) => setDraft((d) => ({ ...d, deceased: e.target.checked }))}
                  className="accent-[#9B4D38]"
                />
                DECEASED
              </label>
              {draft.deceased && (
                <>
                  <DateInput
                    value={draft.deathDate}
                    onChange={(val) => setDraft((d) => ({ ...d, deathDate: val }))}
                    placeholder="Death date"
                  />
                  <input
                    value={draft.deathPlace}
                    onChange={(e) => setDraft((d) => ({ ...d, deathPlace: e.target.value }))}
                    placeholder="Death place"
                    className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                  />
                  <input
                    value={draft.deathCause}
                    onChange={(e) => setDraft((d) => ({ ...d, deathCause: e.target.value }))}
                    placeholder="Cause of death (optional)"
                    className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                  />
                  <div className="pt-1 text-[11px] font-semibold text-[#646D67]">Burial</div>
                  <DateInput
                    value={draft.burialDate}
                    onChange={(val) => setDraft((d) => ({ ...d, burialDate: val }))}
                    placeholder="Burial date"
                  />
                  <input
                    value={draft.burialPlace}
                    onChange={(e) => setDraft((d) => ({ ...d, burialPlace: e.target.value }))}
                    placeholder="Cemetery / Burial place"
                    className="w-full rounded-lg border border-[#D8D0C2] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#2C5B46]"
                  />
                </>
              )}
            </div>
            </div>

            {chronologyWarnings.length > 0 && (
              <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900">
                {chronologyWarnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            )}

            {/* Residences */}
            <div className="space-y-2 rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#4E5751] uppercase">
                  Residences ({draft.residences.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      residences: [...d.residences, { date: '', place: '' }],
                    }))
                  }
                  className="text-[11px] font-medium text-[#2C5B46] hover:underline"
                >
                  + Add
                </button>
              </div>
              {draft.residences.map((r, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <DateInput
                    compact
                    value={r.date || ''}
                    onChange={(val) =>
                      setDraft((d) => ({
                        ...d,
                        residences: d.residences.map((item, idx) =>
                          idx === i ? { ...item, date: val } : item,
                        ),
                      }))
                    }
                    placeholder="Year / date"
                    className="w-28 shrink-0"
                  />
                  <input
                    value={r.place || ''}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        residences: d.residences.map((item, idx) =>
                          idx === i ? { ...item, place: e.target.value } : item,
                        ),
                      }))
                    }
                    placeholder="Place"
                    className="min-w-0 flex-1 rounded-lg border border-[#D8D0C2] bg-white px-2 py-1 text-xs outline-none focus:border-[#2C5B46]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        residences: d.residences.filter((_, idx) => idx !== i),
                      }))
                    }
                    className="rounded p-1 text-[#999F9A] hover:text-red-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Custom Events */}
            <div className="space-y-2 rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#4E5751] uppercase">
                  Custom Events ({draft.events.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      events: [...d.events, { type: 'Event', date: '', place: '', description: '' }],
                    }))
                  }
                  className="text-[11px] font-medium text-[#2C5B46] hover:underline"
                >
                  + Add
                </button>
              </div>
              {draft.events.map((ev, i) => (
                <div key={i} className="space-y-1.5 rounded-lg border border-[#E7E0D3] bg-white p-2">
                  <div className="flex items-start gap-1.5">
                    <input
                      value={ev.type}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          events: d.events.map((item, idx) =>
                            idx === i ? { ...item, type: e.target.value } : item,
                          ),
                        }))
                      }
                      placeholder="Type (e.g. Military)"
                      className="flex-1 rounded-lg border border-[#D8D0C2] px-2 py-1 text-xs"
                    />
                    <DateInput
                      compact
                      value={ev.date || ''}
                      onChange={(val) =>
                        setDraft((d) => ({
                          ...d,
                          events: d.events.map((item, idx) =>
                            idx === i ? { ...item, date: val } : item,
                          ),
                        }))
                      }
                      placeholder="Date"
                      className="w-28 shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          events: d.events.filter((_, idx) => idx !== i),
                        }))
                      }
                      className="p-1 text-[#999F9A] hover:text-red-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input
                    value={ev.place || ''}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        events: d.events.map((item, idx) =>
                          idx === i ? { ...item, place: e.target.value } : item,
                        ),
                      }))
                    }
                    placeholder="Place"
                    className="w-full rounded border border-[#D8D0C2] px-2 py-1 text-xs"
                  />
                  <input
                    value={ev.description || ''}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        events: d.events.map((item, idx) =>
                          idx === i ? { ...item, description: e.target.value } : item,
                        ),
                      }))
                    }
                    placeholder="Description"
                    className="w-full rounded border border-[#D8D0C2] px-2 py-1 text-xs"
                  />
                </div>
              ))}
            </div>

            {/* Notes */}
            <div className="space-y-2 rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#4E5751] uppercase">
                  Notes ({draft.notes.length})
                </span>
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, notes: [...d.notes, { title: '', body: '' }] }))}
                  className="text-[11px] font-medium text-[#2C5B46] hover:underline"
                >
                  + Add Note
                </button>
              </div>
              {draft.notes.map((n, i) => (
                <div key={i} className="space-y-1">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({ ...d, notes: d.notes.filter((_, idx) => idx !== i) }))
                      }
                      className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#9B4D38] hover:underline"
                    >
                      <X className="h-3 w-3" /> Remove note
                    </button>
                  </div>
                  <NoteEditor
                    rows={3}
                    title={n.title}
                    onTitleChange={(nextTitle) =>
                      setDraft((d) => ({
                        ...d,
                        notes: d.notes.map((item, idx) => (idx === i ? { ...item, title: nextTitle } : item)),
                      }))
                    }
                    value={n.body}
                    onChange={(val) =>
                      setDraft((d) => ({
                        ...d,
                        notes: d.notes.map((item, idx) => (idx === i ? { ...item, body: val } : item)),
                      }))
                    }
                  />
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-[#E7E0D3] pt-3">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#9B4D38] hover:bg-red-50"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onDeletePerson(person.id)}
                    className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="text-xs text-[#6B736D] hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTab('overview')}
                  className="rounded-lg border border-[#D8D0C2] px-3 py-1.5 text-xs font-medium text-[#4E5751]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!editDatesValid}
                  className="rounded-lg bg-[#2C5B46] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#224837] disabled:opacity-40"
                >
                  Save Changes
                </button>
              </div>
            </div>
          </form>
        )}
          </div>
        </div>
      </div>

      {showAttachExisting && !readOnly && (
        <AttachMediaModal
          data={data}
          personName={person.fullName}
          alreadyLinkedIds={linkedDirectMediaIds}
          onClose={() => setShowAttachExisting(false)}
          onAttach={handleAttachExisting}
          onPreview={(item) => onOpenMedia(item)}
        />
      )}

      {croppingPhoto && onUpdateMediaCrop && (
        <PortraitCropModal
          photo={data.media[croppingPhoto.id] || croppingPhoto}
          initialCrop={
            person.media.find((m) => m.mediaId === croppingPhoto.id)?.crop ??
            (data.media[croppingPhoto.id] || croppingPhoto).iconCrop
          }
          personName={person.fullName}
          onClose={() => setCroppingPhoto(null)}
          onSave={(crop) => onUpdateMediaCrop(person.id, croppingPhoto.id, crop)}
        />
      )}

      {historyReaderOpen && (
        <div
          role="region"
          aria-label={historySubject.title}
          className="fixed inset-0 z-[45] flex flex-col bg-[#FFFDF9]"
        >
          <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5DDD0] bg-[#FAF6EE]/95 px-4 py-3 backdrop-blur-sm sm:px-6">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setHistoryReaderOpen(false);
                  setHistoryPrintView(false);
                  setEditingHistory(false);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Tree
              </button>
              <div className="flex min-w-0 items-center gap-2">
                <ScrollText className="h-4 w-4 shrink-0 text-[#2C5B46]" />
                <h3 className="truncate font-display text-base font-bold text-[#1E2420] sm:text-lg">
                  {historySubject.title}
                </h3>
              </div>
              {showHistoryTrackSwitcher && !editingHistory && (
                <div
                  role="tablist"
                  aria-label="History line filter"
                  className="inline-flex rounded-lg border border-[#D8D0C2] bg-white p-0.5 text-[11px]"
                >
                  {(
                    [
                      { id: 'all', label: 'Combined' },
                      { id: 'paternal', label: 'Paternal Line' },
                      { id: 'maternal', label: 'Maternal Line' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={historyTrack === opt.id}
                      onClick={() => setHistoryTrack(opt.id)}
                      className={`rounded-md px-2 py-0.5 font-medium transition ${
                        historyTrack === opt.id
                          ? 'bg-[#2C5B46] text-white'
                          : 'text-[#4E5751] hover:text-[#1E2420]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {!editingHistory && (
                <button
                  type="button"
                  onClick={() => setHistoryPrintView(true)}
                  title="Open clean print-ready view or save as PDF"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-3 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print View
                </button>
              )}
              {!readOnly && !editingHistory && (
                <>
                  {!hasSavedHistory && !sharedHistoryFrom ? (
                    <button
                      type="button"
                      onClick={() => handleSaveGeneratedHistory(activeHistoryMarkdown)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3 text-xs font-semibold text-white transition hover:bg-[#224837]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save to Person
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryDraft(activeHistoryMarkdown);
                          setEditingHistory(true);
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-3 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const fresh = generateAncestorHistory(data, person.id, {
                            branchFilter: historyTrack,
                          });
                          setHistoryDraft(fresh);
                          setEditingHistory(true);
                        }}
                        title="Regenerate draft from current tree data"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-3 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Regenerate
                      </button>
                    </>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setHistoryReaderOpen(false);
                  setHistoryPrintView(false);
                  setEditingHistory(false);
                }}
                aria-label="Close history view"
                className="rounded-lg p-1.5 text-[#5E6761] transition hover:bg-[#ECE5D8]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-4xl px-5 py-7 sm:px-10 sm:py-10">
              {editingHistory && !readOnly ? (
                <div className="space-y-3">
                  <textarea
                    value={historyDraft}
                    onChange={(e) => setHistoryDraft(e.target.value)}
                    rows={28}
                    className="w-full rounded-xl border border-[#D4CBB9] bg-white p-3.5 font-mono-code text-xs leading-relaxed text-[#1E2420] focus:border-[#2C5B46] focus:outline-none"
                  />
                  <div className="flex items-center justify-between gap-2">
                    {hasSavedHistory && (
                      <button
                        type="button"
                        onClick={() => handleSaveGeneratedHistory('')}
                        className="text-xs font-medium text-[#9B4D38] hover:underline"
                      >
                        Revert to live generated
                      </button>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingHistory(false)}
                        className="rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs font-medium text-[#4E5751] hover:bg-[#F3EEE4]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveGeneratedHistory(historyDraft)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#224837]"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save History
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <NoteContent
                  text={activeHistoryMarkdown}
                  className="space-y-3 text-[15px] leading-7"
                  treeData={data}
                  showToc
                  numberSections
                  showInsetMaps
                  showLineChips
                  showDocuments
                  lineRootPersonId={person.id}
                  bottomLabel="Interactive migration map"
                  storiesAppendix={hasStoriesAppendix ? storiesAppendix : undefined}
                  loadedStories={hasStoriesAppendix ? loadedStories : undefined}
                  bottomSlot={(sectionNumber) => (
                    <MigrationView
                      data={data}
                      rootPersonId={person.id}
                      selectedPersonId={person.id}
                      embedded
                      sectionNumber={sectionNumber}
                      onSelectPerson={(targetId) => {
                        setHistoryReaderOpen(false);
                        setEditingHistory(false);
                        onSelectPerson(targetId);
                      }}
                      onFocusInTree={(targetId) => {
                        setHistoryReaderOpen(false);
                        setEditingHistory(false);
                        onFocusPerson(targetId);
                      }}
                    />
                  )}
                  onSelectPerson={(targetId) => {
                    setHistoryReaderOpen(false);
                    setHistoryPrintView(false);
                    setEditingHistory(false);
                    onSelectPerson(targetId);
                  }}
                  onOpenMediaById={handleOpenMediaById}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {historyReaderOpen &&
        !editingHistory &&
        createPortal(
          <div
            className={
              historyPrintView
                ? 'history-print-portal fixed inset-0 z-[70] flex flex-col overflow-y-auto bg-[#E5E0D7]'
                : 'history-print-portal'
            }
            data-preview={historyPrintView ? 'true' : 'false'}
            data-layout={printLayout}
          >
            <div className="history-print-toolbar sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-[#D5CEC2] bg-[#FAF6EE]/95 px-5 py-3 shadow-sm backdrop-blur-sm">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => setHistoryPrintView(false)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#D4CBB9] bg-white px-3 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Reader
                </button>
                <span className="hidden truncate text-xs font-semibold text-[#4E5751] sm:inline">
                  Printable View: {historySubject.title}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="group"
                  aria-label="Print layout"
                  className="inline-flex rounded-lg border border-[#D4CBB9] bg-white p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    aria-pressed={printLayout === 'continuous'}
                    onClick={() => setPrintLayout('continuous')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      printLayout === 'continuous'
                        ? 'bg-[#2C5B46] text-white'
                        : 'text-[#4E5751] hover:text-[#1E2420]'
                    }`}
                  >
                    Continuous
                  </button>
                  <button
                    type="button"
                    aria-pressed={printLayout === 'letter'}
                    onClick={() => setPrintLayout('letter')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      printLayout === 'letter'
                        ? 'bg-[#2C5B46] text-white'
                        : 'text-[#4E5751] hover:text-[#1E2420]'
                    }`}
                  >
                    8.5 × 11 Pages
                  </button>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#383F3A] select-none">
                  <input
                    type="checkbox"
                    checked={printIncludeMaps}
                    onChange={(e) => setPrintIncludeMaps(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#C7BEB0] accent-[#2C5B46]"
                  />
                  Include maps
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#383F3A] select-none">
                  <input
                    type="checkbox"
                    checked={printIncludeDocs}
                    onChange={(e) => setPrintIncludeDocs(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#C7BEB0] accent-[#2C5B46]"
                  />
                  Include documents
                </label>
                {hasStoriesAppendix && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#383F3A] select-none">
                    <input
                      type="checkbox"
                      checked={printIncludeStories}
                      onChange={(e) => setPrintIncludeStories(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-[#C7BEB0] accent-[#2C5B46]"
                    />
                    Include stories
                  </label>
                )}
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#383F3A] select-none">
                  <input
                    type="checkbox"
                    checked={printIncludeToc}
                    onChange={(e) => setPrintIncludeToc(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-[#C7BEB0] accent-[#2C5B46]"
                  />
                  Table of contents
                </label>
                {hasStoriesAppendix && printIncludeStories && loadedStories.isLoading && (
                  <span className="rounded-md border border-[#D8D0C2] bg-white px-2 py-1 font-mono-code text-[11px] text-[#59625C]">
                    Loading stories ({loadedStories.loadedCount}/{loadedStories.totalCount})...
                  </span>
                )}
                {printLayout === 'letter' && (
                  <>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#383F3A] select-none">
                      <input
                        type="checkbox"
                        checked={printShowPageNumbers}
                        onChange={(e) => setPrintShowPageNumbers(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[#C7BEB0] accent-[#2C5B46]"
                      />
                      Page numbers
                    </label>
                    <label
                      className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#383F3A] select-none"
                      title="Mirror inner binding gutters (0.75 in) and outer margins (0.55 in) across facing odd/even book pages"
                    >
                      <input
                        type="checkbox"
                        checked={printMirrorPages}
                        onChange={(e) => setPrintMirrorPages(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[#C7BEB0] accent-[#2C5B46]"
                      />
                      Mirror facing pages
                    </label>
                    <label
                      className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#383F3A] select-none"
                      title="Add 0.125 in print bleed on all four edges (8.75 x 11.25 in sheet) for commercial book printers"
                    >
                      <input
                        type="checkbox"
                        checked={printBookBleed}
                        onChange={(e) => setPrintBookBleed(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[#C7BEB0] accent-[#2C5B46]"
                      />
                      Book bleed (0.125&quot;)
                    </label>
                  </>
                )}
                {printLayout === 'letter' && printPageCount !== null && (
                  <span className="rounded-md border border-[#D8D0C2] bg-white px-2 py-1 font-mono-code text-[11px] text-[#4E5751]">
                    {printPageCount} {printPageCount === 1 ? 'page' : 'pages'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={preparingPrint}
                  onClick={async () => {
                    const wrap = printSheetWrapRef.current;
                    if (wrap) {
                      setPreparingPrint(true);
                      try {
                        const target =
                          wrap.querySelector<HTMLElement>('.history-print-letter-stack') ?? wrap;
                        await resampleContainerImagesForPrint(target);
                      } finally {
                        setPreparingPrint(false);
                      }
                    }
                    window.print();
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#224837] disabled:cursor-wait disabled:opacity-70"
                >
                  <Printer className="h-3.5 w-3.5" />
                  {preparingPrint ? 'Preparing 300 DPI images...' : 'Print / Save PDF'}
                </button>
              </div>
            </div>

            <div
              ref={printSheetWrapRef}
              className={
                historyPrintView
                  ? printLayout === 'letter'
                    ? 'history-print-sheet-wrap history-print-letter-wrap mx-auto w-full px-4 py-8 sm:px-6'
                    : 'history-print-sheet-wrap mx-auto w-full max-w-[8.5in] px-4 py-8 sm:px-6'
                  : 'history-print-sheet-wrap'
              }
            >
              {printLayout === 'letter' ? (
                <NoteContent
                  text={activeHistoryMarkdown}
                  className="space-y-3 text-[13px] leading-[1.62]"
                  treeData={data}
                  showToc={printIncludeToc}
                  numberSections
                  showInsetMaps={printIncludeMaps}
                  showLineChips
                  showDocuments={printIncludeDocs}
                  lineRootPersonId={person.id}
                  bottomLabel={printIncludeMaps ? 'Ancestral migration map' : undefined}
                  bottomSlot={printBottomSlot}
                  storiesAppendix={
                    hasStoriesAppendix && printIncludeStories ? storiesAppendix : undefined
                  }
                  loadedStories={
                    hasStoriesAppendix && printIncludeStories ? loadedStories : undefined
                  }
                  printable
                  letterPagination={letterPaginationConfig}
                />
              ) : (
                <article className="history-print-document mx-auto rounded-lg border border-[#D8D0C2] bg-white px-8 py-10 shadow-lg sm:px-12 sm:py-12">
                  <header className="mb-6 border-b-2 border-[#D8D0C2] pb-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[10px] font-bold tracking-[0.18em] text-[#234B39] uppercase">
                        Family Archive · Ancestor History
                      </span>
                      <span className="text-[10.5px] text-[#5C655F]">{printDateLabel}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#4A4338]">
                      <span>{historySubject.headerSubtitle}</span>
                      <GrandparentLineChips lines={grandparentalLines} compact forceLight />
                    </div>
                  </header>

                  <NoteContent
                    text={activeHistoryMarkdown}
                    className="space-y-3 text-[13.5px] leading-[1.68]"
                    treeData={data}
                    showToc={printIncludeToc}
                    numberSections
                    showInsetMaps={printIncludeMaps}
                    showLineChips
                    showDocuments={printIncludeDocs}
                    lineRootPersonId={person.id}
                    bottomLabel={printIncludeMaps ? 'Ancestral migration map' : undefined}
                    bottomSlot={printBottomSlot}
                    storiesAppendix={
                      hasStoriesAppendix && printIncludeStories ? storiesAppendix : undefined
                    }
                    loadedStories={
                      hasStoriesAppendix && printIncludeStories ? loadedStories : undefined
                    }
                    printable
                  />
                </article>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

const RelativeChip: React.FC<{
  person: Person;
  role?: string;
  compact?: boolean;
  onClick: () => void;
}> = ({ person, role, compact, onClick }) => {
  const life = formatLifespan(person.birth?.date, person.death?.date, person.death?.deceased);
  const dot =
    person.sex === 'M'
      ? 'bg-[#486B80]'
      : person.sex === 'F'
        ? 'bg-[#A65B53]'
        : 'bg-[#8D867A]';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 rounded-lg border border-[#E6DFD2] bg-white text-left transition hover:border-[#2C5B46] hover:bg-[#FAF7F0] ${
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-[#1E2420]">{person.fullName}</span>
            {person.nickname && (
              <span className="shrink-0 rounded bg-[#2C5B46]/10 px-1 py-0.5 text-[10px] font-medium text-[#2C5B46]">
                "{person.nickname}"
              </span>
            )}
          </div>
          {life && <div className="truncate text-[10px] text-[#727A74]">{life}</div>}
        </div>
      </div>
      {role && (
        <span className="shrink-0 rounded bg-[#F1ECE2] px-1.5 py-0.5 text-[10px] font-medium text-[#646D67]">
          {role}
        </span>
      )}
    </button>
  );
};
