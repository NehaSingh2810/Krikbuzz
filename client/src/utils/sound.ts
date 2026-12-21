let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function playCricketChime(kind: 'wicket' | 'six' | 'four') {
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const playTone = (freq: number, start: number, duration: number, type: OscillatorType = 'triangle', gainVal = 0.08) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + start);
    gain.gain.setValueAtTime(0.0001, now + start);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + start);
    osc.stop(now + start + duration + 0.02);
  };

  if (kind === 'wicket') {
    playTone(520, 0, 0.16, 'sawtooth', 0.07);
    playTone(390, 0.12, 0.18, 'sawtooth', 0.06);
    playTone(260, 0.25, 0.28, 'triangle', 0.08);
  } else if (kind === 'six') {
    playTone(440, 0, 0.12, 'triangle', 0.07);
    playTone(554.37, 0.09, 0.12, 'triangle', 0.07);
    playTone(659.25, 0.18, 0.28, 'triangle', 0.09);
  } else {
    playTone(523.25, 0, 0.12, 'sine', 0.06);
    playTone(659.25, 0.1, 0.16, 'sine', 0.06);
  }
}

export async function triggerWicketNotification(title: string, body: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: `krikbuzz-wicket-${Date.now()}`,
        });
        return;
      }
    }
    new Notification(title, { body, icon: '/icon.svg' });
  } catch {
    // Notification API blocked in current context
  }
}
