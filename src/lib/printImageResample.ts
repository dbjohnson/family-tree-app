import { CSS_PX_PER_IN } from './printPagination.ts';

export const MIN_PRINT_IMAGE_DPI = 300;
export const TARGET_PRINT_IMAGE_DPI = 320;
export const MAX_PRINT_IMAGE_DIMENSION = 4096;
export const MAX_PRINT_IMAGE_SCALE = 6;

export interface PrintImageResampleInput {
  naturalWidth: number;
  naturalHeight: number;
  renderedWidthPx: number;
  renderedHeightPx: number;
  minDpi?: number;
  targetDpi?: number;
  maxDimension?: number;
  maxScale?: number;
}

export interface PrintImageResamplePlan {
  needsResample: boolean;
  effectiveDpi: number;
  targetWidth: number;
  targetHeight: number;
  scale: number;
}

/**
 * Determine whether an image rendered at a given CSS box size falls below the
 * commercial print DPI threshold (300 ppi by default) and compute aspect-preserving
 * pixel dimensions to reach the target print DPI (320 ppi by default).
 */
export function computePrintImageResamplePlan(
  input: PrintImageResampleInput,
): PrintImageResamplePlan {
  const {
    naturalWidth,
    naturalHeight,
    renderedWidthPx,
    renderedHeightPx,
    minDpi = MIN_PRINT_IMAGE_DPI,
    targetDpi = TARGET_PRINT_IMAGE_DPI,
    maxDimension = MAX_PRINT_IMAGE_DIMENSION,
    maxScale = MAX_PRINT_IMAGE_SCALE,
  } = input;

  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(renderedWidthPx) ||
    !Number.isFinite(renderedHeightPx) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    renderedWidthPx <= 0 ||
    renderedHeightPx <= 0
  ) {
    return {
      needsResample: false,
      effectiveDpi: 0,
      targetWidth: Math.max(0, Math.round(naturalWidth || 0)),
      targetHeight: Math.max(0, Math.round(naturalHeight || 0)),
      scale: 1,
    };
  }

  const printedWidthIn = renderedWidthPx / CSS_PX_PER_IN;
  const printedHeightIn = renderedHeightPx / CSS_PX_PER_IN;
  const xDpi = naturalWidth / printedWidthIn;
  const yDpi = naturalHeight / printedHeightIn;
  const effectiveDpi = Math.min(xDpi, yDpi);

  if (effectiveDpi >= minDpi) {
    return {
      needsResample: false,
      effectiveDpi,
      targetWidth: naturalWidth,
      targetHeight: naturalHeight,
      scale: 1,
    };
  }

  const desiredScale = Math.max(1, targetDpi / effectiveDpi);
  const maxDimScale = maxDimension / Math.max(naturalWidth, naturalHeight);
  const scale = Math.min(desiredScale, maxScale, maxDimScale);

  if (scale <= 1.01) {
    return {
      needsResample: false,
      effectiveDpi,
      targetWidth: naturalWidth,
      targetHeight: naturalHeight,
      scale: 1,
    };
  }

  return {
    needsResample: true,
    effectiveDpi,
    targetWidth: Math.max(1, Math.round(naturalWidth * scale)),
    targetHeight: Math.max(1, Math.round(naturalHeight * scale)),
    scale,
  };
}

/**
 * Skip vector SVG sources (which remain resolution-independent in PDF output)
 * and empty URLs when scanning for low-DPI raster images.
 */
