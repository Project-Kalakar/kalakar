import type { BuyerPicture } from '@kalakar/contracts/buyer';
import type { CSSProperties } from 'react';

/** A picture's public copy that fits: the narrowest at least this wide, or the widest there is. */
export function pictureUrl(picture: BuyerPicture, wanted: number): string | null {
  const sorted = [...picture.variants].sort((a, b) => a.width - b.width);
  const fits = sorted.find(({ width }) => width >= wanted) ?? sorted.at(-1);
  return fits === undefined ? null : `/api/buyer/pictures/${picture.asset}/${fits.profile}`;
}

/**
 * A photograph filling its well, `object-fit: cover`, in the place the design keeps for it (README
 * §5, "Photo placeholder"). Without a picture the well keeps its ground and its caption.
 */
export function Photo({
  picture,
  wanted,
  alt,
  ground = 'var(--sunken)',
  caption,
  captionInk = 'var(--text-3)',
  style,
  className,
}: {
  picture: BuyerPicture | null;
  wanted: number;
  alt: string;
  ground?: string;
  caption?: string;
  captionInk?: string;
  style?: CSSProperties;
  className?: string;
}) {
  const src = picture === null ? null : pictureUrl(picture, wanted);
  return (
    <div
      className={className}
      style={{ position: 'absolute', inset: 0, background: ground, ...style }}
    >
      {src === null ? (
        caption === undefined ? null : (
          <span
            style={{
              position: 'absolute',
              left: '12px',
              bottom: '11px',
              font: '400 10px/1 var(--font-code)',
              letterSpacing: '.03em',
              color: captionInk,
              pointerEvents: 'none',
            }}
          >
            {caption}
          </span>
        )
      ) : (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />
      )}
    </div>
  );
}
