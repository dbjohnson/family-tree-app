import React, { useRef } from 'react';
import {
  BarChart3,
  BookOpen,
  Download,
  Eye,
  FileCode2,
  History,
  Image as ImageIcon,
  Shield,
  Upload,
} from 'lucide-react';
import type { FamilyTreeData, MediaItem, SourceRecord } from '../types/familyTree.ts';
import type { VisitorAdminResponse } from '../types/visitors.ts';
import type { SeedBaseline } from '../lib/seedDiff.ts';
import type { DataSubTab, MediaFilterKind } from '../lib/urlState.ts';
import type { MediaUploadBatchResult, MediaUploadProgress } from '../lib/mediaUpload.ts';
import type { LightboxMediaEntry } from './MediaLightbox.tsx';
import { StatsView } from './StatsView.tsx';
import { MediaGallery } from './MediaGallery.tsx';
import { SourcesView } from './SourcesView.tsx';
import { EditHistoryView } from './EditHistoryView.tsx';
import { VisitorsView } from './VisitorsView.tsx';

interface DataViewProps {
  data: FamilyTreeData;
  activeTab: DataSubTab;
  onChangeTab: (tab: DataSubTab) => void;
  mediaKind?: MediaFilterKind;
  mediaSearch?: string;
  onChangeMediaKind?: (kind: MediaFilterKind) => void;
  onChangeMediaSearch?: (query: string) => void;
  selectedSourceId?: string | null;
  sourcesSearch?: string;
  onSelectSource?: (sourceId: string | null) => void;
  onChangeSourcesSearch?: (query: string) => void;
  readOnly: boolean;
  isHostedBuild: boolean;
  seedBaseline?: SeedBaseline | null;
  seedBaselineLoading?: boolean;
  onSelectPerson: (personId: string) => void;
  onFocusInTree: (personId: string) => void;
  onOpenMedia: (item: MediaItem, gallery?: LightboxMediaEntry[]) => void;
  onRequireContributor?: (action: (author: string) => void) => void;
  onUploadStandaloneMedia?: (
    files: File[],
    onProgress?: (progress: MediaUploadProgress) => void,
  ) => Promise<MediaUploadBatchResult>;
  onUpdateSource?: (sourceId: string, patch: Partial<SourceRecord>) => void;
  onCreateSource?: (draft: { abbr: string; title: string; bibliography?: string; text?: string }) => void;
  onClientGedcomDownload: () => void;
  onImportGedcom?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  isAdmin?: boolean;
  adminConfigured?: boolean;
  adminLocalMode?: boolean;
  onAdminLogin?: (password: string) => Promise<string | null>;
  onAdminLogout?: () => Promise<void>;
  onFetchVisitors?: () => Promise<VisitorAdminResponse>;
  onClearVisitors?: () => Promise<void>;
}

