import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  Download,
  FileCode2,
  Image as ImageIcon,
  Loader2,
  Lock,
  Moon,
  Network,
  Search,
  Sun,
  Trees,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import type { FamilyTreeData, MediaItem, Person } from './types/familyTree.ts';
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
import { AddRelativeModal, type RelativeKind } from './components/AddRelativeModal.tsx';
import { MediaLightbox, type LightboxMediaEntry } from './components/MediaLightbox.tsx';
import { PeopleDirectory } from './components/PeopleDirectory.tsx';
import { MediaGallery } from './components/MediaGallery.tsx';
import { SourcesView } from './components/SourcesView.tsx';
import { StatsView } from './components/StatsView.tsx';
import { packGedcom } from './lib/gedcom.ts';
import {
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
  type DrawerTab,
} from './lib/urlState.ts';
import {
  clearStaticSecret,
  deriveFolderSecret,
  getRemoteAuthHeaders,
  getStaticSeedUrl,
  getStaticTreeUrl,
  isStaticMode,
  readStoredSecret,
  setEditableRemoteMode,
  setStaticSecret,
  storeSecret,
  type StaticSiteConfig,
} from './lib/staticSite.ts';
import type { SeedBaseline } from './lib/seedDiff.ts';
import { SearchCommandModal } from './components/SearchCommandModal.tsx';
import { getActiveFamilyContent } from './lib/familyContent.ts';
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
  const [focusPersonId, setFocusPersonId] = useState<string>('');
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview');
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

  // Modals & Menus
  const [searchOpen, setSearchOpen] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuRef = useRef<HTMLDivElement>(null);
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

  const importInputRef = useRef<HTMLInputElement>(null);

  const applyParsedUrlState = useCallback((loaded: FamilyTreeData, search: string, isInitial: boolean) => {
    if (isInitial) {
      defaultRootPersonIdRef.current = getDefaultRootPersonId(loaded);
    }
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
    setViewMode(parsed.viewMode);
    setAncestorDepth(parsed.ancestorDepth);
    setDescendantDepth(parsed.descendantDepth);
    setShowSiblings(parsed.showSiblings);
    setDrawerTab(parsed.drawerTab);
    setFocusPersonId(focus);
    setSelectedPersonId(selected);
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

  // Keep the browser URL continuously in sync with linkable UI state (layout, depths, focus, selection, tab, zoom)
  useEffect(() => {
    if (!data || !urlHydratedRef.current || typeof window === 'undefined') return;
    const nextUrl = buildUiStateUrl(
      data,
      {
        section,
        rootPersonId: data.meta.rootPersonId,
        focusPersonId,
        selectedPersonId,
        drawerTab,
        viewMode,
        ancestorDepth,
        descendantDepth,
        showSiblings,
        viewport: viewportState,
      },
      window.location.href,
      { defaultRootPersonId: defaultRootPersonIdRef.current },
    );
    if (nextUrl !== window.location.href) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [
    data,
    section,
    focusPersonId,
    selectedPersonId,
    drawerTab,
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
        rootPersonId: data.meta.rootPersonId,
        focusPersonId,
        selectedPersonId,
        drawerTab,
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
    focusPersonId,
    selectedPersonId,
    drawerTab,
    viewMode,
    ancestorDepth,
    descendantDepth,
    showSiblings,
    viewportState,
  ]);

  // Load tree from local API (dev/server), editable Cloudflare Worker, or static R2 bundle
  useEffect(() => {
    if (!isHostedBuild) {
      fetch('/api/tree')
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

        if (cfg.editable) {
          // Editable Cloudflare Worker mode: verify existing HttpOnly session cookie or saved token
          if (cfg.protected && cfg.salt) {
            const saved = readStoredSecret(cfg.salt);
            if (saved) {
              setStaticSecret(saved);
              const loginRes = await fetch('/api/auth/login', {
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
            }
          }
          const treeRes = await fetch('/api/tree', {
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

  // Lazily fetch the compact factual seed baseline when the user opens the Overview tab
  useEffect(() => {
    if (section !== 'stats' || !data || seedBaselineLoaded) return;
    let cancelled = false;
    (async () => {
      try {
        const useApi = !isHostedBuild || Boolean(siteConfig?.editable);
        const url = useApi ? '/api/seed' : getStaticSeedUrl();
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
  }, [section, data, seedBaselineLoaded, isHostedBuild, siteConfig?.editable]);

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
        const loginRes = await fetch('/api/auth/login', {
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
        const treeRes = await fetch('/api/tree', {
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
  const persistToDisk = useCallback(async (nextData: FamilyTreeData) => {
    if (readOnly) return;
    setSaveState('saving');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...getRemoteAuthHeaders(),
      };
      if (treeEtagRef.current) {
        headers['If-Match'] = treeEtagRef.current;
      }
      const res = await fetch('/api/tree', {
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

  const commitChange = useCallback(
    (nextData: FamilyTreeData) => {
      dataRef.current = nextData;
      setData((prev) => {
        if (prev) {
          setPast((p) => [...p.slice(-29), prev]);
          setFuture([]);
        }
        return nextData;
      });
      return persistToDisk(nextData);
    },
    [persistToDisk],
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

  // Close GEDCOM dropdown when clicking outside
  useEffect(() => {
    if (!fileMenuOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointer);
    return () => window.removeEventListener('mousedown', onPointer);
  }, [fileMenuOpen]);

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
    setSelectedPersonId(id);
  };

  const goForward = () => {
    if (historyIndex >= focusHistory.length - 1) return;
    const idx = historyIndex + 1;
    setHistoryIndex(idx);
    const id = focusHistory[idx];
    setFocusPersonId(id);
    setSelectedPersonId(id);
  };

  const mediaBacklinks = useMemo(
    () => (data ? getMediaBacklinks(data) : new Map<string, Person[]>()),
    [data],
  );

  const uploadSingleMediaFile = async (file: File): Promise<MediaUploadSingleResult> => {
    const title = file.name.replace(/\.[^.]+$/, '');
    const authHeaders = getRemoteAuthHeaders();

    if (siteConfig?.editable && file.size > MULTIPART_UPLOAD_THRESHOLD) {
      // Chunked R2 multipart upload via Worker so large videos bypass the 100 MB single-request limit
      const initParams = new URLSearchParams({
        filename: file.name,
        title,
        contentType: file.type || 'application/octet-stream',
      });
      const initRes = await fetch(`/api/media/upload/init?${initParams.toString()}`, {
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
          const partRes = await fetch(`/api/media/upload/part?${partParams.toString()}`, {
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
        const completeRes = await fetch('/api/media/upload/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          credentials: 'same-origin',
          body: JSON.stringify({ ...init, parts }),
        });
        if (completeRes.status === 401 && siteConfig?.protected) throw new UploadUnauthorizedError();
        if (!completeRes.ok) {
          throw new Error(await readUploadErrorMessage(completeRes, 'Failed to finalize upload'));
        }
        return (await completeRes.json()) as MediaUploadSingleResult;
      } catch (err) {
        void fetch('/api/media/upload/abort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          credentials: 'same-origin',
          body: JSON.stringify({ uploadId: init.uploadId, key: init.key }),
        }).catch(() => {});
        throw err;
      }
    }

    const params = new URLSearchParams({ filename: file.name, title });
    const res = await fetch(`/api/media/upload?${params.toString()}`, {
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

    const result = await runMediaUploadBatch(files, uploadSingleMediaFile, {
      onProgress,
      onFileUploaded: (uploaded) => {
        if (uploaded.etag) treeEtagRef.current = uploaded.etag;
        setData((cur) => {
          if (!cur) return cur;
          const next: FamilyTreeData = {
            ...cur,
            meta: uploaded.meta,
            media: { ...cur.media, [uploaded.item.id]: uploaded.item },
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
      const res = await fetch('/api/import/gedcom', {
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
      setSelectedPersonId(root);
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
      <div className="flex h-screen items-center justify-center bg-[#F6F2EA] p-6">
        <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
          <h2 className="font-display text-2xl font-bold text-red-800">Unable to load tree</h2>
          <p className="mt-2 text-sm text-[#4A534D]">{loadError}</p>
        </div>
      </div>
    );
  }

  if (needsPassword) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F6F2EA] p-6 text-[#1E2420]">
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
              className="w-full rounded-lg border border-[#D8D0C2] bg-white px-3 py-2 text-sm text-[#1E2420] outline-none focus:border-[#2C5B46]"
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
      <div className="flex h-screen items-center justify-center bg-[#F6F2EA] text-sm text-[#5A635D]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[#2C5B46]" />
        Loading {siteConfig?.title || getActiveFamilyContent().config.title || 'Family Tree'}...
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F6F2EA] text-[#1E2420]">
      {/* Top Application Header */}
      <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#DDD5C7] bg-[#FFFDF9] px-4 shadow-2xs">
        <div className="flex min-w-0 items-center gap-3">
          {/* Brand */}
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2C5B46] text-white shadow-xs">
              <Trees className="h-4 w-4" />
            </div>
            <div className="hidden sm:block">
              <div className="flex items-center gap-1.5">
                <span className="font-display text-lg font-bold leading-none text-[#1E2420]">
                  {data.meta.title}
                </span>
              </div>
              <div className="mt-0.5 text-[10px] leading-none text-[#7D847E] tabular-nums">
                {data.meta.stats.peopleCount} people · {data.meta.stats.mediaCount} media
              </div>
            </div>
          </div>

          <div className="hidden h-5 w-px bg-[#E5DDD0] sm:block" />

          {/* Primary Navigation */}
          <nav className="flex h-8 items-center gap-0.5 rounded-lg border border-[#E5DDD0] bg-[#F3EEE4] p-0.5">
            {(
              [
                { id: 'tree', label: 'Tree', icon: Network },
                { id: 'people', label: 'People', icon: Users },
                { id: 'media', label: 'Media', icon: ImageIcon },
                { id: 'sources', label: 'Sources', icon: BookOpen },
                { id: 'stats', label: 'Overview', icon: BarChart3 },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSection(id)}
                  className={`flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold whitespace-nowrap transition ${
                    active
                      ? 'bg-[#FFFDF9] text-[#2C5B46] shadow-2xs'
                      : 'text-[#5C655F] hover:text-[#1E2420]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden md:inline">{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right Utilities */}
        <div className="flex shrink-0 items-center gap-2">
          {/* Quick Search Trigger */}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex h-8 items-center gap-2 rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] px-2.5 text-xs text-[#6B736D] transition hover:border-[#B9AF9E] hover:bg-white"
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden whitespace-nowrap lg:inline">Search...</span>
            <kbd className="hidden rounded border border-[#DDD5C7] bg-white px-1 py-0.5 font-mono-code text-[10px] leading-none text-[#7D847E] xl:inline">
              Ctrl K
            </kbd>
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DDD5C7] bg-white text-[#4E5751] transition hover:border-[#B9AF9E] hover:bg-[#FAF6EE]"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {/* Add Person CTA */}
          {!readOnly && (
            <button
              type="button"
              onClick={() => setAddRelativeState({ kind: 'standalone' })}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3 text-xs font-semibold whitespace-nowrap text-white shadow-2xs transition hover:bg-[#224837]"
            >
              <UserPlus className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Add Person</span>
            </button>
          )}

          {/* GEDCOM Import / Export Menu */}
          {!isHostedBuild && (
            <input
              ref={importInputRef}
              type="file"
              accept=".ged,.gedcom"
              onChange={handleImportGedcom}
              className="hidden"
            />
          )}
          <div ref={fileMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setFileMenuOpen((v) => !v)}
              title={isHostedBuild ? 'Export GEDCOM' : 'Import or export GEDCOM'}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition ${
                fileMenuOpen
                  ? 'border-[#2C5B46] bg-[#FAF6EE] text-[#2C5B46]'
                  : 'border-[#DDD5C7] bg-white text-[#4E5751] hover:border-[#B9AF9E] hover:bg-[#FAF6EE]'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden md:inline">GEDCOM</span>
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>
            {fileMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-64 overflow-hidden rounded-xl border border-[#DDD5C7] bg-[#FFFDF9] p-1 shadow-lg">
                {readOnly ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFileMenuOpen(false);
                      handleClientGedcomDownload();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#2E3631] transition hover:bg-[#F3EEE4]"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0 text-[#2C5B46]" />
                    Export GEDCOM (.ged)
                  </button>
                ) : (
                  <>
                    <a
                      href="/api/export/gedcom-zip"
                      onClick={() => setFileMenuOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#2E3631] transition hover:bg-[#F3EEE4]"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0 text-[#2C5B46]" />
                      Export GEDCOM + All Media (.zip)
                    </a>
                    <a
                      href="/api/export/gedcom-zip?includeVideos=0"
                      onClick={() => setFileMenuOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#2E3631] transition hover:bg-[#F3EEE4]"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0 text-[#2C5B46]" />
                      Export GEDCOM + Photos &amp; Docs (.zip)
                    </a>
                    <a
                      href="/api/export/gedcom"
                      onClick={() => setFileMenuOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#2E3631] transition hover:bg-[#F3EEE4]"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0 text-[#5C655F]" />
                      Export GEDCOM only (.ged)
                    </a>
                    {!isHostedBuild && (
                      <>
                        <div className="my-1 h-px bg-[#E7E0D3]" />
                        <button
                          type="button"
                          onClick={() => {
                            setFileMenuOpen(false);
                            importInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#2E3631] transition hover:bg-[#F3EEE4]"
                        >
                          <Upload className="h-3.5 w-3.5 shrink-0 text-[#5C655F]" />
                          Import GEDCOM (.ged)
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Fixed-width Save Status Slot (reserved so buttons never shift while saving) */}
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
              className="hidden h-8 w-[64px] shrink-0 items-center justify-end gap-1 text-[11px] font-medium whitespace-nowrap text-[#7D847E] md:flex"
            >
              {saveState === 'saving' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#2C5B46]" />
                  <span>Saving</span>
                </>
              ) : saveState === 'error' ? (
                <span className="text-red-600">Error</span>
              ) : (
                <span className="opacity-0 select-none" aria-hidden="true">
                  Saved
                </span>
              )}
            </div>
          )}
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
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onFocusPerson={(id) => navigateFocus(id)}
              onGoBack={goBack}
              onGoForward={goForward}
              onChangeViewMode={setViewMode}
              onChangeAncestorDepth={setAncestorDepth}
              onChangeDescendantDepth={setDescendantDepth}
              onToggleShowSiblings={setShowSiblings}
              onAddMissingParent={(childId, role) =>
                setAddRelativeState({ anchorPersonId: childId, kind: role })
              }
            />
          </div>

          {section === 'people' && (
            <PeopleDirectory
              data={data}
              selectedPersonId={selectedPersonId}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onFocusInTree={(id) => {
                navigateFocus(id);
                setSelectedPersonId(id);
                setSection('tree');
              }}
              onAddNewPerson={() => setAddRelativeState({ kind: 'standalone' })}
            />
          )}

          {section === 'media' && (
            <MediaGallery
              data={data}
              onOpenMedia={(item, gallery) => setLightboxState({ item, gallery })}
              onUploadStandaloneMedia={
                readOnly ? undefined : (files, onProgress) => handleUploadMedia(files, undefined, onProgress)
              }
            />
          )}

          {section === 'sources' && (
            <SourcesView
              data={data}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onOpenMedia={(item, gallery) => setLightboxState({ item, gallery })}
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
            />
          )}

          {section === 'stats' && (
            <StatsView
              data={data}
              seedBaseline={seedBaseline}
              seedBaselineLoading={!seedBaselineLoaded}
              onSelectPerson={(id) => setSelectedPersonId(id)}
              onFocusInTree={(id) => {
                navigateFocus(id);
                setSelectedPersonId(id);
                setSection('tree');
              }}
            />
          )}
        </main>

        {/* Right Person Inspector & Editor Drawer */}
        {selectedPersonId && data.people[selectedPersonId] && (
          <PersonDrawer
            data={data}
            personId={selectedPersonId}
            readOnly={readOnly}
            activeTab={drawerTab}
            onChangeTab={setDrawerTab}
            onClose={() => setSelectedPersonId(null)}
            onSelectPerson={(id) => setSelectedPersonId(id)}
            onFocusPerson={(id) => {
              navigateFocus(id);
              setSection('tree');
            }}
            onSetRootPerson={(id) => {
              const next: FamilyTreeData = {
                ...data,
                meta: { ...data.meta, rootPersonId: id },
              };
              if (readOnly) {
                setData(next);
              } else {
                commitChange(next);
              }
              if (typeof window !== 'undefined') {
                const nextUrl = buildUiStateUrl(
                  next,
                  {
                    section,
                    rootPersonId: id,
                    focusPersonId,
                    selectedPersonId,
                    drawerTab,
                    viewMode,
                    ancestorDepth,
                    descendantDepth,
                    showSiblings,
                    viewport: viewportState,
                  },
                  window.location.href,
                  { defaultRootPersonId: defaultRootPersonIdRef.current, alwaysIncludeRoot: true },
                );
                window.history.pushState({ root: id }, '', nextUrl);
              }
            }}
            onUpdatePerson={(id, updater) => commitChange(updatePerson(data, id, updater))}
            onDeletePerson={(id) => {
              const next = deletePerson(data, id);
              commitChange(next);
              setSelectedPersonId(null);
              if (focusPersonId === id) {
                navigateFocus(next.meta.rootPersonId);
              }
            }}
            onUpdateMarriage={(familyId, date, place) =>
              commitChange(updateFamilyMarriage(data, familyId, date, place))
            }
            onUnlinkChild={(familyId, childId) =>
              commitChange(unlinkChildFromFamily(data, familyId, childId))
            }
            onOpenAddRelative={(anchorPersonId, kind, preferredFamilyId) =>
              setAddRelativeState({ anchorPersonId, kind, preferredFamilyId })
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
      </div>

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
                ).data;
              }
            }
            commitChange(next);
            setSelectedPersonId(personId);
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
              ).data;
            } else if (addRelativeState.kind === 'child') {
              next = addChildToPerson(next, anchorId, existingId, extra.familyId);
            }
            commitChange(next);
          }}
        />
      )}

      {/* Search Command Modal */}
      {searchOpen && (
        <SearchCommandModal
          data={data}
          onClose={() => setSearchOpen(false)}
          onSelectPerson={(id, centerTree) => {
            setSelectedPersonId(id);
            if (centerTree) {
              navigateFocus(id);
              setSection('tree');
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
            onPrev={canStep ? () => stepLightbox(-1) : undefined}
            onNext={canStep ? () => stepLightbox(1) : undefined}
            linkedPeople={mediaBacklinks.get(lightboxState.item.id) || []}
            allPeople={Object.values(data.people)}
            onClose={() => setLightboxState(null)}
            onSelectPerson={(id) => {
              setSelectedPersonId(id);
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
    </div>
  );
}

export default App;
