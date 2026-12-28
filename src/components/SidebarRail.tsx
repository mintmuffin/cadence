import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Mic2, Library, AudioWaveform, Sparkles, BookOpen, Settings, Plus, Music, FileText, FileAudio, Wand2 } from 'lucide-react';
import { cadenceHaptic, isAndroidApp } from '../platform/cadenceBridge';

export type NavTab = 'stage' | 'library' | 'acapella' | 'warmup' | 'guides' | 'settings';

interface SidebarRailProps {
  active: NavTab;
  onChange: (tab: NavTab) => void;
  onAutoSearch: () => void;
  onQuickAddSong: () => void;
  onImportKaraoke: () => void;
  onOpenMicWizard: () => void;
  micActive: boolean;
}

const DESKTOP_ITEMS: { id: NavTab; label: string; icon: React.ReactNode }[] = [
  { id: 'stage', label: 'Stage', icon: <Mic2 size={20} /> },
  { id: 'library', label: 'Library', icon: <Library size={20} /> },
  { id: 'acapella', label: 'Acapella', icon: <AudioWaveform size={20} /> },
  { id: 'warmup', label: 'Warmup', icon: <Sparkles size={20} /> },
  { id: 'guides', label: 'Guides', icon: <BookOpen size={20} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={20} /> },
];

const MOBILE_ITEMS: { id: NavTab; label: string; icon: React.ReactNode }[] = [
  { id: 'stage', label: 'Stage', icon: <Mic2 size={20} /> },
  { id: 'library', label: 'Library', icon: <Library size={20} /> },
  { id: 'acapella', label: 'Lab', icon: <AudioWaveform size={20} /> },
  { id: 'warmup', label: 'Warmup', icon: <Sparkles size={20} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={20} /> },
];

export const SidebarRail: React.FC<SidebarRailProps> = ({
  active,
  onChange,
  onAutoSearch,
  onQuickAddSong,
  onImportKaraoke,
  onOpenMicWizard,
  micActive,
}) => {
  const [fabOpen, setFabOpen] = useState(false);
  const mobile = isAndroidApp();
  const items = mobile ? MOBILE_ITEMS : DESKTOP_ITEMS;

  useEffect(() => {
    setFabOpen(false);
  }, [active]);

  return (
    <nav className={`nav-rail glass-surface${active === 'stage' ? ' on-stage' : ''}`} aria-label="Primary navigation">
      {fabOpen && !mobile && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 70 }}
          onClick={() => setFabOpen(false)}
        />
      )}
      {/* Expressive FAB Menu */}
      <div className="rail-fab-wrap" style={{ position: 'relative', marginBottom: 8 }}>
        <motion.button
          whileHover={{ scale: 1.07 }}
          whileTap={{ scale: 0.92 }}
          animate={{
            rotate: fabOpen ? 45 : 0,
            borderRadius: fabOpen ? 27 : 18,
          }}
          transition={{ type: 'spring', stiffness: 360, damping: 28 }}
          onClick={() => setFabOpen((o) => !o)}
          title="Add song or karaoke guide"
          style={{
            width: 54,
            height: 54,
            borderRadius: 18,
            border: '1px solid rgba(255, 255, 255, 0.16)',
            outline: 'none',
            background: 'var(--md-primary)',
            color: 'var(--md-on-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            overflow: 'hidden',
            boxShadow: '0 8px 24px var(--md-primary-glow)',
            willChange: 'transform',
            WebkitBackfaceVisibility: 'hidden',
            backfaceVisibility: 'hidden',
          }}
        >
          <Plus size={25} strokeWidth={2.5} />
        </motion.button>

        <AnimatePresence>
          {fabOpen && (
            <motion.div
              initial={{ opacity: 0, x: -10, scale: 0.92 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -8, scale: 0.92 }}
              transition={{ type: 'spring', stiffness: 400, damping: 24 }}
              className="glass-strong"
              style={{
                position: 'absolute',
                left: 68,
                top: 0,
                width: 224,
                borderRadius: 24,
                padding: 8,
                zIndex: 80,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <button
                className="btn-glass"
                style={{ justifyContent: 'flex-start', border: 'none', width: '100%', background: 'var(--md-primary-soft)' }}
                onClick={() => {
                  setFabOpen(false);
                  onAutoSearch();
                }}
              >
                <Wand2 size={16} color="var(--md-primary)" />
                <span style={{ fontWeight: 700 }}>Auto Search</span>
              </button>
              <button
                className="btn-glass"
                style={{ justifyContent: 'flex-start', border: 'none', width: '100%' }}
                onClick={() => {
                  setFabOpen(false);
                  onQuickAddSong();
                }}
              >
                <FileAudio size={16} color="var(--md-primary)" />
                <span>Add Song + Inst</span>
              </button>
              <button
                className="btn-glass"
                style={{ justifyContent: 'flex-start', border: 'none', width: '100%' }}
                onClick={() => {
                  setFabOpen(false);
                  onImportKaraoke();
                }}
              >
                <FileText size={16} color="var(--md-tertiary)" />
                <span>Import UltraStar / MIDI</span>
              </button>
              <button
                className="btn-glass"
                style={{ justifyContent: 'flex-start', border: 'none', width: '100%' }}
                onClick={() => {
                  setFabOpen(false);
                  onOpenMicWizard();
                }}
              >
                <Music size={16} color="var(--pitch-hit)" />
                <span>Mic Sync Wizard</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {items.map((item) => {
        const isActive = active === item.id || (mobile && item.id === 'settings' && active === 'guides');
        return (
          <button
            key={item.id}
            className={`nav-item ${isActive ? 'active' : ''}`}
            onClick={() => {
              cadenceHaptic('light');
              onChange(item.id);
            }}
          >
            <div className="nav-pill" style={{ position: 'relative' }}>
              <span style={{ position: 'relative', zIndex: 1, display: 'flex' }}>{item.icon}</span>
            </div>
            <span>{item.label}</span>
          </button>
        );
      })}

      <div className="nav-spacer" />

      {/* Mic status quick button */}
      <button
        className="btn-icon rail-mic-btn"
        onClick={onOpenMicWizard}
        title={micActive ? 'Microphone live — click to tune/sync' : 'Configure & sync microphone'}
        style={{
          position: 'relative',
          width: 48,
          height: 48,
          borderRadius: micActive ? 16 : 999,
          background: micActive ? 'rgba(110, 242, 180, 0.18)' : 'var(--md-glass-pill)',
          color: micActive ? 'var(--pitch-hit)' : 'var(--md-on-surface-variant)',
          borderColor: micActive ? 'rgba(110, 242, 180, 0.45)' : 'var(--md-glass-border)',
        }}
      >
        <Mic2 size={19} />
        {micActive && (
          <span
            style={{
              position: 'absolute',
              top: 7,
              right: 7,
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: 'var(--pitch-hit)',
              boxShadow: '0 0 8px var(--pitch-hit)',
            }}
          />
        )}
      </button>
    </nav>
  );
};