export const DataView: React.FC<DataViewProps> = ({
  data,
  activeTab,
  onChangeTab,
  mediaKind,
  mediaSearch,
  onChangeMediaKind,
  onChangeMediaSearch,
  selectedSourceId,
  sourcesSearch,
  onSelectSource,
  onChangeSourcesSearch,
  readOnly,
  isHostedBuild,
  seedBaseline,
  seedBaselineLoading = false,
  onSelectPerson,
  onFocusInTree,
  onOpenMedia,
  onRequireContributor,
  onUploadStandaloneMedia,
  onUpdateSource,
  onCreateSource,
  onClientGedcomDownload,
  onImportGedcom,
  isAdmin = false,
  adminConfigured = false,
  adminLocalMode = false,
  onAdminLogin,
  onAdminLogout,
  onFetchVisitors,
  onClearVisitors,
}) => {
  const importInputRef = useRef<HTMLInputElement>(null);
  const canShowVisitorsFeature = !readOnly && Boolean(onFetchVisitors);
  const showVisitorsTab = canShowVisitorsFeature && isAdmin;

  const tabs: Array<{ id: DataSubTab; label: string; icon: React.FC<{ className?: string }>; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: BarChart3 },
    { id: 'media', label: 'Media', icon: ImageIcon, count: data.meta.stats.mediaCount },
    { id: 'sources', label: 'Sources', icon: BookOpen, count: data.meta.stats.sourcesCount },
    { id: 'edits', label: 'Edits', icon: History, count: data.changeLog?.length || undefined },
    ...(showVisitorsTab ? [{ id: 'visitors' as const, label: 'Visitors', icon: Eye }] : []),
    { id: 'gedcom', label: 'GEDCOM', icon: FileCode2 },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F6F2EA]">
      {/* Sub-tab bar */}
      <div className="shrink-0 border-b border-[#E2DACB] bg-[#FAF6EE] px-3 py-2 sm:px-6">
        <div
          role="tablist"
          aria-label="Data views"
          className="no-scrollbar mx-auto flex max-w-6xl flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible"
        >
          {tabs.map(({ id, label, icon: Icon, count }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeTab(id)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition sm:px-3 ${
                  active
                    ? 'bg-[#2C5B46] text-white shadow-2xs'
                    : 'border border-transparent text-[#4E5751] hover:border-[#DDD5C7] hover:bg-[#FFFDF9] hover:text-[#1E2420]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
                {count !== undefined && (
                  <span
                    className={`font-mono-code text-[10.5px] ${
                      active ? 'text-white/80' : 'text-[#7D847E]'
                    }`}
                  >
                    ({count})
                  </span>
                )}
              </button>
            );
          })}

          {canShowVisitorsFeature && !isAdmin && adminConfigured && (
            <button
              type="button"
              onClick={() => onChangeTab('visitors')}
              title="Admin sign-in"
              aria-label="Admin sign-in"
              className={`ml-auto inline-flex h-7 w-7 items-center justify-center rounded-lg transition ${
                activeTab === 'visitors'
                  ? 'bg-[#2C5B46] text-white shadow-2xs'
                  : 'text-[#999F9A] hover:bg-[#EFE9DC] hover:text-[#2C5B46]'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Active sub-tab panel */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab === 'overview' && (
          <StatsView
            data={data}
            onSelectPerson={onSelectPerson}
            onFocusInTree={onFocusInTree}
          />
        )}

        {activeTab === 'media' && (
          <MediaGallery
            data={data}
            kind={mediaKind}
            search={mediaSearch}
            onChangeKind={onChangeMediaKind}
            onChangeSearch={onChangeMediaSearch}
            onOpenMedia={onOpenMedia}
            onRequireContributor={onRequireContributor}
            onUploadStandaloneMedia={onUploadStandaloneMedia}
          />
        )}

        {activeTab === 'sources' && (
          <SourcesView
            data={data}
            selectedSourceId={selectedSourceId}
            search={sourcesSearch}
            onSelectSource={onSelectSource}
            onChangeSearch={onChangeSourcesSearch}
            onSelectPerson={onSelectPerson}
            onOpenMedia={onOpenMedia}
            onRequireContributor={onRequireContributor}
            onUpdateSource={onUpdateSource}
            onCreateSource={onCreateSource}
          />
        )}

        {activeTab === 'edits' && (
          <EditHistoryView
            data={data}
            seedBaseline={seedBaseline}
            seedBaselineLoading={seedBaselineLoading}
            onSelectPerson={onSelectPerson}
            onFocusInTree={onFocusInTree}
          />
        )}

        {activeTab === 'visitors' && canShowVisitorsFeature && onAdminLogin && onAdminLogout && onFetchVisitors && onClearVisitors && (
          <VisitorsView
            isAdmin={isAdmin}
            adminConfigured={adminConfigured}
            localMode={adminLocalMode}
            onAdminLogin={onAdminLogin}
            onAdminLogout={onAdminLogout}
            onFetchVisitors={onFetchVisitors}
            onClearVisitors={onClearVisitors}
          />
        )}

        {activeTab === 'gedcom' && (
          <div className="h-full overflow-y-auto bg-[#F6F2EA] p-6">
            <div className="mx-auto max-w-3xl space-y-5">
              <div>
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-5 w-5 text-[#2C5B46]" />
                  <h1 className="font-display text-3xl font-bold text-[#1E2420]">GEDCOM Export</h1>
                </div>
                <p className="mt-0.5 text-xs text-[#6B736D]">
                  Archive source <span className="font-mono-code">{data.meta.sourceFile}</span> ·{' '}
                  {data.meta.stats.peopleCount} people · {data.meta.stats.familiesCount} families ·{' '}
                  {data.meta.stats.sourcesCount} sources · {data.meta.stats.mediaCount} media
                </p>
              </div>

              <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
                <h2 className="font-display text-xl font-bold text-[#1E2420]">Export Archive</h2>
                <p className="mt-1 text-xs text-[#6B736D]">
                  Download this family tree in standard GEDCOM 5.5.1 format for backup or use in
                  desktop genealogy software.
                </p>

                <div className="mt-4 space-y-2.5">
                  {readOnly ? (
                    <button
                      type="button"
                      onClick={onClientGedcomDownload}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#DDD5C7] bg-[#FAF6EE] px-4 py-3 text-left transition hover:border-[#2C5B46] hover:bg-white"
                    >
                      <div className="flex items-center gap-3">
                        <Download className="h-4 w-4 shrink-0 text-[#2C5B46]" />
                        <div>
                          <div className="text-xs font-semibold text-[#1E2420]">
                            Export GEDCOM (.ged)
                          </div>
                          <div className="text-[11px] text-[#6B736D]">
                            All people, families, notes, and source citations as a standard GEDCOM
                            file.
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono-code text-[11px] font-medium text-[#2C5B46]">
                        .ged
                      </span>
                    </button>
                  ) : (
                    <>
                      <a
                        href="./api/export/gedcom-zip"
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#DDD5C7] bg-[#FAF6EE] px-4 py-3 text-left transition hover:border-[#2C5B46] hover:bg-white"
                      >
                        <div className="flex items-center gap-3">
                          <Download className="h-4 w-4 shrink-0 text-[#2C5B46]" />
                          <div>
                            <div className="text-xs font-semibold text-[#1E2420]">
                              Export GEDCOM + All Media (.zip)
                            </div>
                            <div className="text-[11px] text-[#6B736D]">
                              Complete portable backup including photos, documents, and videos.
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono-code text-[11px] font-medium text-[#2C5B46]">
                          .zip
                        </span>
                      </a>

                      <a
                        href="./api/export/gedcom-zip?includeVideos=0"
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#DDD5C7] bg-[#FAF6EE] px-4 py-3 text-left transition hover:border-[#2C5B46] hover:bg-white"
                      >
                        <div className="flex items-center gap-3">
                          <Download className="h-4 w-4 shrink-0 text-[#2C5B46]" />
                          <div>
                            <div className="text-xs font-semibold text-[#1E2420]">
                              Export GEDCOM + Photos &amp; Docs (.zip)
                            </div>
                            <div className="text-[11px] text-[#6B736D]">
                              Smaller portable archive excluding large video files.
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono-code text-[11px] font-medium text-[#2C5B46]">
                          .zip
                        </span>
                      </a>

                      <a
                        href="./api/export/gedcom"
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#DDD5C7] bg-[#FAF6EE] px-4 py-3 text-left transition hover:border-[#2C5B46] hover:bg-white"
                      >
                        <div className="flex items-center gap-3">
                          <Download className="h-4 w-4 shrink-0 text-[#5C655F]" />
                          <div>
                            <div className="text-xs font-semibold text-[#1E2420]">
                              Export GEDCOM only (.ged)
                            </div>
                            <div className="text-[11px] text-[#6B736D]">
                              Tree records, dates, notes, and citations without bundled media files.
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono-code text-[11px] font-medium text-[#5C655F]">
                          .ged
                        </span>
                      </a>
                    </>
                  )}
                </div>
              </section>

              {!readOnly && !isHostedBuild && onImportGedcom && (
                <section className="rounded-2xl border border-[#DFD7C8] bg-[#FFFDF9] p-5 shadow-xs">
                  <h2 className="font-display text-xl font-bold text-[#1E2420]">Import GEDCOM</h2>
                  <p className="mt-1 text-xs text-[#6B736D]">
                    Replace the active local archive data by unpacking a GEDCOM 5.5.1 file (.ged).
                  </p>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".ged,.gedcom"
                    onChange={onImportGedcom}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg border border-[#DDD5C7] bg-[#FAF6EE] px-3.5 py-2 text-xs font-semibold text-[#2E3631] transition hover:border-[#2C5B46] hover:bg-white hover:text-[#2C5B46]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import GEDCOM (.ged)
                  </button>
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
