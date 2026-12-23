import React, { useMemo, useRef, useState } from 'react';
import { FileText, Film, Image as ImageIcon, Play, Search, Tag, Upload, Users, X } from 'lucide-react';
import type { FamilyTreeData, MediaItem } from '../types/familyTree.ts';
import { formatBytes, getMediaAssetUrl, isDocumentMedia, isVideoMedia } from '../lib/dates.ts';
import {
  extractDroppedFiles,
  formatUploadBatchError,
  formatUploadButtonLabel,
  hasDraggedFiles,
  type MediaUploadBatchResult,
  type MediaUploadProgress,
} from '../lib/mediaUpload.ts';
import { getMediaBacklinks } from '../lib/treeOps.ts';
import type { MediaFilterKind } from '../lib/urlState.ts';
import type { LightboxMediaEntry } from './MediaLightbox.tsx';

interface MediaGalleryProps {
  data: FamilyTreeData;
  kind?: MediaFilterKind;
  search?: string;
  onChangeKind?: (kind: MediaFilterKind) => void;
  onChangeSearch?: (search: string) => void;
  onOpenMedia: (item: MediaItem, gallery?: LightboxMediaEntry[]) => void;
  onRequireContributor?: (action: (author: string) => void) => void;
  onUploadStandaloneMedia?: (
    files: File[],
    onProgress?: (progress: MediaUploadProgress) => void,
  ) => Promise<MediaUploadBatchResult>;
}