export function isRasterImageSrc(src: string | null | undefined): boolean {
  const trimmed = (src || '').trim();
  if (!trimmed) return false;
  if (/^data:image\/svg\+xml\b/i.test(trimmed)) return false;
  const cleanPath = trimmed.split(/[?#]/, 1)[0];
  if (/\.svg$/i.test(cleanPath)) return false;
  return true;
}

/**
 * Apply a mild 3x3 unsharp mask to RGBA pixel data in-place to restore crispness
 * on upsampled historical photographs and scanned documents without haloing.
 * Returns true if any pixel has transparency (alpha < 255).
 */
export function applySubtleUnsharpMask(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  amount = 0.28,
  threshold = 3,
): boolean {
  let hasAlpha = false;
  const totalPixels = width * height;
  for (let i = 3; i < totalPixels * 4; i += 4) {
    if (data[i] < 255) {
      hasAlpha = true;
      break;
    }
  }

  if (amount <= 0 || width < 3 || height < 3) {
    return hasAlpha;
  }

  const src = new Uint8ClampedArray(data);
  const stride = width * 4;

  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * stride;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x * 4;
      for (let c = 0; c < 3; c++) {
        const i = idx + c;
        // 3x3 Gaussian-weighted blur: [1, 2, 1; 2, 4, 2; 1, 2, 1] / 16
        const blur =
          (src[i - stride - 4] +
            2 * src[i - stride] +
            src[i - stride + 4] +
            2 * src[i - 4] +
            4 * src[i] +
            2 * src[i + 4] +
            src[i + stride - 4] +
            2 * src[i + stride] +
            src[i + stride + 4]) >>
          4;
        const orig = src[i];
        const diff = orig - blur;
        if (Math.abs(diff) >= threshold) {
          const v = orig + Math.round(diff * amount);
          data[i] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
    }
  }

  return hasAlpha;
}

const MAX_CACHE_ENTRIES = 64;
const resampledDataUrlCache = new Map<string, string>();

function rememberResampledDataUrl(key: string, dataUrl: string): void {
  if (resampledDataUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = resampledDataUrlCache.keys().next().value;
    if (oldest !== undefined) resampledDataUrlCache.delete(oldest);
  }
  resampledDataUrlCache.set(key, dataUrl);
}

function waitForImageReady(img: HTMLImageElement, timeoutMs = 10_000): Promise<void> {
  if (img.loading === 'lazy') {
    img.loading = 'eager';
  }
  if (img.complete && img.naturalWidth > 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => resolve(), timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  });
}

function loadOffscreenImage(src: string, timeoutMs = 10_000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'sync';
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

export interface ResampleContainerOptions {
  minDpi?: number;
  targetDpi?: number;
  jpegQuality?: number;
  isCancelled?: () => boolean;
}

export interface ResampleContainerResult {
  checked: number;
  resampled: number;
}

/**
 * Inspect all raster <img> elements inside a print container, and resample any
 * image whose effective resolution at its rendered print dimensions falls below
 * 300 ppi up to 320 ppi via high-quality offscreen canvas + subtle unsharp mask.
 * Images already >= 300 ppi are left untouched.
 */
export async function resampleContainerImagesForPrint(
  container: HTMLElement,
  options: ResampleContainerOptions = {},
): Promise<ResampleContainerResult> {
  const {
    minDpi = MIN_PRINT_IMAGE_DPI,
    targetDpi = TARGET_PRINT_IMAGE_DPI,
    jpegQuality = 0.92,
    isCancelled,
  } = options;

  const imgs = Array.from(container.querySelectorAll('img'));
  let checked = 0;
  let resampled = 0;

  for (const img of imgs) {
    if (isCancelled?.()) break;
    await waitForImageReady(img);
    if (isCancelled?.()) break;

    const originalSrc = img.dataset.printOriginalSrc || img.currentSrc || img.getAttribute('src') || '';
    if (!isRasterImageSrc(originalSrc)) continue;

    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    // Remember original intrinsic dimensions so subsequent re-checks do not double-scale
    const origNatW = Number(img.dataset.printOriginalWidth) || img.naturalWidth;
    const origNatH = Number(img.dataset.printOriginalHeight) || img.naturalHeight;
    if (origNatW <= 0 || origNatH <= 0) continue;

    checked++;

    const plan = computePrintImageResamplePlan({
      naturalWidth: origNatW,
      naturalHeight: origNatH,
      renderedWidthPx: rect.width,
      renderedHeightPx: rect.height,
      minDpi,
      targetDpi,
    });

    if (!plan.needsResample) {
      continue;
    }

    const cacheKey = `${originalSrc}@${plan.targetWidth}x${plan.targetHeight}`;
    if (img.dataset.printResampledKey === cacheKey && img.src.startsWith('data:image/')) {
      resampled++;
      continue;
    }

    let dataUrl = resampledDataUrlCache.get(cacheKey);
    if (!dataUrl) {
      try {
        const sourceImg =
          img.dataset.printOriginalSrc && img.src !== img.dataset.printOriginalSrc
            ? await loadOffscreenImage(originalSrc)
            : img;
        if (!sourceImg || sourceImg.naturalWidth <= 0 || sourceImg.naturalHeight <= 0) {
          continue;
        }
        if (isCancelled?.()) break;

        const canvas = document.createElement('canvas');
        canvas.width = plan.targetWidth;
        canvas.height = plan.targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sourceImg, 0, 0, plan.targetWidth, plan.targetHeight);

        const imageData = ctx.getImageData(0, 0, plan.targetWidth, plan.targetHeight);
        const hasAlpha = applySubtleUnsharpMask(
          imageData.data,
          plan.targetWidth,
          plan.targetHeight,
        );
        ctx.putImageData(imageData, 0, 0);

        dataUrl = hasAlpha
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', jpegQuality);
        rememberResampledDataUrl(cacheKey, dataUrl);
      } catch {
        // Cross-origin / tainted canvas or memory limit: keep original image safely
        continue;
      }
    }

    if (isCancelled?.()) break;

    img.dataset.printOriginalSrc = originalSrc;
    img.dataset.printOriginalWidth = String(origNatW);
    img.dataset.printOriginalHeight = String(origNatH);
    img.dataset.printResampledKey = cacheKey;
    // Lock the CSS box to its measured dimensions so upsampling never expands
    // max-width/max-height constrained images or shifts paginated sheet layout.
    img.style.width = `${rect.width}px`;
    img.style.height = `${rect.height}px`;
    img.src = dataUrl;
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }
    resampled++;
  }

  return { checked, resampled };
}
