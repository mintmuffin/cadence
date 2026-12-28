import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  onClose: () => void;
}

interface ShortcutEntry {
  keys: string[];
  label: string;
  desc: string;
}

const SHORTCUT_GROUPS: { title: string; items: ShortcutEntry[] }[] = [
  {
    title: 'Playback & Navigation',
    items: [
      { keys: ['Space'], label: 'Play / Pause', desc: 'Start or pause Stage playback' },
      { keys: ['←', '→'], label: 'Seek ±5 Seconds', desc: 'Jump backward or forward along the track' },
      { keys: ['L'], label: 'Loop Active Line', desc: 'Toggle A–B loop on the current lyric phrase' },
    ],
  },
  {
    title: 'Pitch & Recording',
    items: [
      { keys: ['J', 'K'], label: 'Transpose Key −1 / +1', desc: 'Shift song pitch down or up by one semitone' },
      { keys: ['M'], label: 'Toggle Microphone', desc: 'Enable or mute live vocal pitch tracking' },
      { keys: ['R'], label: 'Toggle Recording', desc: 'Start or stop capturing your vocal take' },
    ],
  },
  {
    title: 'Help',
    items: [
      { keys: ['?'], label: 'Keyboard Shortcuts', desc: 'Open this quick reference dialog' },
    ],
  },
];

const keycapStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: 32,
  height: 30,
  padding: '0 10px',
  borderRadius: 10,
  background: 'var(--md-surface-highest)',
  border: '1px solid var(--md-glass-border)',
  boxShadow: 'inset 0 -2px 0 rgba(0, 0, 0, 0.28)',
  color: 'var(--md-primary)',
  fontSize: 12.5,
  fontWeight: 800,
  lineHeight: 1,
  letterSpacing: '0.02em',
};

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ onClose }) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ type: 'spring', stiffness: 360, damping: 24 }}
        className="modal-sheet glass-strong"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(540px, 94vw)' }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 14,
                background: 'var(--md-primary-soft)',
                color: 'var(--md-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Keyboard size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>Keyboard Shortcuts</h2>
              <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                Quick Stage controls for hands-on desktop practice
              </p>
            </div>
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="Close shortcuts dialog">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  letterSpacing: '0.07em',
                  color: 'var(--md-on-surface-variant)',
                  paddingLeft: 4,
                }}
              >
                {group.title}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 14,
                      padding: '11px 14px',
                      borderRadius: 18,
                      background: 'rgba(255,255,255,0.035)',
                      border: '1px solid var(--md-glass-border)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 700 }}>{item.label}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)', marginTop: 1 }}>
                        {item.desc}
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      {item.keys.map((k, idx) => (
                        <React.Fragment key={k}>
                          {idx > 0 && (
                            <span style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', fontWeight: 700 }}>/</span>
                          )}
                          <kbd className="tabular" style={keycapStyle}>
                            {k}
                          </kbd>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="modal-footer" style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
            Shortcuts pause automatically while typing in inputs, text fields, or dropdowns.
          </span>
          <button className="btn-tonal" onClick={onClose} style={{ flexShrink: 0 }}>
            Done
          </button>
        </div>
      </motion.div>
    </div>,
    document.body
  );
};
