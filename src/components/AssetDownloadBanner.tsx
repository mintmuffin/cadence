import React, { useEffect, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import { AssetProgressEvent, AssetStatusItem, OptionalAssetId } from '../types';
import { formatBytes } from '../utils/music';

interface AssetDownloadBannerProps {
  ids: OptionalAssetId[];
  compact?: boolean;
}

export const AssetDownloadBanner: React.FC<AssetDownloadBannerProps> = ({ ids, compact }) => {
  const [items, setItems] = useState<AssetStatusItem[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    window.cadence.assets.list().then((list) => {
      if (alive) setItems(list);
    }).catch(() => {});

    const off = window.cadence.assets.onProgress((evt: AssetProgressEvent) => {
      if (!alive) return;
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== evt.id) return item;
          if (evt.state === 'done') {
            return { ...item, installed: true, source: 'user', removable: true, downloading: false, pct: 100, error: undefined };
          }
          if (evt.state === 'error') {
            return { ...item, downloading: false, error: evt.error };
          }
          if (evt.state === 'cancelled') {
            return { ...item, downloading: false, pct: 0, error: undefined };
          }
          return {
            ...item,
            downloading: true,
            receivedBytes: evt.receivedBytes,
            totalBytes: evt.totalBytes,
            pct: evt.pct,
            error: undefined,
          };
        })
      );
      if (evt.state === 'error' && evt.error) {
        setErrors((e) => ({ ...e, [evt.id]: evt.error! }));
      } else if (evt.state === 'done' || evt.state === 'cancelled') {
        setErrors((e) => {
          const copy = { ...e };
          delete copy[evt.id];
          return copy;
        });
      }
    });

    return () => {
      alive = false;
      off();
    };
  }, []);

  const missing = items.filter(
    (item) => ids.includes(item.id as OptionalAssetId) && !item.installed
  );
  if (missing.length === 0) return null;

  const startDownload = async (id: OptionalAssetId) => {
    setErrors((e) => {
      const copy = { ...e };
      delete copy[id];
      return copy;
    });
    try {
      const updated = await window.cadence.assets.download(id);
      setItems(updated);
    } catch (err: any) {
      setErrors((e) => ({ ...e, [id]: String(err?.message || err) }));
    }
  };

  return (
    <div
      className="expressive-card"
      style={{
        padding: compact ? '12px 14px' : '14px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        borderColor: 'var(--md-primary-glow)',
        background: 'rgba(207, 192, 255, 0.08)',
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--md-primary)' }}>
        Optional component{missing.length > 1 ? 's' : ''} needed — download once (saved outside app updates)
      </div>
      {missing.map((item) => {
        const id = item.id as OptionalAssetId;
        const err = errors[id] || item.error;
        return (
          <div
            key={item.id}
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  {item.label}{' '}
                  <span style={{ fontWeight: 500, fontSize: 11, color: 'var(--md-on-surface-variant)' }}>
                    ({formatBytes(item.sizeBytes)})
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>{item.requiredFor}</div>
              </div>
              {item.downloading ? (
                <button
                  className="btn-glass"
                  style={{ padding: '6px 12px', fontSize: 12 }}
                  onClick={() => window.cadence.assets.cancel(id)}
                >
                  <Loader2 size={13} className="spin-slow" /> {item.pct}% <X size={13} />
                </button>
              ) : (
                <button
                  className="btn-primary"
                  style={{ padding: '7px 14px', fontSize: 12 }}
                  onClick={() => startDownload(id)}
                >
                  <Download size={13} /> Download
                </button>
              )}
            </div>
            {item.downloading && (
              <div style={{ height: 5, borderRadius: 99, background: 'var(--md-surface-highest)', overflow: 'hidden' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${Math.max(4, item.pct)}%`,
                    borderRadius: 99,
                    background: 'var(--md-primary)',
                    transition: 'width 0.15s ease',
                  }}
                />
              </div>
            )}
            {err && <span style={{ fontSize: 11, color: 'var(--pitch-miss)' }}>{err}</span>}
          </div>
        );
      })}
    </div>
  );
};
