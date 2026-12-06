/** Synthesize a gentle 2-tone UI chime via Web Audio API with zero external assets. */
export function playNotificationChime(kind: 'success' | 'attention' = 'success'): boolean {
  if (typeof window === 'undefined') return false;
  const AudioCtx = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof AudioCtx !== 'function') return false;

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const now = ctx.currentTime;
    const tones = kind === 'success' ? [587.33, 880] : [440, 349.23];
    tones.forEach((freq, idx) => {
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });
    const toClose = ctx;
    if (typeof toClose.close === 'function') {
      setTimeout(() => { void toClose.close().catch(() => {}); }, 600);
    }
    return true;
  } catch {
    try { void ctx?.close?.(); } catch { /* ignore */ }
    return false;
  }
}
