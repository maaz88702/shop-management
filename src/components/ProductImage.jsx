import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { productImageUrl } from '../lib/images.js';

export default function ProductImage({
  imagePath,
  alt = '',
  className = '',
  fallbackClassName = '',
  fallbackLabel = 'Image unavailable',
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [imagePath]);

  if (!imagePath || failed) {
    return (
      <div
        role="img"
        aria-label={alt ? `${alt} — ${fallbackLabel}` : fallbackLabel}
        className={`flex flex-col items-center justify-center gap-1.5 bg-paper-deep text-ink-muted ${className} ${fallbackClassName}`}
      >
        <ImageOff aria-hidden="true" className="h-5 w-5 shrink-0 opacity-70" strokeWidth={1.8} />
        <span className="px-2 text-center text-[10px] font-semibold uppercase tracking-[0.12em]">
          {fallbackLabel}
        </span>
      </div>
    );
  }

  return (
    <img
      src={productImageUrl(imagePath)}
      alt={alt}
      className={className}
      draggable={false}
      onError={() => setFailed(true)}
      decoding="async"
    />
  );
}
