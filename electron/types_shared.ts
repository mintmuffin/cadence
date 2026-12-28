export interface PitchPoint {
  timeMs: number;
  midi: number;
  freq: number;
  confidence: number;
  rms?: number;
}

export interface NoteBlock {
  id: string;
  startMs: number;
  endMs: number;
  midi: number;
  text?: string;
  type?: 'normal' | 'golden' | 'freestyle';
}