export const MediaGallery: React.FC<MediaGalleryProps> = ({
  data,
  kind: controlledKind,
  search: controlledSearch,
  onChangeKind,
  onChangeSearch,
  onOpenMedia,
  onRequireContributor,
  onUploadStandaloneMedia,
}) => {
  const [localSearch, setLocalSearch] = useState('');
  const [localKind, setLocalKind] = useState<MediaFilterKind>('all');
  const search = controlledSearch ?? localSearch;
  const setSearch = onChangeSearch ?? setLocalSearch;
  const kind = controlledKind ?? localKind;
  const setKind = onChangeKind ?? setLocalKind;
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaUploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const backlinks = useMemo(() => getMediaBacklinks(data), [data]);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(data.media)
      .filter((m) => {
        const isDoc = isDocumentMedia(m);
        const isVid = isVideoMedia(m);
        if (kind === 'photos' && (isDoc || isVid)) return false;
        if (kind === 'videos' && !isVid) return false;
        if (kind === 'documents' && !isDoc) return false;
        if (q) {
          const peopleNames = (backlinks.get(m.id) || []).map((p) => p.fullName).join(' ');
          const tagLabels = (m.tags || []).map((t) => t.label).join(' ');
          const hay = `${m.title} ${m.filename} ${m.note || ''} ${peopleNames} ${tagLabels}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [data.media, search, kind, backlinks]);

  const allValues = Object.values(data.media);
  const totalDocs = allValues.filter((m) => isDocumentMedia(m)).length;
  const totalVideos = allValues.filter((m) => isVideoMedia(m)).length;
  const totalPhotos = allValues.length - totalDocs - totalVideos;

  const startUpload = async (files: File[]) => {
    if (files.length === 0 || !onUploadStandaloneMedia || uploading) return;
    setUploading(true);
    setUploadError(null);
    setUploadProgress({ completed: 0, total: files.length, currentFile: files[0].name });
    try {
      const result = await onUploadStandaloneMedia(files, setUploadProgress);
      const errMsg = formatUploadBatchError(result);
      if (errMsg) setUploadError(errMsg);
    } catch (err) {
      setUploadError(err instanceof Error && err.message ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await startUpload(files);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!onUploadStandaloneMedia || uploading || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!onUploadStandaloneMedia || uploading || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!onUploadStandaloneMedia || !isDragOver) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const guardEdit = (action: () => void) => {
    if (onRequireContributor) {
      onRequireContributor(() => action());
    } else {
      action();
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!onUploadStandaloneMedia || !hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (uploading) return;
    const files = extractDroppedFiles(e.dataTransfer);
    guardEdit(() => void startUpload(files));
  };

  const imageGallery: LightboxMediaEntry[] = useMemo(
    () =>
      items
        .filter((m) => !isDocumentMedia(m) && !isVideoMedia(m))
        .map((m) => ({ item: m })),
    [items],
  );

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex h-full flex-col bg-[#F6F2EA]"
    >
      {isDragOver && (
        <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#2C5B46] bg-[#FAF6EE]/90 text-[#2C5B46] backdrop-blur-xs">
          <Upload className="mb-2 h-8 w-8" />
          <div className="font-display text-lg font-semibold">Drop files to upload</div>
          <p className="mt-1 text-xs text-[#5A635D]">
            Photos, videos, and documents will be added to the Media Archive
          </p>
        </div>
      )}
      <div className="border-b border-[#E2DACB] bg-[#FAF6EE] px-3.5 py-3 sm:px-6 sm:py-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div>
            <h1 className="font-display text-xl font-bold text-[#1E2420] sm:text-2xl">Media Archive</h1>
            <p className="text-xs text-[#6B736D]">
              {Object.keys(data.media).length} photos, videos, and archival documents
            </p>
          </div>
          {onUploadStandaloneMedia && (
            <div>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept="image/*,video/*,.htm,.html,.pdf,.txt"
                onChange={handleUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => guardEdit(() => fileRef.current?.click())}
                title="Upload one or more photos, videos, or documents"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2C5B46] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#224837] disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                {formatUploadButtonLabel(uploading, uploadProgress)}
              </button>
            </div>
          )}
        </div>

        {uploadError && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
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

        <div className="mt-2.5 flex flex-wrap items-center gap-2 sm:mt-3 sm:gap-2.5">
          <div className="flex min-w-0 flex-1 basis-full items-center gap-2 rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 sm:min-w-[240px] sm:basis-auto">
            <Search className="h-4 w-4 shrink-0 text-[#7D847E]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title, filename, note, or linked person..."
              className="w-full bg-transparent text-base outline-none sm:text-xs"
            />
          </div>

          <div className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto rounded-lg border border-[#DDD5C7] bg-white p-0.5 sm:overflow-visible">
            {(
              [
                { id: 'all', label: `All (${allValues.length})` },
                { id: 'photos', label: `Photos & Scans (${totalPhotos})` },
                { id: 'videos', label: `Videos (${totalVideos})` },
                { id: 'documents', label: `Historical Docs (${totalDocs})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKind(opt.id)}
                className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition ${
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

      <div className="min-h-0 flex-1 overflow-auto p-3.5 sm:p-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
          {items.map((item) => {
            const isDoc = isDocumentMedia(item);
            const isVid = isVideoMedia(item);
            const people = backlinks.get(item.id) || [];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenMedia(item, !isDoc && !isVid ? imageGallery : undefined)}
                className="group flex flex-col overflow-hidden rounded-xl border border-[#E2DACB] bg-[#FFFDF9] text-left shadow-2xs transition hover:-translate-y-0.5 hover:border-[#2C5B46] hover:shadow-md"
              >
                <div className="relative h-36 w-full overflow-hidden bg-[#EFE9DC]">
                  {isDoc ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-[#8C4D2D]">
                      <FileText className="h-9 w-9 opacity-80" />
                      <span className="line-clamp-2 text-center font-display text-sm font-semibold">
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
                        className="h-full w-full object-cover opacity-85 transition duration-300 group-hover:scale-105"
                      />
                      <span className="pointer-events-none absolute flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-white shadow-md">
                        <Play className="ml-0.5 h-5 w-5" />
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
                  <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded bg-[#1E2420]/70 px-1.5 py-0.5 font-mono-code text-[9px] font-medium text-white uppercase">
                    {isVid && <Film className="h-2.5 w-2.5" />}
                    {item.format}
                  </span>
                  {item.tags && item.tags.length > 0 && (
                    <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-[#1E2420]/75 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                      <Tag className="h-2.5 w-2.5" />
                      {item.tags.length}
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col justify-between p-3">
                  <div>
                    <div className="truncate text-xs font-semibold text-[#1E2420]">
                      {item.title}
                    </div>
                    <div className="mt-0.5 truncate font-mono-code text-[10px] text-[#7D847E]">
                      {item.filename}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[10px] text-[#6B736D]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" />
                      {people.length} {people.length === 1 ? 'person' : 'people'}
                    </span>
                    {item.sizeBytes && <span>{formatBytes(item.sizeBytes)}</span>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
        {items.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-center text-sm text-[#7D847E]">
            <ImageIcon className="mb-2 h-8 w-8 opacity-40" />
            No media items match your search.
          </div>
        )}
      </div>
    </div>
  );
};
