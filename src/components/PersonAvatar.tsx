import React, { useState } from 'react';
import type { MediaCrop, MediaItem, Sex } from '../types/familyTree.ts';
import { getMediaAssetUrl, getMediaIconUrl } from '../lib/dates.ts';

export function getAvatarInitialsTone(sex?: Sex): string {
  if (sex === 'M') return 'bg-[#E8F0F4] text-[#35566B]';
  if (sex === 'F') return 'bg-[#F6E9E7] text-[#8E4740]';
  return 'bg-[#ECEAE4] text-[#5D5850]';
}

export function clampMediaCrop(
  x: number,
  y: number,
  zoom: number,
  aspect: number,
): MediaCrop {
  const safeZoom = Math.min(8, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const rw = safeAspect >= 1 ? safeZoom * safeAspect : safeZoom;
  const rh = safeAspect >= 1 ? safeZoom : safeZoom / safeAspect;
  const minX = 50 / rw;
  const maxX = 100 - minX;
  const minY = 50 / rh;
  const maxY = 100 - minY;
  return {
    x: Number(Math.min(maxX, Math.max(minX, x)).toFixed(2)),
    y: Number(Math.min(maxY, Math.max(minY, y)).toFixed(2)),
    zoom: Number(safeZoom.toFixed(2)),
    aspect: Number(safeAspect.toFixed(4)),
  };
}

export function getCroppedImgStyle(crop: MediaCrop, measuredAspect?: number): React.CSSProperties {
  const aspect = measuredAspect || crop.aspect || 1;
  const zoom = Math.max(1, crop.zoom || 1);
  const widthPct = (aspect >= 1 ? zoom * aspect : zoom) * 100;
  const heightPct = (aspect >= 1 ? zoom : zoom / aspect) * 100;
  return {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: `${widthPct}%`,
    height: `${heightPct}%`,
    maxWidth: 'none',
    maxHeight: 'none',
    transform: `translate(-${crop.x}%, -${crop.y}%)`,
  };
}

interface PersonAvatarProps {
  photo: MediaItem;
  alt: string;
  className?: string;
  imgClassName?: string;
  crop?: MediaCrop | null;
  loading?: 'lazy' | 'eager';
}

/**
 * Renders a circular portrait thumbnail. When a per-person `crop` (or legacy `photo.iconCrop`)
 * is set, frames the full cover image around the saved (x, y, zoom) focal point identically at
 * any size; otherwise falls back to `iconFile` (face cutout) or centered cover framing.
 */
export const PersonAvatar: React.FC<PersonAvatarProps> = ({
  photo,
  alt,
  className = '',
  imgClassName = '',
  crop: cropProp,
  loading = 'lazy',
}) => {
  const crop = cropProp !== undefined ? cropProp : photo.iconCrop;
  const [measured, setMeasured] = useState<{ photoId: string; aspect: number } | null>(null);
  const measuredAspect = measured && measured.photoId === photo.id ? measured.aspect : undefined;

  if (crop) {
    return (
      <div className={`relative overflow-hidden rounded-full ${className}`}>
        <img
          src={getMediaAssetUrl(photo)}
          alt={alt}
          loading={loading}
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setMeasured({ photoId: photo.id, aspect: img.naturalWidth / img.naturalHeight });
            }
          }}
          style={getCroppedImgStyle(crop, measuredAspect)}
          className={`pointer-events-none select-none ${imgClassName}`}
        />
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden rounded-full ${className}`}>
      <img
        src={getMediaIconUrl(photo)}
        alt={alt}
        loading={loading}
        draggable={false}
        className={`h-full w-full object-cover ${imgClassName}`}
      />
    </div>
  );
};
