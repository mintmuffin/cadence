import React from 'react';
import { motion } from 'framer-motion';
import { Waves, Headphones, FileText, Sliders, Sparkles, Mic2 } from 'lucide-react';
import { ShapeBadge } from './ExpressiveShapes';

const CARDS = [
  {
    shape: 'cookie7' as const,
    color: 'var(--md-primary-container)',
    iconColor: 'var(--md-on-primary-container)',
    icon: <Waves size={22} />,
    title: 'How Smart Phase Inversion Works',
    badge: 'Vocal Guide',
    body: 'When you feed a Full Song and its Instrumental from the same master, inverting the instrumental and adding it cancels the music: Vocal ≈ Full + (−α × Instrumental). Cadence automatically runs cross-correlation alignment to fix MP3 padding shifts and matches L/R gain before subtracting.',
    tips: [
      'A Null Quality meter above 65–70% usually gives a clean vocal guide.',
      'If drums or bass still leak slightly, nudge the ms offset slider by ±1–5 ms and keep the 75 Hz high-pass toggle ON.',
      'Live recordings, remasters, or different YouTube rips will cancel less cleanly — use an UltraStar/MIDI guide or a provided acapella when available.',
    ],
  },
  {
    shape: 'clover4' as const,
    color: 'var(--md-tertiary-container)',
    iconColor: 'var(--md-on-tertiary-container)',
    icon: <FileText size={22} />,
    title: 'Fast Ready-Made Karaoke Notes (No Heavy AI)',
    badge: '0ms Guides',
    body: 'Instead of waiting on giant AI models, Cadence supports tiny open-format karaoke files that already hold exact melodies and syllable timing:',
    tips: [
      'UltraStar (.txt) files (from USDB / UltraStar Deluxe communities): plain text containing BPM, gap, exact pitch notes, golden notes, and syllables.',
      'Karaoke MIDI (.kar / .mid) files: Cadence reads the melody track and embedded lyric events directly in pure TypeScript.',
      'Automatic YIN extraction: once you create an acapella guide via phase inversion, Cadence can convert it into note blocks in ~2 seconds locally.',
    ],
  },
  {
    shape: 'cookie6' as const,
    color: 'var(--md-secondary-container)',
    iconColor: 'var(--md-on-secondary-container)',
    icon: <Headphones size={22} />,
    title: 'Mic Sync & Getting Accurate Pitch Readings',
    badge: 'Mic Setup',
    body: 'Pitch detection listens to whatever hits your microphone. Keep your room quiet and follow three quick steps:',
    tips: [
      'Always wear wired or low-latency headphones so backing tracks do not bleed into the mic.',
      'Raise the Noise Gate marker just above your laptop fan or AC idle level in the Mic Sync Wizard.',
      'Run the Beep Sync Test if your voice trail looks slightly behind the target bars — Cadence shifts it back automatically.',
    ],
  },
  {
    shape: 'sunnyBurst' as const,
    color: 'rgba(110, 242, 180, 0.22)',
    iconColor: 'var(--pitch-hit)',
    icon: <Sliders size={22} />,
    title: 'How to Actually Learn a Song Faster',
    badge: 'Vocal Coaching',
    body: 'Treat hard songs like building muscle memory rather than chasing one high score:',
    tips: [
      'Start with Instrumental + Synth Guide turned up so you hear exact target pitches without vibrato distraction.',
      'Drop speed to 0.75× or 0.85× (key stays unchanged!) and click a tough lyric line to A-B loop it.',
      'Shift the key (−6 to +6 semitones) if a chorus strains your throat — singing comfortably builds better control faster.',
      'Record one take and play it back after practicing to spot pitch drift objectively.',
    ],
  },
];

export const GuidesView: React.FC<{ onOpenMicWizard: () => void; onOpenLibrary: () => void }> = ({
  onOpenMicWizard,
  onOpenLibrary,
}) => (
  <div className="scroll-area" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16 }}>
      <div>
        <span className="chip primary" style={{ marginBottom: 10 }}>
          <Sparkles size={12} /> Interactive Studio Guide
        </span>
        <h1 style={{ margin: 0, fontSize: 34, fontWeight: 800, letterSpacing: '-0.03em' }}>
          Learn How Everything Works
        </h1>
        <p style={{ margin: '6px 0 0', fontSize: 15, color: 'var(--md-on-surface-variant)', maxWidth: 640 }}>
          Quick, practical walkthroughs on phase inversion, instant note guides, mic calibration, and practicing smarter.
        </p>
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn-tonal" onClick={onOpenMicWizard}>
          <Mic2 size={16} /> Open Mic Wizard
        </button>
        <button className="btn-primary" onClick={onOpenLibrary}>
          Add Your First Song
        </button>
      </div>
    </div>

    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 18 }}>
      {CARDS.map((card, i) => (
        <motion.div
          key={card.title}
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 26, delay: i * 0.05 }}
          className="expressive-card"
          style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 24 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <ShapeBadge shape={card.shape} size={52} fill={card.color}>
              <span style={{ color: card.iconColor }}>{card.icon}</span>
            </ShapeBadge>
            <div>
              <span className="chip" style={{ marginBottom: 5 }}>{card.badge}</span>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>{card.title}</h3>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: 'var(--md-on-surface-variant)' }}>
            {card.body}
          </p>

          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.48 }}>
            {card.tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </motion.div>
      ))}
    </div>
  </div>
);
