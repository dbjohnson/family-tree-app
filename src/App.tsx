import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Database,
  Loader2,
  Lock,
  MessageCircle,
  Moon,
  Network,
  Search,
  Sun,
  Trees,
  User,
  Users,
} from 'lucide-react';
import type { FamilyTreeData, MediaItem, Person } from './types/familyTree.ts';
import type { HistoryBranchFilter } from './lib/ancestorHistory.ts';
import type { GrandparentSlot } from './lib/relationships.ts';
import type { TreeViewMode } from './lib/treeLayout.ts';
import {
  addChildToFamily,
  addChildToPerson,
  addParentToPerson,
  addSpouseToPerson,
  createPerson,
  createSource,
  deletePerson,
  getMediaBacklinks,
  removeMediaPersonTag,
  unlinkChildFromFamily,
  updateFamilyMarriage,
  updatePerson,
  updatePersonMediaCrop,
  updateSource,
  upsertMediaPersonTag,
  type NewPersonDraft,
} from './lib/treeOps.ts';
import { TreeCanvas, type ViewportCommand } from './components/TreeCanvas.tsx';
import { PersonDrawer } from './components/PersonDrawer.tsx';
import { HistoryReaderView } from './components/HistoryReaderView.tsx';
import { AddRelativeModal, type RelativeKind } from './components/AddRelativeModal.tsx';
import { MediaLightbox, type LightboxMediaEntry } from './components/MediaLightbox.tsx';
import { PeopleDirectory } from './components/PeopleDirectory.tsx';
import { DataView } from './components/DataView.tsx';
import { packGedcom } from './lib/gedcom.ts';
import {
  buildMediaUrl,
  buildUiStateUrl,
  DEFAULT_ANCESTOR_DEPTH,
  DEFAULT_SHOW_SIBLINGS,
  DEFAULT_VIEW_MODE,
  DEFAULT_ZOOM,
  getDefaultDescendantDepth,
  getDefaultRootPersonId,
  parseUiStateFromSearch,
  type ActiveSection,
  type CanvasViewportState,
  type DataSubTab,
  type DrawerTab,
  type HistoryPrintLayout,
  type MediaFilterKind,
  type PeopleFilterKind,
  type PeopleSortKey,
} from './lib/urlState.ts';
import {
  clearAdminToken,
  clearStaticSecret,
  deriveFolderSecret,
  getAdminAuthHeaders,
  getRemoteAuthHeaders,
  getStaticSeedUrl,
  getStaticTreeUrl,
  isStaticMode,
  readStoredAdminToken,
  readStoredSecret,
  setAdminToken,
  setEditableRemoteMode,
  setStaticSecret,
  storeAdminToken,
  storeSecret,
  type StaticSiteConfig,
} from './lib/staticSite.ts';
import type { SeedBaseline } from './lib/seedDiff.ts';
import type { AdminStatusResponse, VisitorAdminResponse } from './types/visitors.ts';
import {
  getOrCreateVisitSessionId,
  getOrCreateVisitorId,
} from './lib/visitors.ts';
import { SearchCommandModal } from './components/SearchCommandModal.tsx';
import {
  TreeChatDialog,
  type ChatDialogMessage,
  type ChatNavAction,
} from './components/TreeChatDialog.tsx';
import { ContributorNameModal } from './components/ContributorNameModal.tsx';
import { getActiveFamilyContent } from './lib/familyContent.ts';
import { SHAMROCK_LEAF_PATH, SHAMROCK_STEM_PATH } from './lib/favicon.ts';
import { recordTreeChanges } from './lib/changeLog.ts';
import {
  getContributorHeaders,
  readStoredContributorName,
  storeContributorName,
} from './lib/contributor.ts';
import {
  runMediaUploadBatch,
  type MediaUploadBatchResult,
  type MediaUploadProgress,
  type MediaUploadSingleResult,
} from './lib/mediaUpload.ts';

const MULTIPART_UPLOAD_THRESHOLD = 80 * 1024 * 1024; // 80 MB (Cloudflare Workers free plan limit is 100 MB)
const MULTIPART_CHUNK_BYTES = 32 * 1024 * 1024; // 32 MB per chunk

class UploadUnauthorizedError extends Error {
  constructor() {
    super('Authentication required');
    this.name = 'UploadUnauthorizedError';
  }
}

async function readUploadErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as { error?: string };
    if (json?.error) return json.error;
  } catch {
    // Ignore non-JSON error bodies
  }
  return fallback;
}

