'use client';
import { useState } from 'react';
import { buyerVideoPath, type BuyerVideo } from '@kalakar/contracts/buyer';

interface Props {
  videos?: readonly BuyerVideo[] | undefined;
  title: string;
  inline?: boolean;
}
function Player({ item, label }: { item: BuyerVideo; label: string }) {
  const [failed, setFailed] = useState(false);
  const seconds = Math.ceil(item.durationMs / 1000);
  if (failed)
    return (
      <p role="status" style={{ color: 'var(--text-2)', font: '400 14px/1.5 var(--font-body)' }}>
        This video is unavailable.
      </p>
    );
  return (
    <figure
      style={{
        margin: 0,
        minWidth: 0,
        width: '100%',
        maxWidth: 'max(240px, calc(min(62vh, 540px) * ' + String(item.width / item.height) + '))',
      }}
    >
      <video
        controls
        playsInline
        preload="none"
        poster={buyerVideoPath(item.asset, 'poster')}
        aria-label={label}
        width={item.width}
        height={item.height}
        onError={() => {
          setFailed(true);
        }}
        style={{
          borderRadius: '4px',
          display: 'block',
          width: '100%',
          height: 'auto',
          maxHeight: 'min(62vh,540px)',
          aspectRatio: String(item.width) + ' / ' + String(item.height),
          objectFit: 'contain',
          background: '#1d1c19',
        }}
      >
        <source
          src={buyerVideoPath(item.asset, '480p')}
          type="video/mp4"
          media="(max-width: 640px)"
        />
        <source
          src={buyerVideoPath(item.asset, '720p')}
          type="video/mp4"
          onError={() => {
            setFailed(true);
          }}
        />
        Your browser cannot play this recording.
      </video>
      <figcaption
        style={{
          marginTop: '8px',
          color: 'var(--text-2)',
          display: 'flex',
          gap: '10px',
          font: '400 13px/1.5 var(--font-body)',
        }}
      >
        <span>{item.hasAudio ? 'With sound' : 'Silent'}</span>
        <span aria-hidden>·</span>
        <span>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </span>
      </figcaption>
    </figure>
  );
}
export function Recordings({ videos, title, inline = false }: Props) {
  if (!videos?.length) return null;
  return (
    <section
      className={inline ? 'timeline-recording' : undefined}
      aria-label={title}
      style={
        inline
          ? { maxWidth: '520px', marginTop: '12px', minWidth: 0 }
          : {
              maxWidth: 'var(--page-max)',
              margin: '0 auto',
              padding: 'clamp(32px,5vw,72px) var(--gutter) 0',
            }
      }
    >
      {!inline && (
        <h2
          style={{
            margin: '0 0 18px',
            font: '500 clamp(26px,3vw,42px)/1.1 var(--font-display)',
            fontVariationSettings: 'var(--display-axes)',
          }}
        >
          {title}
        </h2>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,340px),1fr))',
          gap: '18px',
          maxWidth: videos.length === 1 ? '820px' : undefined,
        }}
      >
        {videos.map((item, i) => (
          <Player
            key={item.asset}
            item={item}
            label={title + (videos.length > 1 ? ' ' + String(i + 1) : '')}
          />
        ))}
      </div>
    </section>
  );
}
