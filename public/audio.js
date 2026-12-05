(() => {
  'use strict';

  const sampleLevel = {
    plant: .5, kick: .52, blast: .37, pickup: .57, ko: .55,
    throw: .5, punch: .5, rock: .27, head: .48, hurt: .72,
    hurry: .52, 'countdown-start': .53, win: .57, lose: .57,
  };
  const musicLevel = .29;
  const roundCues = new Set(['countdown-start', 'win', 'lose', 'draw']);
  const fallbackPitch = { plant: 210, kick: 315, blast: 84, pickup: 830, ko: 160, hurt: 285 };
  const melodies = {
    // Pitch in Hz, onset and length in seconds.
    start: [[523, 0, .09], [659, .09, .09], [784, .18, .22]],
    win: [[523, 0, .12], [659, .13, .12], [784, .26, .15], [1047, .42, .32]],
    lose: [[392, 0, .17], [330, .18, .17], [262, .36, .29]],
    draw: [[440, 0, .15], [440, .22, .23]],
    hurry: [[740, 0, .13], [740, .19, .13], [988, .38, .22]],
    scatter: [[440, .15, .06], [659, .215, .06], [880, .28, .08]],
    'kids-enabled': [[659, 0, .07], [880, .08, .07], [988, .16, .07], [1319, .24, .16]],
  };

  class ArenaAudio {
    constructor(data, { active = true } = {}) {
      this.button = document.getElementById('sound');
      this.musicButton = document.getElementById('music');
      this.music = new Audio();
      this.music.loop = true;
      this.music.volume = musicLevel;
      this.music.preload = 'none';
      this.music.src = data.bgms[data.defaultMusic];
      this.defaultTrack = data.defaultMusic;
      this.track = data.defaultMusic;
      this.tracks = data.bgms;
      this.stageTracks = data.stageTracks || {};
      this.buffers = new Map();
      this.playing = new Map();
      this.lastCue = new Map();
      this.enabled = true;
      this.musicEnabled = true;
      this.active = active;
      this.interacted = navigator.userActivation?.hasBeenActive || false;
      try {
        const previousMute = localStorage.getItem('normal-zone-muted');
        this.enabled = (localStorage.getItem('normal-zone-sfx-muted') ?? previousMute) !== 'yes';
        this.musicEnabled = (localStorage.getItem('normal-zone-music-muted') ?? previousMute) !== 'yes';
      } catch {}

      // Start the small downloads while the arena loads. The first gesture can
      // unlock audio immediately even if the connection is still delivering WAVs.
      this.samples = Object.entries(data.sfx).map(([type, url]) => {
        const bytes = fetch(url).then(response => response.ok ? response.arrayBuffer() : null).catch(() => null);
        return { type, bytes };
      });
      this.button.addEventListener('click', event => {
        this.enabled = !this.enabled;
        try { localStorage.setItem('normal-zone-sfx-muted', this.enabled ? 'no' : 'yes'); } catch {}
        if (this.enabled && event.isTrusted) this.unlock();
        if (!this.enabled) this.stopEffects();
        this.updateControls();
      });
      this.musicButton.addEventListener('click', () => {
        this.musicEnabled = !this.musicEnabled;
        try { localStorage.setItem('normal-zone-music-muted', this.musicEnabled ? 'no' : 'yes'); } catch {}
        this.updateControls();
        this.updateMusic();
      });
      this.updateControls();
      const gesture = event => {
        if (!event.isTrusted) return;
        this.interacted = true;
        if (this.enabled && this.context?.state !== 'running') this.unlock();
        // A first tap on Music off must take effect before trying playback.
        if (!this.musicButton.contains(event.target) && this.musicEnabled && this.music.paused) this.updateMusic();
      };
      for (const event of ['pointerdown', 'pointerup', 'keydown', 'click']) {
        document.addEventListener(event, gesture, { capture: true, passive: true });
      }
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.stopEffects();
        this.updateMusic();
      });
      if (this.interacted) {
        if (this.enabled) this.unlock();
        this.updateMusic();
      }
    }

    updateControls() {
      this.button.setAttribute('aria-pressed', String(this.enabled));
      this.musicButton.setAttribute('aria-pressed', String(this.musicEnabled));
    }

    updateMusic() {
      if (!this.active || !this.musicEnabled || !this.interacted || document.hidden) {
        this.music.pause();
        return;
      }
      if (this.music.paused) this.music.play().catch(() => {});
    }

    setActive(active) {
      this.active = active;
      if (!active) this.stopEffects();
      this.updateMusic();
    }

    setStage(stage) {
      const track = this.stageTracks[stage] || this.defaultTrack;
      if (track === this.track || !this.tracks[track]) return;
      this.track = track;
      this.music.src = this.tracks[track];
      this.updateMusic();
    }

    stopRoundCue() {
      if (this.roundVoice) this.roundVoice.stop();
      this.roundVoice = null;
      this.music.volume = musicLevel;
    }

    playSample(type, buffer) {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      const gain = this.context.createGain();
      gain.gain.value = sampleLevel[type];
      this.voice(source, gain, type === 'blast' ? this.blastMix : this.master);
      if (roundCues.has(type)) {
        this.stopRoundCue();
        this.music.volume = .08;
        this.roundVoice = source;
        source.addEventListener('ended', () => {
          if (this.roundVoice === source) {
            this.roundVoice = null;
            this.music.volume = musicLevel;
          }
        }, { once: true });
      }
      source.start(this.context.currentTime + (type === 'hurt' ? .09 : 0));
    }

    unlock() {
      if (!this.context) {
        const AudioSystem = window.AudioContext || window.webkitAudioContext;
        if (!AudioSystem) return;
        try { this.context = new AudioSystem({ latencyHint: 'interactive' }); } catch { return; }
        this.master = this.context.createDynamicsCompressor();
        this.master.threshold.value = -8;
        this.master.connect(this.context.destination);
        this.blastMix = this.context.createGain();
        this.blastMix.connect(this.master);
        for (const { type, bytes } of this.samples) {
          bytes.then(async raw => {
            if (raw) this.buffers.set(type, await this.context.decodeAudioData(raw));
          }).catch(() => {});
        }
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    }

    voice(source, gain, output = this.master) {
      source.connect(gain);
      gain.connect(output);
      this.playing.set(source, gain);
      source.onended = () => {
        this.playing.delete(source);
        source.disconnect();
        gain.disconnect();
      };
    }

    stopEffects(fade = 0) {
      const now = this.context?.currentTime ?? 0;
      for (const [source, gain] of this.playing) {
        if (fade) {
          const level = gain.gain;
          const current = level.value;
          level.cancelScheduledValues(now);
          level.setValueAtTime(current, now);
          level.linearRampToValueAtTime(0, now + fade);
        }
        source.stop(now + fade);
      }
      this.playing.clear();
      this.lastCue.clear();
      const blast = this.blastMix?.gain;
      if (blast) {
        blast.cancelScheduledValues(now);
        blast.setValueAtTime(1, now);
      }
      this.roundVoice = null;
      this.music.volume = musicLevel;
    }

    tone(pitch, delay, duration, level, endPitch) {
      const ctx = this.context;
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = pitch;
      if (endPitch) {
        osc.frequency.setValueAtTime(pitch, start);
        osc.frequency.exponentialRampToValueAtTime(endPitch, start + duration);
      }
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(level, start + .008);
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
      this.voice(osc, gain);
      osc.start(start);
      osc.stop(start + duration + .004);
    }

    cue(type, seconds) {
      if (!this.active || !this.enabled || document.hidden || this.context?.state !== 'running') return;
      const ctx = this.context;
      const key = type === 'countdown' ? type + seconds : type;
      const last = this.lastCue.get(key);
      if (last !== undefined && ctx.currentTime - last < (type === 'countdown' ? .75 : .04)) return;
      this.lastCue.set(key, ctx.currentTime);
      if (type === 'hurt') {
        const level = this.blastMix.gain;
        level.cancelScheduledValues(ctx.currentTime);
        level.setTargetAtTime(.42, ctx.currentTime, .014);
        level.setTargetAtTime(1, ctx.currentTime + .43, .055);
      }
      const sample = this.buffers.get(type);
      if (sample && sampleLevel[type]) {
        this.playSample(type, sample);
        return;
      }
      if (type === 'countdown') {
        const finalTicks = seconds >= 1 && seconds <= 3;
        this.tone(finalTicks ? 880 * 2 ** ((3 - seconds) / 6) : 540, 0, finalTicks ? .15 : .09, finalTicks ? .21 : .14);
      } else if (type === 'rock') {
        this.tone(235, 0, .135, .15, 92);
        this.tone(860, 0, .046, .07, 310);
      } else if (melodies[type]) {
        for (const [pitch, delay, length] of melodies[type]) this.tone(pitch, delay, length, .23);
      } else if (fallbackPitch[type]) {
        this.tone(fallbackPitch[type], 0, .10, .16);
      }
    }
  }

  window.ArenaAudio = ArenaAudio;
})();
