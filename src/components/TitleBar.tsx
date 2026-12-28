import React, { useEffect, useState } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';

export const TitleBar: React.FC<{ activeSongTitle?: string }> = ({ activeSongTitle }) => {
  const [isMax, setIsMax] = useState(false);

  useEffect(() => {
    window.cadence?.windowControls.isMaximized().then(setIsMax).catch(() => {});
    const off = window.cadence?.windowControls.onMaximizeChange(setIsMax);
    return () => off?.();
  }, []);

  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <img
          src="./cadence-logo.png"
          alt="Cadence"
          width={22}
          height={22}
          style={{
            borderRadius: 6,
            display: 'block',
            boxShadow: '0 0 10px var(--md-primary-glow)',
          }}
        />
        <span>Cadence</span>
        <span className="titlebar-badge">M3E Studio</span>
        {activeSongTitle && (
          <span
            style={{
              fontWeight: 500,
              fontSize: 12,
              color: 'var(--md-on-surface-variant)',
              marginLeft: 6,
              maxWidth: 360,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            · {activeSongTitle}
          </span>
        )}
      </div>

      <div className="titlebar-controls">
        <button className="win-btn" onClick={() => window.cadence?.windowControls.minimize()} title="Minimize">
          <Minus size={14} />
        </button>
        <button className="win-btn" onClick={() => window.cadence?.windowControls.maximize()} title="Maximize">
          {isMax ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button className="win-btn close" onClick={() => window.cadence?.windowControls.close()} title="Close">
          <X size={15} />
        </button>
      </div>
    </header>
  );
};
