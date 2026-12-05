import type { ChangeLogEntry, FamilyTreeData, MediaItem } from '../types/familyTree.ts';

export interface MediaUploadProgress {
  completed: number;
  total: number;
  currentFile: string;
}

export interface MediaUploadFailure {
  filename: string;
  error: string;
}

export interface MediaUploadSingleResult {
  item: MediaItem;
  meta: FamilyTreeData['meta'];
  etag?: string;
  changeLogEntry?: ChangeLogEntry;
}

export interface MediaUploadBatchResult {
  uploaded: MediaItem[];
  failed: MediaUploadFailure[];
  latestMeta?: FamilyTreeData['meta'];
  latestEtag?: string;
  unauthorized?: boolean;
}

export async function runMediaUploadBatch(
  files: File[],
  uploadOne: (file: File) => Promise<MediaUploadSingleResult>,
  options?: {
    onProgress?: (progress: MediaUploadProgress) => void;
    onFileUploaded?: (result: MediaUploadSingleResult) => void;
    isUnauthorizedError?: (err: unknown) => boolean;
  },
): Promise<MediaUploadBatchResult> {
  const uploaded: MediaItem[] = [];
  const failed: MediaUploadFailure[] = [];
  let latestMeta: FamilyTreeData['meta'] | undefined;
  let latestEtag: string | undefined;
  let unauthorized = false;

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    options?.onProgress?.({
      completed: i,
      total: files.length,
      currentFile: file.name,
    });
    try {
      const res = await uploadOne(file);
      uploaded.push(res.item);
      latestMeta = res.meta;
      if (res.etag) latestEtag = res.etag;
      options?.onFileUploaded?.(res);
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Upload failed';
      failed.push({ filename: file.name, error: message });
      if (options?.isUnauthorizedError?.(err)) {
        unauthorized = true;
        break;
      }
    }
  }

  options?.onProgress?.({
    completed: files.length,
    total: files.length,
    currentFile: '',
  });

  return { uploaded, failed, latestMeta, latestEtag, unauthorized };
}

export function extractDroppedFiles(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  if (items.length > 0) {
    const files: File[] = [];
    let inspectedEntries = false;
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory?: boolean } | null })
        .webkitGetAsEntry;
      if (typeof getEntry === 'function') {
        inspectedEntries = true;
        const entry = getEntry.call(item);
        if (entry?.isDirectory) continue;
      }
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (inspectedEntries || files.length > 0) return files;
  }
  return Array.from(dataTransfer.files || []);
}

export function hasDraggedFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types || []).includes('Files');
}

export function formatUploadButtonLabel(
  uploading: boolean,
  progress: MediaUploadProgress | null,
): string {
  if (!uploading) return 'Upload';
  if (progress && progress.total > 1) {
    const current = Math.min(progress.completed + 1, progress.total);
    return `Uploading ${current}/${progress.total}...`;
  }
  return 'Uploading...';
}

export function formatUploadBatchError(result: MediaUploadBatchResult): string | null {
  if (result.failed.length === 0) return null;
  if (result.failed.length === 1) {
    const item = result.failed[0];
    return `Failed to upload ${item.filename}: ${item.error}`;
  }
  const names = result.failed
    .slice(0, 3)
    .map((item) => item.filename)
    .join(', ');
  const extra = result.failed.length > 3 ? ` and ${result.failed.length - 3} more` : '';
  return `Failed to upload ${result.failed.length} files (${names}${extra}).`;
}
