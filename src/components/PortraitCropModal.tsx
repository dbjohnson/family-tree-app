import React, { useEffect, useRef, useState } from 'react';
import { Move, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { MediaCrop, MediaItem } from '../types/familyTree.ts';
import { getMediaAssetUrl } from '../lib/dates.ts';
import { clampMediaCrop, getCroppedImgStyle, PersonAvatar } from './PersonAvatar.tsx';

interface PortraitCropModalProps {
  photo: MediaItem;
  initialCrop?: MediaCrop;
  personName: string;
  onClose: () => void;
  onSave: (crop: MediaCrop | undefined) => void;
}

const FRAME_SIZE = 240;

export const PortraitCropModal: React.FC<PortraitCropModalProps> = ({
  photo,
  initialCrop,
  personName,
  onClose,
  onSave,
}) => {
  const [aspect, setAspect] = useState<number>(initialCrop?.aspect || 1);
  const [crop, setCrop] = useState<MediaCrop>(() =>
    initialCrop ? { ...initialCrop } : { x: 50, y: 50, zoom: 1, aspect: 1 },
  );
  const [isDragging, setIsDragging] = useState(false);

  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Non-passive wheel zoom over the circular crop viewport
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      setCrop((cur) => clampMediaCrop(cur.x, cur.y, cur.zoom * factor, aspect));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [aspect]);

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      const nextAspect = img.naturalWidth / img.naturalHeight;
      setAspect(nextAspect);
      setCrop((cur) => clampMediaCrop(cur.x, cur.y, cur.zoom, nextAspect));
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: crop.x,
      originY: crop.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    const rw = aspect >= 1 ? crop.zoom * aspect : crop.zoom;
    const rh = aspect >= 1 ? crop.zoom : crop.zoom / aspect;
    const nextX = d.originX - (dx / (FRAME_SIZE * rw)) * 100;
    const nextY = d.originY - (dy / (FRAME_SIZE * rh)) * 100;
    setCrop((cur) => clampMediaCrop(nextX, nextY, cur.zoom, aspect));
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragRef.current = null;
  };

  const adjustZoom = (nextZoom: number) => {
    setCrop((cur) => clampMediaCrop(cur.x, cur.y, nextZoom, aspect));
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#181C19]/70 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#FFFDF9] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E7E0D3] bg-[#FAF6EE] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate font-display text-xl font-bold text-[#1E2420]">
              Frame Thumbnail
            </h2>
            <p className="truncate text-xs text-[#6B736D]">{personName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#5A635D] hover:bg-[#ECE5D8]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Interactive Circular Cropper */}
        <div className="p-5">
          <div className="flex flex-col items-center">
            <div
              ref={frameRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ width: FRAME_SIZE, height: FRAME_SIZE }}
              className={`relative overflow-hidden rounded-full border-4 border-[#2C5B46]/80 bg-[#1D211E] shadow-inner select-none ${
                isDragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <img
                src={getMediaAssetUrl(photo)}
                alt={personName}
                draggable={false}
                onLoad={handleImageLoad}
                style={getCroppedImgStyle(crop, aspect)}
                className="pointer-events-none select-none"
              />
              {/* Subtle framing guide while dragging */}
              <div
                className={`pointer-events-none absolute inset-0 transition-opacity ${
                  isDragging ? 'opacity-70' : 'opacity-0'
                }`}
              >
                <div className="absolute top-1/2 right-0 left-0 h-px bg-white/60" />
                <div className="absolute top-0 bottom-0 left-1/2 w-px bg-white/60" />
              </div>
            </div>

            <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[#7D847E]">
              <Move className="h-3 w-3" />
              <span>Drag to center · Scroll or slide to zoom</span>
            </div>
          </div>

          {/* Zoom Controls */}
          <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-[#E7E0D3] bg-[#FAF6EE] px-3 py-2">
            <button
              type="button"
              onClick={() => adjustZoom(crop.zoom - 0.25)}
              title="Zoom out"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4E5751] hover:bg-[#EFE9DC]"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <input
              type="range"
              min={1}
              max={8}
              step={0.05}
              value={crop.zoom}
              onChange={(e) => adjustZoom(Number(e.target.value))}
              aria-label="Thumbnail zoom"
              className="h-1.5 flex-1 cursor-pointer accent-[#2C5B46]"
            />
            <button
              type="button"
              onClick={() => adjustZoom(crop.zoom + 0.25)}
              title="Zoom in"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4E5751] hover:bg-[#EFE9DC]"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <span className="w-11 text-right font-mono-code text-xs text-[#4E5751] tabular-nums">
              {crop.zoom.toFixed(1)}x
            </span>
          </div>

          {/* Live Thumbnail Size Previews */}
          <div className="mt-4 flex items-center justify-between rounded-xl border border-[#E7E0D3] bg-[#FCF9F3] px-3.5 py-2.5">
            <span className="text-[11px] font-medium text-[#6B736D]">Preview sizes</span>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <PersonAvatar
                  photo={photo}
                  alt={personName}
                  crop={crop}
                  loading="eager"
                  className="h-10 w-10 border border-[#DED6C8]"
                />
                <span className="text-[10px] text-[#7D847E]">Tree</span>
              </div>
              <div className="flex items-center gap-1.5">
                <PersonAvatar
                  photo={photo}
                  alt={personName}
                  crop={crop}
                  loading="eager"
                  className="h-14 w-14 border-2 border-[#D4CBB9]"
                />
                <span className="text-[10px] text-[#7D847E]">Profile</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#E7E0D3] bg-[#FAF6EE] px-5 py-3">
          <button
            type="button"
            onClick={() => {
              if (photo.iconFile && initialCrop) {
                onSave(undefined);
                onClose();
              } else {
                setCrop(clampMediaCrop(50, 50, 1, aspect));
              }
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-[#6B736D] hover:bg-[#EFE9DC]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {photo.iconFile && initialCrop ? 'Use default cutout' : 'Reset'}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#D8D0C2] bg-white px-3 py-1.5 text-xs font-medium text-[#4E5751] hover:bg-[#FAF6EE]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(clampMediaCrop(crop.x, crop.y, crop.zoom, aspect));
                onClose();
              }}
              className="rounded-lg bg-[#2C5B46] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#224837]"
            >
              Save Thumbnail
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
