import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Check,
  Edit3,
  Link2,
  Printer,
  RefreshCw,
  Save,
  ScrollText,
  X,
} from 'lucide-react';
import type { FamilyTreeData, MediaItem, Person } from '../types/familyTree.ts';
import { buildHistoryUrl, type HistoryPrintLayout } from '../lib/urlState.ts';
import { resampleContainerImagesForPrint } from '../lib/printImageResample.ts';
import {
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
import { GrandparentLineChips } from './GrandparentLineChip.tsx';
import { useLoadedStoryBlocks } from './HistoryStoriesAppendix.tsx';
import { NoteContent } from './NoteContent.tsx';
import type { LightboxMediaEntry } from './MediaLightbox.tsx';
import { MigrationView, StaticMigrationMap } from './MigrationView.tsx';

interface HistoryReaderViewProps {
  data: FamilyTreeData;
  personId: string;
  defaultRootPersonId?: string;
  track?: HistoryBranchFilter;
  onChangeTrack?: (track: HistoryBranchFilter) => void;
  printLayout?: HistoryPrintLayout | null;
  onChangePrintLayout?: (layout: HistoryPrintLayout | null) => void;
  readOnly?: boolean;
  hasOverlayOpen?: boolean;
  onRequireContributor?: (action: (author: string) => void) => void;
  onClose: () => void;
  onSelectPerson: (personId: string) => void;
  onFocusPerson: (personId: string) => void;
  onUpdatePerson: (personId: string, updater: (p: Person) => Person) => void;
  onOpenMedia: (item: MediaItem, contextNote?: string, gallery?: LightboxMediaEntry[]) => void;
}

export const HistoryReaderView: React.FC<HistoryReaderViewProps> = ({
  data,
  personId,
  defaultRootPersonId,
  track: controlledTrack,
  onChangeTrack,
  printLayout: controlledPrintLayout,
  onChangePrintLayout,
  readOnly = false,
  hasOverlayOpen = false,
  onRequireContributor,
  onClose,
  onSelectPerson,
  onFocusPerson,
  onUpdatePerson,
  onOpenMedia,
}) => {
  const person = data.people[personId];
  const [editingHistory, setEditingHistory] = useState(false);
  const [historyDraft, setHistoryDraft] = useState('');
  const [localTrack, setLocalTrack] = useState<HistoryBranchFilter>('all');
  const [localPrintLayout, setLocalPrintLayout] = useState<HistoryPrintLayout | null>(null);
  const lastPrintLayoutRef = useRef<HistoryPrintLayout>('continuous');
  const [linkCopied, setLinkCopied] = useState(false);
  const [printIncludeMaps, setPrintIncludeMaps] = useState(true);
  const [printIncludeDocs, setPrintIncludeDocs] = useState(true);
  const [printIncludeStories, setPrintIncludeStories] = useState(true);
  const [printIncludeToc, setPrintIncludeToc] = useState(true);
  const [printShowPageNumbers, setPrintShowPageNumbers] = useState(true);
  const [printBookBleed, setPrintBookBleed] = useState(false);
  const [printMirrorPages, setPrintMirrorPages] = useState(true);
  const [printPageCount, setPrintPageCount] = useState<number | null>(null);
  const [preparingPrint, setPreparingPrint] = useState(false);
  const printSheetWrapRef = useRef<HTMLDivElement>(null);
  const readerScrollRef = useRef<HTMLDivElement>(null);

  const historyTrack = controlledTrack ?? localTrack;
  const setHistoryTrack = useCallback(
    (next: HistoryBranchFilter) => {
      if (onChangeTrack) onChangeTrack(next);
      else setLocalTrack(next);
    },
    [onChangeTrack],
  );

  const activePrintLayout =
    controlledPrintLayout !== undefined ? controlledPrintLayout : localPrintLayout;
  const historyPrintView = activePrintLayout !== null;
  if (activePrintLayout) {
    lastPrintLayoutRef.current = activePrintLayout;
  }
  const printLayout: HistoryPrintLayout = activePrintLayout ?? lastPrintLayoutRef.current;

  const setActivePrintLayout = useCallback(
    (next: HistoryPrintLayout | null) => {
      if (next) lastPrintLayoutRef.current = next;
      if (onChangePrintLayout) onChangePrintLayout(next);
      else setLocalPrintLayout(next);
    },
    [onChangePrintLayout],
  );

  const scrollToHashAnchor = useCallback((behavior: ScrollBehavior): boolean => {
    if (typeof window === 'undefined') return false;
    const rawHash = window.location.hash.replace(/^#/, '');
    if (!rawHash) return false;
    let decoded = rawHash;
    try {
      decoded = decodeURIComponent(rawHash);
    } catch {
      // Keep raw hash if malformed percent-encoding
    }
    const container = readerScrollRef.current;
    if (!container) return false;
    const candidates = container.querySelectorAll<HTMLElement>('[id]');
    for (const el of candidates) {
      if (el.id === decoded) {
        el.scrollIntoView({ behavior, block: 'start' });
        return true;
      }
    }
    return false;
  }, []);

  useEffect(() => {
    setEditingHistory(false);
    setHistoryDraft('');
    setPrintPageCount(null);
    if (!onChangeTrack) setLocalTrack('all');
    if (!onChangePrintLayout) setLocalPrintLayout(null);
  }, [personId, onChangeTrack, onChangePrintLayout]);

  useEffect(() => {
    if (editingHistory) return;
    const raf = window.requestAnimationFrame(() => {
      const scrolled = scrollToHashAnchor('auto');
      if (!scrolled && readerScrollRef.current) {
        readerScrollRef.current.scrollTop = 0;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [personId, historyTrack, editingHistory, scrollToHashAnchor]);

  useEffect(() => {
    const onHashChange = () => {
      scrollToHashAnchor('smooth');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [scrollToHashAnchor]);

  const handleNavigateAnchor = useCallback((anchorId: string) => {
    if (typeof window === 'undefined' || !anchorId) return;
    const url = new URL(window.location.href);
    const nextHash = `#${anchorId}`;
    if (url.hash !== nextHash) {
      url.hash = nextHash;
      window.history.pushState(null, '', url.toString());
    }
  }, []);

  const copyHistoryLink = useCallback(
    (anchorOverride?: string) => {
      if (!person || typeof window === 'undefined') return;
      const hash =
        anchorOverride !== undefined
          ? anchorOverride
          : window.location.hash.replace(/^#/, '');
      const shareUrl = buildHistoryUrl(data, person.id, window.location.href, {
        track: historyTrack,
        printLayout: activePrintLayout,
        hash: hash || undefined,
        rootPersonId: data.meta.rootPersonId,
        defaultRootPersonId,
      });
      void navigator.clipboard?.writeText(shareUrl).then(() => {
        setLinkCopied(true);
        window.setTimeout(() => setLinkCopied(false), 1800);
      });
    },
    [data, person, historyTrack, activePrintLayout, defaultRootPersonId],
  );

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
    if (!person) {
      return { markdown: '', source: 'generated' as const };
    }
    return resolvePersonAncestorHistory(data, person.id, { track: historyTrack });
  }, [data, person, historyTrack]);

  const storiesAppendix = useMemo(() => {
    if (!person) {
      return { sections: [], totalStories: 0, totalReferences: 0 };
    }
    return buildHistoryStoriesAppendix(data, person.id, { track: historyTrack });
  }, [data, person, historyTrack]);

  const hasStoriesAppendix =
    storiesAppendix.totalStories + storiesAppendix.totalReferences > 0;

  const loadedStories = useLoadedStoryBlocks(
    storiesAppendix,
    !editingHistory && hasStoriesAppendix,
  );

  const historySubject = useMemo(
    () =>
      person
        ? getHistorySubjectInfo(data, person.id, historyTrack)
        : { title: 'History', subjectLabel: '', headerSubtitle: '', usesParents: false },
    [data, person, historyTrack],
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (historyPrintView) {
        setActivePrintLayout(null);
        return;
      }
      if (hasOverlayOpen) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [historyPrintView, setActivePrintLayout, hasOverlayOpen, onClose]);

  useEffect(() => {
    const active = !editingHistory && (historyPrintView || !hasOverlayOpen);
    document.body.classList.toggle('has-history-print', active);
    return () => {
      document.body.classList.remove('has-history-print');
    };
  }, [editingHistory, historyPrintView, hasOverlayOpen]);

  if (!person) return null;

  const hasSavedHistory = resolvedHistory.source === 'own';
  const sharedHistoryFrom =
    resolvedHistory.source === 'sibling' ? resolvedHistory.sourcePerson : undefined;
  const activeHistoryMarkdown = resolvedHistory.markdown;

  const handleOpenMediaById = (mediaId: string) => {
    const item = data.media[mediaId];
    if (item) onOpenMedia(item);
  };

  const guardEdit = (action: () => void) => {
    if (readOnly) return;
    if (onRequireContributor) {
      onRequireContributor(() => action());
    } else {
      action();
    }
  };

  const handleSaveGeneratedHistory = (markdownToSave: string) => {
    if (readOnly) return;
    const trimmed = markdownToSave.trim();
    onUpdatePerson(person.id, (p) => ({
      ...p,
      ancestorHistory: trimmed || undefined,
    }));
    setEditingHistory(false);
  };

  return (
    <>
      <div
        role="region"
        aria-label={historySubject.title}
        className="fixed inset-0 z-[35] flex flex-col bg-[#FFFDF9]"
      >
        <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DDD0] bg-[#FAF6EE]/95 px-3 py-2.5 backdrop-blur-sm sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="sm:hidden">Back</span>
              <span className="hidden sm:inline">Back to Tree</span>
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
              <>
                <button
                  type="button"
                  onClick={() => copyHistoryLink()}
                  title="Copy direct link to this history document"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46] sm:px-3"
                >
                  {linkCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#2C5B46]" />
                      <span className="hidden text-[#2C5B46] sm:inline">Copied link</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Copy Link</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActivePrintLayout(lastPrintLayoutRef.current)}
                  title="Open clean print-ready view or save as PDF"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-2.5 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46] sm:px-3"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Print View</span>
                </button>
              </>
            )}
            {!readOnly && !editingHistory && (
              <>
                {!hasSavedHistory && !sharedHistoryFrom ? (
                  <button
                    type="button"
                    onClick={() =>
                      guardEdit(() => handleSaveGeneratedHistory(activeHistoryMarkdown))
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3 text-xs font-semibold text-white transition hover:bg-[#224837]"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save to Person
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        guardEdit(() => {
                          setHistoryDraft(activeHistoryMarkdown);
                          setEditingHistory(true);
                        })
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#D8D0C2] bg-white px-3 text-xs font-medium text-[#2D3530] transition hover:border-[#2C5B46] hover:text-[#2C5B46]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        guardEdit(() => {
                          const fresh = generateAncestorHistory(data, person.id, {
                            branchFilter: historyTrack,
                          });
                          setHistoryDraft(fresh);
                          setEditingHistory(true);
                        })
                      }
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
              onClick={onClose}
              aria-label="Close history view"
              className="rounded-lg p-1.5 text-[#5E6761] transition hover:bg-[#ECE5D8]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>
        <div ref={readerScrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-10 sm:py-10">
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
                    onSelectPerson={onSelectPerson}
                    onFocusInTree={(targetId) => {
                      onClose();
                      onFocusPerson(targetId);
                    }}
                  />
                )}
                onSelectPerson={onSelectPerson}
                onOpenMediaById={handleOpenMediaById}
                onNavigateAnchor={handleNavigateAnchor}
                onCopyAnchorLink={(anchorId) => copyHistoryLink(anchorId)}
              />
            )}
          </div>
        </div>
      </div>

      {!editingHistory &&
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
                  onClick={() => setActivePrintLayout(null)}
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
                    onClick={() => setActivePrintLayout('continuous')}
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
                    onClick={() => setActivePrintLayout('letter')}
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
