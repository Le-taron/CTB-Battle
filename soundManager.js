(function (global) {
  let initialized = false;
  let muted = false;
  let synths = null;
  const lastChannelTime = {};

  function ensureInit() {
    if (muted || typeof Tone === 'undefined') return false;
    if (!initialized) {
      try {
        if (Tone.context.state !== 'running') {
          Tone.start().catch(() => {});
        }
        synths = {
          ui: new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.005, decay: 0.06, sustain: 0, release: 0.05 } }).toDestination(),
          hit: new Tone.MembraneSynth({ pitchDecay: 0.04, octaves: 4, envelope: { attack: 0.002, decay: 0.14, sustain: 0, release: 0.08 } }).toDestination(),
          crit: new Tone.MetalSynth({ frequency: 280, envelope: { attack: 0.001, decay: 0.18, release: 0.08 }, harmonicity: 5.1, modulationIndex: 18, resonance: 2400 }).toDestination(),
          heal: new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'sine' }, envelope: { attack: 0.02, decay: 0.2, sustain: 0.05, release: 0.25 } }).toDestination(),
          buff: new Tone.Synth({ oscillator: { type: 'sine' }, envelope: { attack: 0.01, decay: 0.18, sustain: 0.04, release: 0.14 } }).toDestination(),
          debuff: new Tone.Synth({ oscillator: { type: 'sawtooth' }, envelope: { attack: 0.01, decay: 0.18, sustain: 0.02, release: 0.15 } }).toDestination()
        };
        synths.ui.volume.value = -14;
        synths.hit.volume.value = -8;
        synths.crit.volume.value = -12;
        synths.heal.volume.value = -12;
        synths.buff.volume.value = -12;
        synths.debuff.volume.value = -16;
        initialized = true;
      } catch (e) {
        return false;
      }
    }
    return Boolean(synths);
  }

  function getSafeTime(channel, offset = 0) {
    const now = Tone.now() + offset;
    const prev = lastChannelTime[channel] || 0;
    const t = Math.max(now, prev + 0.025);
    lastChannelTime[channel] = t;
    return t;
  }

  global.SoundManager = {
    isMuted: () => muted,
    toggleMute() {
      muted = !muted;
      return muted;
    },
    playSelect() {
      if (!ensureInit()) return;
      synths.ui.triggerAttackRelease('C6', '32n', getSafeTime('ui'));
    },
    playCancel() {
      if (!ensureInit()) return;
      synths.ui.triggerAttackRelease('G4', '32n', getSafeTime('ui'));
    },
    playHit(isCrit = false) {
      if (!ensureInit()) return;
      synths.hit.triggerAttackRelease(isCrit ? 'G2' : 'C2', '16n', getSafeTime('hit'));
      if (isCrit) {
        synths.crit.triggerAttackRelease('16n', getSafeTime('crit'));
      }
    },
    playDot() {
      if (!ensureInit()) return;
      synths.hit.triggerAttackRelease('E2', '32n', getSafeTime('hit'));
    },
    playHeal() {
      if (!ensureInit()) return;
      const t = getSafeTime('heal');
      synths.heal.triggerAttackRelease(['C5', 'E5', 'G5'], '8n', t);
    },
    playBuff() {
      if (!ensureInit()) return;
      const t1 = getSafeTime('buff');
      const t2 = getSafeTime('buff', 0.08);
      synths.buff.triggerAttackRelease('E5', '16n', t1);
      synths.buff.triggerAttackRelease('B5', '16n', t2);
    },
    playDebuff() {
      if (!ensureInit()) return;
      const t1 = getSafeTime('debuff');
      const t2 = getSafeTime('debuff', 0.08);
      synths.debuff.triggerAttackRelease('D4', '16n', t1);
      synths.debuff.triggerAttackRelease('A3', '16n', t2);
    }
  };
})(window);