export function App() {
  const isHostedBuild = isStaticMode();
  const [data, setData] = useState<FamilyTreeData | null>(null);
  const dataRef = useRef<FamilyTreeData | null>(null);
  dataRef.current = data;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [siteConfig, setSiteConfig] = useState<StaticSiteConfig | null>(null);
  const [seedBaseline, setSeedBaseline] = useState<SeedBaseline | null>(null);
  const [seedBaselineLoaded, setSeedBaselineLoaded] = useState(false);
  const readOnly = isHostedBuild && !siteConfig?.editable;
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminConfigured, setAdminConfigured] = useState(false);
  const [adminLocalMode, setAdminLocalMode] = useState(false);
  const [adminChecked, setAdminChecked] = useState(false);
  const lastReportedVisitKeyRef = useRef<string>('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [syncConflict, setSyncConflict] = useState<{ latest: FamilyTreeData; etag: string } | null>(null);
  const treeEtagRef = useRef<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light',
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('family-tree-theme', next);
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  // Undo / Redo stacks
  const [past, setPast] = useState<FamilyTreeData[]>([]);
  const [future, setFuture] = useState<FamilyTreeData[]>([]);

  // Navigation state
  const [section, setSection] = useState<ActiveSection>('tree');
  const [dataTab, setDataTab] = useState<DataSubTab>('overview');
  const [focusPersonId, setFocusPersonId] = useState<string>('');
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [historyPersonId, setHistoryPersonId] = useState<string | null>(null);
  const [historyTrack, setHistoryTrack] = useState<HistoryBranchFilter>('all');
  const [historyPrintLayout, setHistoryPrintLayout] = useState<HistoryPrintLayout | null>(null);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [peopleFilter, setPeopleFilter] = useState<PeopleFilterKind>('all');
  const [peopleSurname, setPeopleSurname] = useState('');
  const [peopleLine, setPeopleLine] = useState<GrandparentSlot | ''>('');
  const [peopleSort, setPeopleSort] = useState<PeopleSortKey>('name');
  const [peopleSortAsc, setPeopleSortAsc] = useState(true);
  const [mediaKind, setMediaKind] = useState<MediaFilterKind>('all');
  const [mediaSearch, setMediaSearch] = useState('');
  const [sourcesSearch, setSourcesSearch] = useState('');
  const selectPerson = useCallback((id: string | null) => {
    setSelectedPersonId(id);
    setDrawerTab('overview');
  }, []);
  const openHistory = useCallback((id: string) => {
    setHistoryPersonId(id);
    setHistoryTrack('all');
    setHistoryPrintLayout(null);
    selectPerson(null);
  }, [selectPerson]);
  const closeHistory = useCallback(() => {
    setHistoryPersonId(null);
    setHistoryTrack('all');
    setHistoryPrintLayout(null);
  }, []);
  const [focusHistory, setFocusHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  // Tree view controls
  const [viewMode, setViewMode] = useState<TreeViewMode>(DEFAULT_VIEW_MODE);
  const [ancestorDepth, setAncestorDepth] = useState(DEFAULT_ANCESTOR_DEPTH);
  const [descendantDepth, setDescendantDepth] = useState(() => getDefaultDescendantDepth());
  const [showSiblings, setShowSiblings] = useState(DEFAULT_SHOW_SIBLINGS);
  const [viewportState, setViewportState] = useState<CanvasViewportState>({ zoom: DEFAULT_ZOOM });
  const [viewportCommand, setViewportCommand] = useState<ViewportCommand | null>(null);
  const viewportCommandSeqRef = useRef(0);
  const defaultRootPersonIdRef = useRef<string>('');
  const urlHydratedRef = useRef(false);
  const lastNavKeyRef = useRef<string | null>(null);
  const lastHistoryDocKeyRef = useRef<string>('');
  const suppressNextPushRef = useRef(false);

  // Modals & Menus
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatEnabled, setChatEnabled] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatDialogMessage[]>([]);
  const [contributorName, setContributorName] = useState<string>(() => readStoredContributorName());
  const contributorNameRef = useRef<string>(contributorName);
  contributorNameRef.current = contributorName;
  const [contributorPromptMode, setContributorPromptMode] = useState<'first-edit' | 'change' | null>(
    null,
  );
  const pendingEditActionRef = useRef<((author: string) => void) | null>(null);
  const pendingEditCancelRef = useRef<(() => void) | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    item: MediaItem;
    contextNote?: string;
    gallery?: LightboxMediaEntry[];
  } | null>(null);
  const [addRelativeState, setAddRelativeState] = useState<{
    anchorPersonId?: string;
    kind: RelativeKind;
    preferredFamilyId?: string;
  } | null>(null);

  const requireContributor = useCallback(
    (action: (author: string) => void) => {
      if (readOnly) return;
      const existing = contributorNameRef.current;
      if (existing) {
        action(existing);
        return;
      }
      pendingEditCancelRef.current?.();
      pendingEditCancelRef.current = null;
      pendingEditActionRef.current = action;
      setContributorPromptMode('first-edit');
    },
    [readOnly],
  );

  const ensureContributorAsync = useCallback((): Promise<string | null> => {
    if (readOnly) return Promise.resolve(null);
    const existing = contributorNameRef.current;
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve) => {
      pendingEditCancelRef.current?.();
      pendingEditActionRef.current = (author) => resolve(author);
      pendingEditCancelRef.current = () => resolve(null);
      setContributorPromptMode('first-edit');
    });
  }, [readOnly]);

  const handleContributorSubmit = useCallback((rawName: string) => {
    const saved = storeContributorName(rawName);
    if (!saved) return;
    contributorNameRef.current = saved;
    setContributorName(saved);
    setContributorPromptMode(null);
    const nextAction = pendingEditActionRef.current;
    pendingEditActionRef.current = null;
    pendingEditCancelRef.current = null;
    nextAction?.(saved);
  }, []);

  const handleContributorCancel = useCallback(() => {
    setContributorPromptMode(null);
    pendingEditActionRef.current = null;
    const cancelCb = pendingEditCancelRef.current;
    pendingEditCancelRef.current = null;
    cancelCb?.();
  }, []);

  const applyParsedUrlState = useCallback((loaded: FamilyTreeData, search: string, isInitial: boolean) => {
    if (isInitial) {
      defaultRootPersonIdRef.current = getDefaultRootPersonId(loaded);
      lastNavKeyRef.current = null;
    }
    suppressNextPushRef.current = true;
    const defaultRoot = defaultRootPersonIdRef.current || getDefaultRootPersonId(loaded);
    const parsed = parseUiStateFromSearch(loaded, search);
    const root = parsed.rootPersonId || defaultRoot;
    const focus = parsed.focusPersonId || root;
    const selected = parsed.selectedPersonId ?? null;

    const effectiveData: FamilyTreeData =
      root && root !== loaded.meta.rootPersonId
        ? { ...loaded, meta: { ...loaded.meta, rootPersonId: root } }
        : loaded;

    setData(effectiveData);
    setSection(parsed.section);
    setDataTab(parsed.dataTab);
    setViewMode(parsed.viewMode);
    setAncestorDepth(parsed.ancestorDepth);
    setDescendantDepth(parsed.descendantDepth);
    setShowSiblings(parsed.showSiblings);
    setDrawerTab(parsed.drawerTab);
    setFocusPersonId(focus);
    setSelectedPersonId(selected);
    setHistoryPersonId(parsed.historyPersonId);
    setHistoryTrack(parsed.historyTrack);
    setHistoryPrintLayout(parsed.historyPrintLayout);
    setSelectedSourceId(parsed.sourceId);
    setPeopleSearch(parsed.peopleSearch);
    setPeopleFilter(parsed.peopleFilter);
    setPeopleSurname(parsed.peopleSurname);
    setPeopleLine(parsed.peopleLine);
    setPeopleSort(parsed.peopleSort);
    setPeopleSortAsc(parsed.peopleSortAsc);
    setMediaKind(parsed.mediaKind);
    setMediaSearch(parsed.mediaSearch);
    setSourcesSearch(parsed.sourcesSearch);
    setLightboxState((prev) => {
      if (!parsed.mediaId || !effectiveData.media[parsed.mediaId]) return null;
      const item = effectiveData.media[parsed.mediaId];
      if (prev?.gallery?.some((entry) => entry.item.id === item.id)) {
        const match = prev.gallery.find((entry) => entry.item.id === item.id);
        return { item, contextNote: match?.contextNote, gallery: prev.gallery };
      }
      return { item };
    });
    setViewportState(parsed.viewport);
    if (parsed.viewport.zoom !== undefined) {
      setViewportCommand({ ...parsed.viewport, id: ++viewportCommandSeqRef.current });
    }
    if (isInitial) {
      setFocusHistory(focus ? [focus] : []);
      setHistoryIndex(focus ? 0 : -1);
      urlHydratedRef.current = true;
    }
  }, []);

  const initializeLoadedTree = useCallback(
    (loaded: FamilyTreeData) => {
      const search = typeof window !== 'undefined' ? window.location.search : '';
      applyParsedUrlState(loaded, search, true);
    },
    [applyParsedUrlState],
  );

  // Sync full UI state when navigating browser history (Back/Forward)
  useEffect(() => {
    if (!data) return;
    const onPopState = () => {
      applyParsedUrlState(data, window.location.search, false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [data, applyParsedUrlState]);

  // Keep the browser URL continuously in sync with linkable UI state
  useEffect(() => {
    if (!data || !urlHydratedRef.current || typeof window === 'undefined') return;
    const activeMediaId = lightboxState?.item.id ?? null;
    const navKey = [
      section,
      section === 'data' ? dataTab : '',
      data.meta.rootPersonId,
      focusPersonId,
      selectedPersonId || '',
      selectedPersonId ? drawerTab : '',
      historyPersonId || '',
      historyPersonId ? historyTrack : '',
      historyPersonId ? (historyPrintLayout || '') : '',
      activeMediaId || '',
      section === 'data' && dataTab === 'sources' ? (selectedSourceId || '') : '',
    ].join('|');

    const historyDocKey = historyPersonId ? `${historyPersonId}|${historyTrack}` : '';
    const isInitialSync = lastNavKeyRef.current === null;
    const isPopSync = suppressNextPushRef.current;
    const historyDocChanged =
      !isInitialSync &&
      !isPopSync &&
      lastHistoryDocKeyRef.current !== '' &&
      lastHistoryDocKeyRef.current !== historyDocKey;

    const nextUrl = buildUiStateUrl(
      data,
      {
        section,
        dataTab,
        rootPersonId: data.meta.rootPersonId,
        focusPersonId,
        selectedPersonId,
        drawerTab,
        historyPersonId,
        historyTrack,
        historyPrintLayout,
        mediaId: activeMediaId,
        sourceId: selectedSourceId,
        peopleSearch,
        peopleFilter,
        peopleSurname,
        peopleLine,
        peopleSort,
        peopleSortAsc,
        mediaKind,
        mediaSearch,
        sourcesSearch,
        viewMode,
        ancestorDepth,
        descendantDepth,
        showSiblings,
        viewport: viewportState,
      },
      window.location.href,
      {
        defaultRootPersonId: defaultRootPersonIdRef.current,
        ...(historyDocChanged ? { hash: '' } : {}),
      },
    );

    const shouldPush = !isInitialSync && !isPopSync && navKey !== lastNavKeyRef.current;
    lastNavKeyRef.current = navKey;
    lastHistoryDocKeyRef.current = historyDocKey;
    suppressNextPushRef.current = false;

    if (nextUrl !== window.location.href) {
      if (shouldPush) {
        window.history.pushState(null, '', nextUrl);
      } else {
        window.history.replaceState(null, '', nextUrl);
      }
    }
  }, [
    data,
    section,
    dataTab,
    focusPersonId,
    selectedPersonId,
    drawerTab,
    historyPersonId,
    historyTrack,
    historyPrintLayout,
    lightboxState?.item.id,
    selectedSourceId,
    peopleSearch,
    peopleFilter,
    peopleSurname,
    peopleLine,
    peopleSort,
    peopleSortAsc,
    mediaKind,
    mediaSearch,
    sourcesSearch,
    viewMode,
    ancestorDepth,
    descendantDepth,
    showSiblings,
    viewportState,
  ]);

  const handleViewportChange = useCallback((next: CanvasViewportState) => {
    setViewportState((prev) => {
      if (
        prev.zoom === next.zoom &&
        prev.center?.x === next.center?.x &&
        prev.center?.y === next.center?.y
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleCopyViewLink = useCallback(() => {
    if (!data || typeof window === 'undefined') return;
    const url = buildUiStateUrl(
      data,
      {
        section,
        dataTab,
        rootPersonId: data.meta.rootPersonId,
        focusPersonId,
        selectedPersonId,
        drawerTab,
        historyPersonId,
        historyTrack,
        historyPrintLayout,
        mediaId: lightboxState?.item.id ?? null,
        sourceId: selectedSourceId,
        peopleSearch,
        peopleFilter,
        peopleSurname,
        peopleLine,
        peopleSort,
        peopleSortAsc,
        mediaKind,
        mediaSearch,
        sourcesSearch,
        viewMode,
        ancestorDepth,
        descendantDepth,
        showSiblings,
        viewport: viewportState,
      },
      window.location.href,
      { defaultRootPersonId: defaultRootPersonIdRef.current, alwaysIncludeRoot: true },
    );
    void navigator.clipboard?.writeText(url);
  }, [
    data,
    section,
    dataTab,
    focusPersonId,
    selectedPersonId,
    drawerTab,
    historyPersonId,
    historyTrack,
    historyPrintLayout,
    lightboxState?.item.id,
    selectedSourceId,
    peopleSearch,
    peopleFilter,
    peopleSurname,
    peopleLine,
    peopleSort,
    peopleSortAsc,
    mediaKind,
    mediaSearch,
    sourcesSearch,
    viewMode,
    ancestorDepth,
    descendantDepth,
    showSiblings,
    viewportState,
  ]);

  // Load tree from local API (dev/server), editable Cloudflare Worker, or static R2 bundle
  useEffect(() => {
    if (!isHostedBuild) {
      fetch('./api/tree')
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to load tree (HTTP ${res.status})`);
          treeEtagRef.current = res.headers.get('X-Tree-Etag') || res.headers.get('ETag');
          return res.json() as Promise<FamilyTreeData>;
        })
        .then(initializeLoadedTree)
        .catch((err) => {
          setLoadError(err instanceof Error ? err.message : String(err));
        });
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        let cfg: StaticSiteConfig = { protected: false };
        const cfgRes = await fetch('./site-config.json', { cache: 'no-cache' });
        if (cfgRes.ok) {
          cfg = (await cfgRes.json()) as StaticSiteConfig;
        }
        if (cancelled) return;
        setSiteConfig(cfg);
        setEditableRemoteMode(Boolean(cfg.editable));
        setChatEnabled(Boolean(cfg.editable && cfg.protected && cfg.chatEnabled));

        if (cfg.editable) {
          if (cfg.salt) {
            const savedAdmin = readStoredAdminToken(cfg.salt);
            if (savedAdmin) setAdminToken(savedAdmin);
          }
          // Editable Cloudflare Worker mode: verify existing HttpOnly session cookie or saved token
          if (cfg.protected && cfg.salt) {
            const saved = readStoredSecret(cfg.salt);
            if (saved) {
              setStaticSecret(saved);
              const loginRes = await fetch('./api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ token: saved }),
              });
              if (!loginRes.ok) {
                clearStaticSecret(cfg.salt);
                if (!cancelled) setNeedsPassword(true);
                return;
              }
              try {
                const loginJson = (await loginRes.json()) as { isAdmin?: boolean };
                if (loginJson.isAdmin && !cancelled) {
                  setAdminToken(saved);
                  storeAdminToken(cfg.salt, saved);
                  setIsAdmin(true);
                }
              } catch {
                // Ignore non-JSON login response
              }
            }
          }
          const treeRes = await fetch('./api/tree', {
            cache: 'no-cache',
            headers: getRemoteAuthHeaders(),
            credentials: 'same-origin',
          });
          if (treeRes.status === 401 && cfg.protected) {
            if (cfg.salt) clearStaticSecret(cfg.salt);
            if (!cancelled) setNeedsPassword(true);
            return;
          }
          if (!treeRes.ok) throw new Error(`Failed to load tree (HTTP ${treeRes.status})`);
          treeEtagRef.current = treeRes.headers.get('X-Tree-Etag') || treeRes.headers.get('ETag');
          const loaded = (await treeRes.json()) as FamilyTreeData;
          if (!cancelled) initializeLoadedTree(loaded);
          return;
        }

        if (cfg.protected && cfg.salt) {
          const saved = readStoredSecret(cfg.salt);
          if (saved) {
            setStaticSecret(saved);
            const treeRes = await fetch(getStaticTreeUrl(), { cache: 'no-cache' });
            if (treeRes.ok) {
              const loaded = (await treeRes.json()) as FamilyTreeData;
              if (!cancelled) initializeLoadedTree(loaded);
              return;
            }
            clearStaticSecret(cfg.salt);
          }
          if (!cancelled) setNeedsPassword(true);
          return;
        }

        setStaticSecret('');
        const treeRes = await fetch(getStaticTreeUrl(), { cache: 'no-cache' });
        if (!treeRes.ok) throw new Error(`Failed to load static tree (HTTP ${treeRes.status})`);
        const loaded = (await treeRes.json()) as FamilyTreeData;
        if (!cancelled) initializeLoadedTree(loaded);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isHostedBuild, initializeLoadedTree]);

  // Check local server chat availability (hosted editable builds read chatEnabled from site-config.json)
  useEffect(() => {
    if (!data || isHostedBuild) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('./api/chat/status', { cache: 'no-cache' });
        if (!res.ok) return;
        const json = (await res.json()) as { enabled?: boolean };
        if (!cancelled) setChatEnabled(Boolean(json.enabled));
      } catch {
        // Ignore chat status failures
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [data !== null, isHostedBuild]);

  // Check admin status once the tree is loaded (local server or editable Cloudflare Worker)
  useEffect(() => {
    if (!data || readOnly) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('./api/admin/status', {
          cache: 'no-cache',
          headers: { ...getRemoteAuthHeaders(), ...getAdminAuthHeaders() },
          credentials: 'same-origin',
        });
        if (!res.ok) return;
        const status = (await res.json()) as AdminStatusResponse;
        if (!cancelled) {
          setAdminConfigured(Boolean(status.configured));
          setIsAdmin(Boolean(status.isAdmin));
          setAdminLocalMode(Boolean(status.localMode));
          if (!status.isAdmin && siteConfig?.salt) {
            clearAdminToken(siteConfig.salt);
          }
        }
      } catch {
        // Ignore admin status failures
      } finally {
        if (!cancelled) setAdminChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [data !== null, readOnly, siteConfig?.salt]);

  // Record visitor session and lightweight page updates (local server or editable Cloudflare Worker)
  const currentVisitPage = useMemo(() => {
    if (!data) return '';
    if (historyPersonId && data.people[historyPersonId]) {
      return `History: ${data.people[historyPersonId].fullName}`;
    }
    if (selectedPersonId && data.people[selectedPersonId]) {
      return `Person: ${data.people[selectedPersonId].fullName}`;
    }
    if (section === 'people') return 'People Directory';
    if (section === 'data') {
      if (dataTab === 'visitors') return '';
      const labels: Record<Exclude<DataSubTab, 'visitors'>, string> = {
        overview: 'Data: Overview',
        media: 'Data: Media',
        sources: 'Data: Sources',
        edits: 'Data: Edits',
        gedcom: 'Data: GEDCOM',
      };
      return labels[dataTab];
    }
    return 'Tree';
  }, [data, historyPersonId, selectedPersonId, section, dataTab]);

  useEffect(() => {
    if (!data || readOnly || !adminChecked || !currentVisitPage) return;
    const visitorId = getOrCreateVisitorId();
    const sessionId = getOrCreateVisitSessionId();
    const reportKey = `${sessionId}|${contributorName}|${currentVisitPage}|${isAdmin ? '1' : '0'}`;
    if (lastReportedVisitKeyRef.current === reportKey) return;
    lastReportedVisitKeyRef.current = reportKey;

    let referrer: string | undefined;
    if (typeof document !== 'undefined' && document.referrer) {
      try {
        const refUrl = new URL(document.referrer);
        if (typeof window === 'undefined' || refUrl.origin !== window.location.origin) {
          referrer = document.referrer;
        }
      } catch {
        // Ignore invalid referrer URLs
      }
    }

    const visitPath =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : undefined;

    void fetch('./api/visit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getRemoteAuthHeaders(),
        ...getAdminAuthHeaders(),
        ...getContributorHeaders(contributorName),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        visitorId,
        sessionId,
        ...(contributorName ? { name: contributorName } : {}),
        page: currentVisitPage,
        ...(visitPath ? { path: visitPath } : {}),
        ...(referrer ? { referrer } : {}),
      }),
    }).catch(() => {
      // Visit logging is best-effort
    });
  }, [data !== null, readOnly, adminChecked, currentVisitPage, contributorName, isAdmin]);

  const handleAdminLogin = useCallback(
    async (password: string): Promise<string | null> => {
      try {
        if (isHostedBuild && siteConfig?.editable) {
          if (!siteConfig.salt) return 'Site salt is missing; cannot verify admin password.';
          const token = await deriveFolderSecret(
            password,
            siteConfig.salt,
            siteConfig.iterations || 100_000,
          );
          const res = await fetch('./api/admin/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...getRemoteAuthHeaders(),
            },
            credentials: 'same-origin',
            body: JSON.stringify({ token }),
          });
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            return json.error || 'Incorrect admin password.';
          }
          setAdminToken(token);
          storeAdminToken(siteConfig.salt, token);
          setIsAdmin(true);
          return null;
        }

        const res = await fetch('./api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ password }),
        });
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          return json.error || 'Incorrect admin password.';
        }
        setIsAdmin(true);
        return null;
      } catch {
        return 'Unable to verify admin password.';
      }
    },
    [isHostedBuild, siteConfig?.editable, siteConfig?.salt, siteConfig?.iterations],
  );

  const handleAdminLogout = useCallback(async () => {
    try {
      await fetch('./api/admin/logout', {
        method: 'POST',
        headers: { ...getRemoteAuthHeaders(), ...getAdminAuthHeaders() },
        credentials: 'same-origin',
      });
    } catch {
      // Ignore logout network errors
    }
    if (siteConfig?.salt) clearAdminToken(siteConfig.salt);
    else clearAdminToken();
    setIsAdmin(false);
    setDataTab((cur) => (cur === 'visitors' ? 'overview' : cur));
  }, [siteConfig?.salt]);

  const handleFetchVisitors = useCallback(async (): Promise<VisitorAdminResponse> => {
    const res = await fetch('./api/admin/visitors', {
      cache: 'no-cache',
      headers: { ...getRemoteAuthHeaders(), ...getAdminAuthHeaders() },
      credentials: 'same-origin',
    });
    if (res.status === 401) {
      setIsAdmin(false);
      throw new Error('Admin authentication required');
    }
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || `Failed to load visitor log (HTTP ${res.status})`);
    }
    return (await res.json()) as VisitorAdminResponse;
  }, []);

  const handleClearVisitors = useCallback(async (): Promise<void> => {
    const res = await fetch('./api/admin/visitors', {
      method: 'DELETE',
      headers: { ...getRemoteAuthHeaders(), ...getAdminAuthHeaders() },
      credentials: 'same-origin',
    });
    if (res.status === 401) {
      setIsAdmin(false);
      throw new Error('Admin authentication required');
    }
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || `Failed to clear visitor log (HTTP ${res.status})`);
    }
  }, []);

  // Lazily fetch the compact factual seed baseline when the user opens Data -> Edits
  useEffect(() => {
    if (section !== 'data' || dataTab !== 'edits' || !data || seedBaselineLoaded) return;
    let cancelled = false;
    (async () => {
      try {
        const useApi = !isHostedBuild || Boolean(siteConfig?.editable);
        const url = useApi ? './api/seed' : getStaticSeedUrl();
        const res = await fetch(url, {
          cache: 'no-cache',
          ...(useApi ? { headers: getRemoteAuthHeaders(), credentials: 'same-origin' as const } : {}),
        });
        if (!res.ok) return;
        const parsed = (await res.json()) as SeedBaseline;
        if (!cancelled && parsed && parsed.people && parsed.families) {
          setSeedBaseline(parsed);
        }
      } catch {
        // Seed baseline is optional
      } finally {
        if (!cancelled) setSeedBaselineLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [section, dataTab, data, seedBaselineLoaded, isHostedBuild, siteConfig?.editable]);

  const handleUnlockStatic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteConfig?.salt || !passwordInput) return;
    setUnlocking(true);
    setPasswordError(null);
    try {
      const secret = await deriveFolderSecret(
        passwordInput,
        siteConfig.salt,
        siteConfig.iterations || 100_000,
      );
      setStaticSecret(secret);

      if (siteConfig.editable) {
        const loginRes = await fetch('./api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ token: secret }),
        });
        if (!loginRes.ok) {
          setStaticSecret('');
          setPasswordError('Incorrect password. Please try again.');
          return;
        }
        try {
          const loginJson = (await loginRes.json()) as { isAdmin?: boolean };
          if (loginJson.isAdmin) {
            setAdminToken(secret);
            storeAdminToken(siteConfig.salt, secret);
            setIsAdmin(true);
          }
        } catch {
          // Ignore non-JSON login response
        }
        const treeRes = await fetch('./api/tree', {
          cache: 'no-cache',
          headers: getRemoteAuthHeaders(),
          credentials: 'same-origin',
        });
        if (!treeRes.ok) {
          setStaticSecret('');
          setPasswordError('Unable to load family tree after sign-in.');
          return;
        }
        treeEtagRef.current = treeRes.headers.get('X-Tree-Etag') || treeRes.headers.get('ETag');
        const loaded = (await treeRes.json()) as FamilyTreeData;
        storeSecret(siteConfig.salt, secret);
        setNeedsPassword(false);
        setPasswordInput('');
        initializeLoadedTree(loaded);
        return;
      }

      const res = await fetch(getStaticTreeUrl(), { cache: 'no-cache' });
      if (!res.ok) {
        setStaticSecret('');
        setPasswordError('Incorrect password. Please try again.');
        return;
      }
      const loaded = (await res.json()) as FamilyTreeData;
      storeSecret(siteConfig.salt, secret);
      setNeedsPassword(false);
      setPasswordInput('');
      initializeLoadedTree(loaded);
    } catch {
      setStaticSecret('');
      setPasswordError('Unable to verify password.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleClientGedcomDownload = () => {
    if (!data) return;
    const ged = packGedcom(data);
    const blob = new Blob([ged], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = data.meta.sourceFile || `${getActiveFamilyContent().config.slug || 'family-tree'}.ged`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Persist to ./data/*.json on local dev server or R2 via Cloudflare Worker
  const persistToDisk = useCallback(async (nextData: FamilyTreeData, authorOverride?: string) => {
    if (readOnly) return;
    setSaveState('saving');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...getRemoteAuthHeaders(),
        ...getContributorHeaders(authorOverride ?? contributorNameRef.current),
      };
      if (treeEtagRef.current) {
        headers['If-Match'] = treeEtagRef.current;
      }
      const res = await fetch('./api/tree', {
        method: 'PUT',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(nextData),
      });
      if (res.status === 401 && siteConfig?.protected) {
        setSaveState('error');
        setNeedsPassword(true);
        return;
      }
      if (res.status === 409) {
        const conflictJson = (await res.json()) as { tree?: FamilyTreeData; etag?: string };
        setSaveState('error');
        if (conflictJson.tree) {
          setSyncConflict({
            latest: conflictJson.tree,
            etag: conflictJson.etag || '',
          });
        }
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { meta: FamilyTreeData['meta']; etag?: string };
      const nextEtag = json.etag || res.headers.get('X-Tree-Etag') || res.headers.get('ETag');
      if (nextEtag) treeEtagRef.current = nextEtag;
      setSyncConflict(null);
      setData((cur) => (cur ? { ...cur, meta: json.meta } : cur));
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  }, [readOnly, siteConfig?.protected]);

  const applyAndPersistChange = useCallback(
    (nextData: FamilyTreeData, author?: string, trackChange = true) => {
      const prevSnapshot = dataRef.current;
      const recorded =
        trackChange && prevSnapshot && author
          ? recordTreeChanges(prevSnapshot, nextData, author)
          : nextData;
      dataRef.current = recorded;
      setData((prev) => {
        if (prev) {
          setPast((p) => [...p.slice(-29), prev]);
          setFuture([]);
        }
        return recorded;
      });
      return persistToDisk(recorded, author);
    },
    [persistToDisk],
  );

  const commitChange = useCallback(
    (nextData: FamilyTreeData, options?: { trackChange?: boolean }) => {
      const trackChange = options?.trackChange ?? true;
      if (!trackChange) {
        return applyAndPersistChange(nextData, contributorNameRef.current || undefined, false);
      }
      if (readOnly) return;
      const existingAuthor = contributorNameRef.current;
      if (existingAuthor) {
        return applyAndPersistChange(nextData, existingAuthor, true);
      }
      requireContributor((author) => {
        void applyAndPersistChange(nextData, author, true);
      });
      return undefined;
    },
    [applyAndPersistChange, readOnly, requireContributor],
  );

  const handleUndo = useCallback(() => {
    if (past.length === 0 || !data) return;
    const previous = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [data, ...f]);
    setData(previous);
    void persistToDisk(previous);
  }, [past, data, persistToDisk]);

  const handleRedo = useCallback(() => {
    if (future.length === 0 || !data) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, data]);
    setData(next);
    void persistToDisk(next);
  }, [future, data, persistToDisk]);

  // Global keyboard shortcuts (Cmd/Ctrl+K search, Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z redo)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo]);

  const navigateFocus = useCallback(
    (personId: string) => {
      if (!personId) return;
      setFocusPersonId(personId);
      setFocusHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        if (sliced[sliced.length - 1] === personId) return sliced;
        const next = [...sliced, personId];
        setHistoryIndex(next.length - 1);
        return next;
      });
    },
    [historyIndex],
  );

  const goBack = () => {
    if (historyIndex <= 0) return;
    const idx = historyIndex - 1;
    setHistoryIndex(idx);
    const id = focusHistory[idx];
    setFocusPersonId(id);
    selectPerson(null);
  };

  const goForward = () => {
    if (historyIndex >= focusHistory.length - 1) return;
    const idx = historyIndex + 1;
    setHistoryIndex(idx);
    const id = focusHistory[idx];
    setFocusPersonId(id);
    selectPerson(null);
  };

  const handleNavigateSection = useCallback((nextSection: ActiveSection) => {
    setSection(nextSection);
    selectPerson(null);
  }, [selectPerson]);

  const handleNavigateDataTab = useCallback((nextTab: DataSubTab) => {
    setDataTab(nextTab);
    selectPerson(null);
  }, [selectPerson]);

  const handleFocusInTree = useCallback(
    (id: string) => {
      navigateFocus(id);
      setSection('tree');
      selectPerson(null);
      closeHistory();
    },
    [navigateFocus, selectPerson, closeHistory],
  );

  const handleChatNavAction = useCallback(
    (action: ChatNavAction) => {
      if (action.kind === 'focus' && action.personId && data?.people[action.personId]) {
        handleFocusInTree(action.personId);
      } else if (action.kind === 'history' && action.personId && data?.people[action.personId]) {
        openHistory(action.personId);
      } else if (action.kind === 'section' && action.section) {
        closeHistory();
        handleNavigateSection(action.section);
      } else if (action.kind === 'data-tab' && action.dataTab) {
        closeHistory();
        setSection('data');
        handleNavigateDataTab(action.dataTab);
      } else if (action.kind === 'view' && action.viewMode) {
        closeHistory();
        setSection('tree');
        setViewMode(action.viewMode);
      } else if (action.kind === 'search') {
        setSearchOpen(true);
      } else if (action.kind === 'people-filter') {
        closeHistory();
        setSection('people');
        selectPerson(null);
        setPeopleSearch(action.query || '');
        setPeopleSurname(action.surname || '');
      }
    },
    [
      data,
      handleFocusInTree,
      openHistory,
      closeHistory,
      handleNavigateSection,
      handleNavigateDataTab,
      selectPerson,
    ],
  );

  const mediaBacklinks = useMemo(
    () => (data ? getMediaBacklinks(data) : new Map<string, Person[]>()),
    [data],
  );

  const uploadSingleMediaFile = async (
    file: File,
    author: string,
  ): Promise<MediaUploadSingleResult> => {
    const title = file.name.replace(/\.[^.]+$/, '');
    const authHeaders = {
      ...getRemoteAuthHeaders(),
      ...getContributorHeaders(author),
    };

    if (siteConfig?.editable && file.size > MULTIPART_UPLOAD_THRESHOLD) {
      // Chunked R2 multipart upload via Worker so large videos bypass the 100 MB single-request limit
      const initParams = new URLSearchParams({
        filename: file.name,
        title,
        contentType: file.type || 'application/octet-stream',
      });
      const initRes = await fetch(`./api/media/upload/init?${initParams.toString()}`, {
        method: 'POST',
        headers: authHeaders,
        credentials: 'same-origin',
      });
      if (initRes.status === 401 && siteConfig?.protected) throw new UploadUnauthorizedError();
      if (!initRes.ok) {
        throw new Error(await readUploadErrorMessage(initRes, 'Failed to start multipart upload'));
      }
      const init = (await initRes.json()) as {
        uploadId: string;
        key: string;
        filename: string;
        title: string;
      };

      const parts: { partNumber: number; etag: string }[] = [];
      try {
        let partNumber = 1;
        for (let offset = 0; offset < file.size; offset += MULTIPART_CHUNK_BYTES) {
          const chunk = file.slice(offset, Math.min(offset + MULTIPART_CHUNK_BYTES, file.size));
          const partParams = new URLSearchParams({
            uploadId: init.uploadId,
            key: init.key,
            partNumber: String(partNumber),
          });
          const partRes = await fetch(`./api/media/upload/part?${partParams.toString()}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream', ...authHeaders },
            credentials: 'same-origin',
            body: chunk,
          });
          if (partRes.status === 401 && siteConfig?.protected) throw new UploadUnauthorizedError();
          if (!partRes.ok) {
            throw new Error(await readUploadErrorMessage(partRes, `Failed uploading part ${partNumber}`));
          }
          parts.push((await partRes.json()) as { partNumber: number; etag: string });
          partNumber += 1;
        }
        const completeRes = await fetch('./api/media/upload/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          credentials: 'same-origin',
          body: JSON.stringify({ ...init, parts, ...(author ? { uploadedBy: author } : {}) }),
        });
        if (completeRes.status === 401 && siteConfig?.protected) throw new UploadUnauthorizedError();
        if (!completeRes.ok) {
          throw new Error(await readUploadErrorMessage(completeRes, 'Failed to finalize upload'));
        }
        return (await completeRes.json()) as MediaUploadSingleResult;
      } catch (err) {
        void fetch('./api/media/upload/abort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          credentials: 'same-origin',
          body: JSON.stringify({ uploadId: init.uploadId, key: init.key }),
        }).catch(() => {});
        throw err;
      }
    }

    const params = new URLSearchParams({
      filename: file.name,
      title,
      ...(author ? { author } : {}),
    });
    const res = await fetch(`./api/media/upload?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream', ...authHeaders },
      credentials: 'same-origin',
      body: file,
    });
    if (res.status === 401 && siteConfig?.protected) throw new UploadUnauthorizedError();
    if (!res.ok) {
      throw new Error(await readUploadErrorMessage(res, 'Upload failed'));
    }
    return (await res.json()) as MediaUploadSingleResult;
  };

  const handleUploadMedia = async (
    files: File[],
    attachToPersonId?: string,
    onProgress?: (progress: MediaUploadProgress) => void,
  ): Promise<MediaUploadBatchResult> => {
    if (!dataRef.current || files.length === 0) {
      return { uploaded: [], failed: [] };
    }

    const author = await ensureContributorAsync();
    if (!author) {
      return { uploaded: [], failed: [] };
    }

    const result = await runMediaUploadBatch(files, (file) => uploadSingleMediaFile(file, author), {
      onProgress,
      onFileUploaded: (uploaded) => {
        if (uploaded.etag) treeEtagRef.current = uploaded.etag;
        setData((cur) => {
          if (!cur) return cur;
          const next: FamilyTreeData = {
            ...cur,
            meta: uploaded.meta,
            media: { ...cur.media, [uploaded.item.id]: uploaded.item },
            ...(uploaded.changeLogEntry
              ? { changeLog: [...(cur.changeLog || []), uploaded.changeLogEntry] }
              : {}),
          };
          dataRef.current = next;
          return next;
        });
      },
      isUnauthorizedError: (err) => err instanceof UploadUnauthorizedError,
    });

    if (result.unauthorized && siteConfig?.protected) {
      setNeedsPassword(true);
    }

    if (attachToPersonId && result.uploaded.length > 0 && dataRef.current) {
      const base = dataRef.current;
      let next: FamilyTreeData = {
        ...base,
        meta: result.latestMeta ?? base.meta,
        media: { ...base.media },
      };
      for (const item of result.uploaded) {
        next.media[item.id] = item;
      }
      if (next.people[attachToPersonId]) {
        const uploadedIds = result.uploaded.map((item) => item.id);
        next = updatePerson(next, attachToPersonId, (p) => {
          const existing = new Set(p.media.map((m) => m.mediaId));
          const added = uploadedIds
            .filter((id) => !existing.has(id))
            .map((mediaId) => ({ mediaId }));
          return added.length > 0 ? { ...p, media: [...p.media, ...added] } : p;
        });
        await commitChange(next);
      }
    }

    return result;
  };

  const handleImportGedcom = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const gedcomText = await file.text();
    setSaveState('saving');
    try {
      const res = await fetch('./api/import/gedcom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gedcomText, fileName: file.name }),
      });
      if (!res.ok) throw new Error('Import failed');
      const imported = (await res.json()) as FamilyTreeData;
      const root = getDefaultRootPersonId(imported);
      const effectiveImported: FamilyTreeData =
        root && root !== imported.meta.rootPersonId
          ? { ...imported, meta: { ...imported.meta, rootPersonId: root } }
          : imported;
      setData(effectiveImported);
      defaultRootPersonIdRef.current = root;
      setFocusPersonId(root);
      selectPerson(root);
      closeHistory();
      setSelectedSourceId(null);
      setLightboxState(null);
      setPast([]);
      setFuture([]);
      setSaveState('saved');
    } catch {
      setSaveState('error');
    } finally {
      e.target.value = '';
    }
  };

  if (loadError) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#F6F2EA] p-6">
        <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
          <h2 className="font-display text-2xl font-bold text-red-800">Unable to load tree</h2>
          <p className="mt-2 text-sm text-[#4A534D]">{loadError}</p>
        </div>
      </div>
    );
  }

  if (needsPassword) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#F6F2EA] p-6 text-[#1E2420]">
        <form
          onSubmit={handleUnlockStatic}
          className="w-full max-w-sm rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] p-6 shadow-md"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#2C5B46] text-white">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-[#1E2420]">
                {siteConfig?.title || getActiveFamilyContent().config.title || 'Family Tree'}
              </h1>
              <p className="text-xs text-[#6B736D]">Enter the family password to view this archive.</p>
            </div>
          </div>

          <div className="mt-4">
            <input
              type="password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Password"
              autoFocus
              disabled={unlocking}
              className="w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-2 text-base text-[#1E2420] outline-none focus:border-[#2C5B46] sm:text-sm"
            />
            {passwordError && (
              <p className="mt-1.5 text-xs font-medium text-red-600">{passwordError}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={unlocking || !passwordInput}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-[#2C5B46] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#224837] disabled:opacity-50"
          >
            {unlocking && <Loader2 className="h-4 w-4 animate-spin" />}
            {unlocking ? 'Unlocking...' : 'Unlock'}
          </button>
        </form>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#F6F2EA] text-sm text-[#5A635D]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[#2C5B46]" />
        Loading {siteConfig?.title || getActiveFamilyContent().config.title || 'Family Tree'}...
      </div>
    );
  }

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#F6F2EA] text-[#1E2420]">
      {/* Top Application Header */}
      <header className="z-30 grid h-13 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-1.5 border-b border-black/15 bg-[#2C5B46] px-2.5 text-white shadow-xs sm:h-14 sm:gap-3 sm:px-4 dark:border-white/10">
        {/* Brand */}
        <div className="flex min-w-0 items-center gap-2.5 justify-self-start">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/15 text-white shadow-2xs">
            {getActiveFamilyContent().config.faviconIcon === 'shamrock' ? (
              <svg
                viewBox="0 0 64 64"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path
                  d={SHAMROCK_STEM_PATH}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="5.2"
                  strokeLinecap="round"
                />
                <g fill="currentColor">
                  <path d={SHAMROCK_LEAF_PATH} />
                  <path d={SHAMROCK_LEAF_PATH} transform="rotate(-114 32 34)" />
                  <path d={SHAMROCK_LEAF_PATH} transform="rotate(114 32 34)" />
                </g>
              </svg>
            ) : (
              <Trees className="h-4 w-4" />
            )}
          </div>
          <div className="hidden min-w-0 sm:block">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-display text-lg font-bold leading-none text-white">
                {data.meta.title}
              </span>
            </div>
            <div className="mt-0.5 truncate text-[10px] leading-none text-white/75 tabular-nums">
              {data.meta.stats.peopleCount} people · {data.meta.stats.mediaCount} media
            </div>
          </div>
        </div>

        {/* Centered Primary Navigation + Search */}
        <nav className="flex h-8 items-center gap-0.5 justify-self-center rounded-lg border border-white/15 bg-black/20 p-0.5">
          {(
            [
              { id: 'tree', label: 'Tree', icon: Network, iconClassName: '-rotate-90' },
              { id: 'people', label: 'People', icon: Users, iconClassName: '' },
              { id: 'data', label: 'Data', icon: Database, iconClassName: '' },
            ] as const
          ).map(({ id, label, icon: Icon, iconClassName }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleNavigateSection(id)}
                className={`flex h-full items-center gap-1.5 rounded-md px-2 text-xs font-semibold whitespace-nowrap transition sm:px-2.5 ${
                  active
                    ? 'bg-white/20 text-white shadow-2xs ring-1 ring-inset ring-white/15'
                    : 'text-white/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${iconClassName}`} />
                <span className="hidden md:inline">{label}</span>
              </button>
            );
          })}

          <div className="mx-0.5 h-4 w-px bg-white/20" />

          {/* Quick Search Trigger */}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            title="Search people and media (Ctrl+K)"
            className="flex h-full items-center gap-1.5 rounded-md px-2 text-xs font-semibold whitespace-nowrap text-white/80 transition hover:bg-white/10 hover:text-white sm:px-2.5"
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden md:inline">Search</span>
            <kbd className="hidden rounded border border-white/20 bg-white/10 px-1 py-0.5 font-mono-code text-[10px] font-medium leading-none text-white/80 lg:inline">
              Ctrl K
            </kbd>
          </button>

          {/* Navigation Chat Guide Trigger */}
          {chatEnabled && (
            <>
              <div className="mx-0.5 h-4 w-px bg-white/20" />
              <button
                type="button"
                onClick={() => setChatOpen((v) => !v)}
                aria-pressed={chatOpen}
                title="Ask the Tree Guide to help navigate"
                className={`flex h-full items-center gap-1.5 rounded-md px-2 text-xs font-semibold whitespace-nowrap transition sm:px-2.5 ${
                  chatOpen
                    ? 'bg-white/20 text-white shadow-2xs ring-1 ring-inset ring-white/15'
                    : 'text-white/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden md:inline">Ask</span>
              </button>
            </>
          )}
        </nav>

        {/* Right Utilities */}
        <div className="flex shrink-0 items-center justify-end gap-2 justify-self-end">
          {/* Fixed-width Save Status Slot (placed to the left so right-edge buttons stay flush and never shift) */}
          {!readOnly && (
            <div
              title={
                saveState === 'saving'
                  ? siteConfig?.editable
                    ? 'Saving changes to cloud archive'
                    : 'Saving changes'
                  : saveState === 'error'
                    ? 'Failed to save changes'
                    : 'All changes saved'
              }
              aria-live="polite"
              className="hidden h-8 w-[64px] shrink-0 items-center justify-end gap-1 text-[11px] font-medium whitespace-nowrap text-white/80 md:flex"
            >
              {saveState === 'saving' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-white" />
                  <span>Saving</span>
                </>
              ) : saveState === 'error' ? (
                <span className="rounded bg-red-950/50 px-1.5 py-0.5 text-red-200 ring-1 ring-red-300/40">
                  Error
                </span>
              ) : (
                <span className="opacity-0 select-none" aria-hidden="true">
                  Saved
                </span>
              )}
            </div>
          )}

          {/* Active Contributor Pill (shown after user enters their name) */}
          {!readOnly && contributorName && (
            <button
              type="button"
              onClick={() => setContributorPromptMode('change')}
              title={`Editing as ${contributorName} (click to change)`}
              className="flex h-8 max-w-[140px] items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 text-xs font-medium text-white transition hover:border-white/35 hover:bg-white/20"
            >
              <User className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden truncate sm:inline">{contributorName}</span>
            </button>
          )}

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition hover:border-white/35 hover:bg-white/20"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {syncConflict && (
        <div className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/80 px-4 py-2 text-xs text-amber-900">
          <span>
            Someone else saved changes while you were editing. Reload the latest version before making further edits.
          </span>
          <button
            type="button"
            onClick={() => {
              treeEtagRef.current = syncConflict.etag || null;
              setData(syncConflict.latest);
              setPast([]);
              setFuture([]);
              setSyncConflict(null);
              setSaveState('saved');
            }}
            className="rounded-lg bg-amber-700 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800"
          >
            Reload Latest
          </button>
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="min-w-0 flex-1 overflow-hidden">
          <div className={section === 'tree' ? 'h-full w-full' : 'hidden'}>
            <TreeCanvas
              data={data}
              focusPersonId={focusPersonId}
              selectedPersonId={selectedPersonId}
              viewMode={viewMode}
              ancestorDepth={ancestorDepth}
              descendantDepth={descendantDepth}
              showSiblings={showSiblings}
              canGoBack={historyIndex > 0}
              canGoForward={historyIndex < focusHistory.length - 1}
              viewportCommand={viewportCommand}
              onViewportChange={handleViewportChange}
              onCopyViewLink={handleCopyViewLink}
              onSelectPerson={selectPerson}
              onFocusPerson={(id) => {
                navigateFocus(id);
                selectPerson(null);
              }}
              onGoBack={goBack}
              onGoForward={goForward}
              onChangeViewMode={setViewMode}
              onChangeAncestorDepth={setAncestorDepth}
              onChangeDescendantDepth={setDescendantDepth}
              onToggleShowSiblings={setShowSiblings}
              onAddMissingParent={(childId, role) =>
                requireContributor(() => setAddRelativeState({ anchorPersonId: childId, kind: role }))
              }
            />
          </div>

          {section === 'people' && (
            <PeopleDirectory
              data={data}
              selectedPersonId={selectedPersonId}
              search={peopleSearch}
              filter={peopleFilter}
              surnameFilter={peopleSurname}
              lineFilter={peopleLine}
              sortKey={peopleSort}
              sortAsc={peopleSortAsc}
              onChangeSearch={setPeopleSearch}
              onChangeFilter={setPeopleFilter}
              onChangeSurnameFilter={setPeopleSurname}
              onChangeLineFilter={setPeopleLine}
              onChangeSort={(nextKey, nextAsc) => {
                setPeopleSort(nextKey);
                setPeopleSortAsc(nextAsc);
              }}
              onSelectPerson={selectPerson}
              onFocusInTree={handleFocusInTree}
              onAddNewPerson={() =>
                requireContributor(() => setAddRelativeState({ kind: 'standalone' }))
              }
            />
          )}

          {section === 'data' && (
            <DataView
              data={data}
              activeTab={dataTab}
              onChangeTab={handleNavigateDataTab}
              mediaKind={mediaKind}
              mediaSearch={mediaSearch}
              onChangeMediaKind={setMediaKind}
              onChangeMediaSearch={setMediaSearch}
              selectedSourceId={selectedSourceId}
              sourcesSearch={sourcesSearch}
              onSelectSource={setSelectedSourceId}
              onChangeSourcesSearch={setSourcesSearch}
              readOnly={readOnly}
              isHostedBuild={isHostedBuild}
              seedBaseline={seedBaseline}
              seedBaselineLoading={!seedBaselineLoaded}
              onSelectPerson={selectPerson}
              onFocusInTree={handleFocusInTree}
              onOpenMedia={(item, gallery) => setLightboxState({ item, gallery })}
              onRequireContributor={readOnly ? undefined : requireContributor}
              onUploadStandaloneMedia={
                readOnly ? undefined : (files, onProgress) => handleUploadMedia(files, undefined, onProgress)
              }
              onUpdateSource={
                readOnly
                  ? undefined
                  : (sourceId, patch) => commitChange(updateSource(data, sourceId, patch))
              }
              onCreateSource={
                readOnly
                  ? undefined
                  : (draft) => {
                      const { data: next } = createSource(data, draft);
                      commitChange(next);
                    }
              }
              onClientGedcomDownload={handleClientGedcomDownload}
              onImportGedcom={!readOnly && !isHostedBuild ? handleImportGedcom : undefined}
              isAdmin={isAdmin}
              adminConfigured={adminConfigured}
              adminLocalMode={adminLocalMode}
              onAdminLogin={readOnly ? undefined : handleAdminLogin}
              onAdminLogout={readOnly ? undefined : handleAdminLogout}
              onFetchVisitors={readOnly ? undefined : handleFetchVisitors}
              onClearVisitors={readOnly ? undefined : handleClearVisitors}
            />
          )}
        </main>
      </div>

      {/* Ancestor History Reader View */}
      {historyPersonId && data.people[historyPersonId] && (
        <HistoryReaderView
          data={data}
          personId={historyPersonId}
          defaultRootPersonId={defaultRootPersonIdRef.current}
          track={historyTrack}
          onChangeTrack={setHistoryTrack}
          printLayout={historyPrintLayout}
          onChangePrintLayout={setHistoryPrintLayout}
          readOnly={readOnly}
          hasOverlayOpen={Boolean(
            selectedPersonId || addRelativeState || searchOpen || lightboxState || contributorPromptMode,
          )}
          onRequireContributor={readOnly ? undefined : requireContributor}
          onClose={closeHistory}
          onSelectPerson={selectPerson}
          onFocusPerson={handleFocusInTree}
          onUpdatePerson={(id, updater) => commitChange(updatePerson(data, id, updater))}
          onOpenMedia={(item, contextNote, gallery) =>
            setLightboxState({ item, contextNote, gallery })
          }
        />
      )}

      {/* Person Profile & Editor Modal */}
      {selectedPersonId && data.people[selectedPersonId] && (
        <PersonDrawer
          key={selectedPersonId}
          data={data}
          personId={selectedPersonId}
          readOnly={readOnly}
          hasOverlayOpen={Boolean(
            addRelativeState || searchOpen || lightboxState || contributorPromptMode,
          )}
          activeTab={drawerTab}
          onChangeTab={setDrawerTab}
          onRequireContributor={readOnly ? undefined : requireContributor}
          onClose={() => selectPerson(null)}
          onSelectPerson={selectPerson}
          onOpenHistory={openHistory}
          onFocusPerson={handleFocusInTree}
          onSetRootPerson={(id) => {
            const next: FamilyTreeData = {
              ...data,
              meta: { ...data.meta, rootPersonId: id },
            };
            if (readOnly) {
              setData(next);
            } else {
              commitChange(next, { trackChange: false });
            }
          }}
          onUpdatePerson={(id, updater) => commitChange(updatePerson(data, id, updater))}
          onDeletePerson={(id) => {
            const next = deletePerson(data, id);
            commitChange(next);
            selectPerson(null);
            if (historyPersonId === id) {
              closeHistory();
            }
            if (focusPersonId === id) {
              navigateFocus(next.meta.rootPersonId);
            }
          }}
          onUpdateMarriage={(familyId, date, place, divorce) =>
            commitChange(updateFamilyMarriage(data, familyId, date, place, divorce))
          }
          onUnlinkChild={(familyId, childId) =>
            commitChange(unlinkChildFromFamily(data, familyId, childId))
          }
          onOpenAddRelative={(anchorPersonId, kind, preferredFamilyId) =>
            requireContributor(() =>
              setAddRelativeState({ anchorPersonId, kind, preferredFamilyId }),
            )
          }
          onOpenMedia={(item, contextNote, gallery) =>
            setLightboxState({ item, contextNote, gallery })
          }
          onUploadMediaForPerson={(pid, files, onProgress) =>
            handleUploadMedia(files, pid, onProgress)
          }
          onUpdateMediaCrop={
            readOnly
              ? undefined
              : (pid, mediaId, crop) => commitChange(updatePersonMediaCrop(data, pid, mediaId, crop))
          }
        />
      )}

      {/* Add Relative / New Person Modal */}
      {addRelativeState && (
        <AddRelativeModal
          data={data}
          anchorPersonId={addRelativeState.anchorPersonId}
          contextPersonId={selectedPersonId || focusPersonId || undefined}
          kind={addRelativeState.kind}
          preferredFamilyId={addRelativeState.preferredFamilyId}
          onClose={() => setAddRelativeState(null)}
          onCreateNew={(draft: NewPersonDraft, extra) => {
            const { data: withPerson, personId } = createPerson(data, draft);
            let next = withPerson;
            const anchorId = addRelativeState.anchorPersonId;
            if (anchorId) {
              if (addRelativeState.kind === 'father' || addRelativeState.kind === 'mother') {
                next = addParentToPerson(next, anchorId, personId, addRelativeState.kind);
              } else if (addRelativeState.kind === 'spouse') {
                next = addSpouseToPerson(
                  next,
                  anchorId,
                  personId,
                  extra.marriageDate,
                  extra.marriagePlace,
                  extra.divorced
                    ? { divorced: true, date: extra.divorceDate, place: extra.divorcePlace }
                    : undefined,
                ).data;
              } else if (addRelativeState.kind === 'child') {
                next = addChildToPerson(next, anchorId, personId, extra.familyId);
              }
            } else if (extra.standaloneLink) {
              const link = extra.standaloneLink;
              if (link.childOfFamilyId) {
                next = addChildToFamily(next, link.childOfFamilyId, personId);
              } else if (link.childOfPersonId) {
                next = addChildToPerson(next, link.childOfPersonId, personId);
              } else if (link.spouseOfPersonId) {
                next = addSpouseToPerson(
                  next,
                  link.spouseOfPersonId,
                  personId,
                  extra.marriageDate,
                  extra.marriagePlace,
                  extra.divorced
                    ? { divorced: true, date: extra.divorceDate, place: extra.divorcePlace }
                    : undefined,
                ).data;
              }
            }
            commitChange(next);
            selectPerson(personId);
          }}
          onLinkExisting={(existingId, extra) => {
            const anchorId = addRelativeState.anchorPersonId;
            if (!anchorId) return;
            let next = data;
            if (addRelativeState.kind === 'father' || addRelativeState.kind === 'mother') {
              next = addParentToPerson(next, anchorId, existingId, addRelativeState.kind);
            } else if (addRelativeState.kind === 'spouse') {
              next = addSpouseToPerson(
                next,
                anchorId,
                existingId,
                extra.marriageDate,
                extra.marriagePlace,
                extra.divorced
                  ? { divorced: true, date: extra.divorceDate, place: extra.divorcePlace }
                  : undefined,
              ).data;
            } else if (addRelativeState.kind === 'child') {
              next = addChildToPerson(next, anchorId, existingId, extra.familyId);
            }
            commitChange(next);
          }}
        />
      )}

      {/* Session-only Navigation Chat Dialog */}
      {chatEnabled && chatOpen && (
        <TreeChatDialog
          data={data}
          uiContext={{
            section,
            dataTab,
            viewMode,
            focusPersonId,
            selectedPersonId,
            historyPersonId,
          }}
          messages={chatMessages}
          onChangeMessages={setChatMessages}
          onClose={() => setChatOpen(false)}
          onSelectPerson={(id) => {
            selectPerson(id);
          }}
          onFocusPerson={handleFocusInTree}
          onOpenMedia={(item) => setLightboxState({ item })}
          onNavAction={handleChatNavAction}
          onUnauthorized={() => {
            if (siteConfig?.protected) {
              setChatOpen(false);
              setNeedsPassword(true);
            }
          }}
        />
      )}

      {/* Search Command Modal */}
      {searchOpen && (
        <SearchCommandModal
          data={data}
          onClose={() => setSearchOpen(false)}
          onSelectPerson={(id, centerTree) => {
            selectPerson(id);
            if (centerTree) {
              navigateFocus(id);
              setSection('tree');
              closeHistory();
            }
          }}
          onOpenMedia={(item) => setLightboxState({ item })}
        />
      )}

      {/* Photo & Historical Document Lightbox */}
      {lightboxState && (() => {
        const gallery = lightboxState.gallery;
        const currentIdx = gallery
          ? gallery.findIndex((entry) => entry.item.id === lightboxState.item.id)
          : -1;
        const canStep = Boolean(gallery && gallery.length > 1 && currentIdx >= 0);
        const stepLightbox = (delta: -1 | 1) => {
          if (!gallery || gallery.length < 2 || currentIdx < 0) return;
          const nextIdx = (currentIdx + delta + gallery.length) % gallery.length;
          const nextEntry = gallery[nextIdx];
          if (!nextEntry) return;
          setLightboxState({
            item: nextEntry.item,
            contextNote: nextEntry.contextNote,
            gallery,
          });
        };
        return (
          <MediaLightbox
            item={data.media[lightboxState.item.id] || lightboxState.item}
            activePersonId={selectedPersonId}
            contextNote={lightboxState.contextNote}
            positionLabel={canStep && gallery ? `${currentIdx + 1} / ${gallery.length}` : undefined}
            hasOverlayOpen={Boolean(contributorPromptMode)}
            onRequireContributor={readOnly ? undefined : requireContributor}
            onPrev={canStep ? () => stepLightbox(-1) : undefined}
            onNext={canStep ? () => stepLightbox(1) : undefined}
            linkedPeople={mediaBacklinks.get(lightboxState.item.id) || []}
            allPeople={Object.values(data.people)}
            onClose={() => setLightboxState(null)}
            onCopyLink={() => {
              if (typeof window === 'undefined') return;
              const shareUrl = buildMediaUrl(data, lightboxState.item.id, window.location.href, {
                rootPersonId: data.meta.rootPersonId,
                defaultRootPersonId: defaultRootPersonIdRef.current,
              });
              void navigator.clipboard?.writeText(shareUrl);
            }}
            onSelectPerson={(id) => {
              selectPerson(id);
              navigateFocus(id);
              setSection('tree');
            }}
            onUpdateHighlights={
              readOnly
                ? undefined
                : (mediaId, highlights) => {
                    const existing = data.media[mediaId];
                    if (!existing) return;
                    const next: FamilyTreeData = {
                      ...data,
                      media: {
                        ...data.media,
                        [mediaId]: {
                          ...existing,
                          highlights: highlights.length > 0 ? highlights : undefined,
                        },
                      },
                    };
                    commitChange(next);
                  }
            }
            onUpsertTag={
              readOnly
                ? undefined
                : (mediaId, tagInput) => {
                    commitChange(upsertMediaPersonTag(data, mediaId, tagInput));
                  }
            }
            onRemoveTag={
              readOnly
                ? undefined
                : (mediaId, tagId) => {
                    commitChange(removeMediaPersonTag(data, mediaId, tagId));
                  }
            }
          />
        );
      })()}
      {/* Contributor Name Prompt */}
      {contributorPromptMode && (
        <ContributorNameModal
          initialName={contributorPromptMode === 'change' ? contributorName : ''}
          mode={contributorPromptMode}
          onSubmit={handleContributorSubmit}
          onCancel={handleContributorCancel}
        />
      )}
    </div>
  );
}

export default App;
