'use strict';

(async function start() {
  const { t, locale } = ArenaI18n;
  const elements = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
  const $ = id => elements[id];
  const labels = Object.create(null);
  const canvas = $('arena');
  const [data, config, stages, browser] = await Promise.all([
    fetch('/assets/sprites.json').then(r => r.json()),
    fetch('/client-config.json').then(r => r.ok ? r.json() : {}).catch(() => ({})),
    fetch('/assets/stages.json').then(r => r.json()),
    fetch('/api/recap/browser').then(r => r.ok ? r.json() : {}).catch(() => ({})),
  ]);
  const audio = new ArenaAudio(data);
  const art = Object.fromEntries(await Promise.all(Object.entries(data.art).map(async ([key, url]) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return [key, image];
  })));
  const palettes = PlayerPalette.create(art.hero, art.actions);
  const renderer = new ArenaRenderer(canvas, data, art, palettes, { stages });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      renderer.clearFire();
      renderer.clearStep();
    }
  });
  function showPlayed(count) {
    const label = $('played-count');
    const value = $('played-value');
    if (!label || !value || !Number.isSafeInteger(count) || count < 1) return;
    value.textContent = count.toLocaleString(locale);
    label.hidden = false;
  }
  showPlayed(browser.playedCount);
  const corners = new CornerHUD(palettes);
  let info = {}, previousPhase, previousRound, lastCount, bannerUntil = 0;
  let markerUntil = 0;
  let warned = false;
  let defeated = false, defeatUntil = 0, resultKey = '', resultStarted = 0, winner = null;
  let flashTitle = '', flashLabel = '';
  const net = new ArenaNetwork({
    inviteOrigin: config.inviteOrigin,
    defaultGame: config.defaultGame,
    touchAssist: window.matchMedia('(pointer: coarse)').matches,
    onPlayed: showPlayed,
    onStatus(status) {
      if (status.phase === 'kicked') {
        showExit(true);
        return;
      }
      if (status.slot !== info.slot || status.phase !== 'online') renderer.clearStep();
      info = status;
      $('invite').disabled = !status.inviteUrl;
      $('leave').disabled = false;
      const messages = { connecting: 'Connecting…', reconnecting: 'Reconnecting…', offline: 'Retrying connection…', full: 'Arena full' };
      if (status.phase !== 'online') setText('mode', t(messages[status.phase] || ''));
      if (status.phase === 'full') {
        showResult(t('Arena full'), t('All six player slots are taken.'));
        $('new-game').hidden = Boolean(config.defaultGame);
        $('countdown').hidden = true;
        $('end-title').hidden = true;
      }
    },
    onEvent(event) {
      if (event.type === 'kids-enabled') setText('announce', t('Kids Mode enabled.'));
      audio.cue(event.type);
    },
    onFire: renderer.observeFire,
    onStep: renderer.observeStep,
    onName(name) {
      if (document.activeElement !== nameInput || !nameInput.value) nameInput.value = name;
    },
  });
  const nameInput = $('player-name');
  nameInput.value = net.profile.name;
  nameInput.addEventListener('change', () => { nameInput.value = net.setName(nameInput.value); });
  nameInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') nameInput.blur();
  });
  const controls = new ArenaControls(net);
  if ($('game-guide')) new GameGuide(data, art, palettes, stages, () => controls.clear());
  function setText(id, value) {
    if (labels[id] === value) return;
    labels[id] = value;
    $(id).textContent = value;
  }
  function showResult(title, description) {
    $('new-game').hidden = true;
    setText('announce', description ? title + ' ' + description : title);
  }
  function showOutcome(title, tone, winner = null) {
    const overlay = $('end-title');
    setText('end-title', title);
    overlay.dataset.tone = tone;
    // Place the words in the opposite half so the victory jump stays in view.
    overlay.classList.toggle('lower', Boolean(winner && winner.y < canvas.height / 2));
    overlay.hidden = false;
  }
  function flash(title, label, duration) {
    flashTitle = title;
    flashLabel = label;
    bannerUntil = performance.now() + duration;
  }
  function roundUi(game, me, queued, now) {
    if (previousRound !== net.round || (previousPhase !== 'countdown' && game.phase === 'countdown')) {
      previousPhase = undefined;
      previousRound = net.round;
      lastCount = null;
      defeated = false;
      defeatUntil = 0;
      resultKey = '';
      winner = null;
      bannerUntil = 0;
      warned = false;
      markerUntil = now + 1600;
      audio.stopRoundCue();
      renderer.clearStep();
      controls.clear();
      $('end-title').hidden = true;
    }
    if (game.phase === 'countdown') {
      if (previousPhase !== 'countdown') audio.cue('countdown-start');
      const count = Math.max(1, Math.ceil(game.startsAt - game.time - .00001));
      if (count !== lastCount) {
        audio.cue('countdown', count);
        lastCount = count;
      }
      flashTitle = String(count);
      flashLabel = t('Round starts in');
    } else if (game.phase === 'playing' && previousPhase === 'countdown') {
      audio.cue('start');
      flash(t('GO!'), '', 650);
      markerUntil = now + 1600;
    } else if (game.phase === 'practice' && previousPhase === 'countdown') {
      markerUntil = now + 1600;
    }
    const clock = $('round-clock');
    clock.classList.toggle('hurry', !!game.rush);
    if (game.rush) {
      setText('round-clock', t('HURRY UP!'));
    } else if (Number.isFinite(game.hurryAt)) {
      const remaining = game.phase === 'countdown' ? BomberSim.HURRY_AFTER : Math.max(0, Math.ceil(game.hurryAt - game.time));
      const seconds = String(remaining % 60).padStart(2, '0');
      setText('round-clock', String(Math.floor(remaining / 60)).padStart(2, '0') + ':' + seconds);
    } else {
      setText('round-clock', '--:--');
    }
    if (game.rush && !warned && !game.result && game.time < game.hurryAt + BomberSim.HURRY_WARNING) {
      warned = true;
      audio.cue('hurry');
      setText('announce', t('Hurry up! Falling blocks are closing the arena.'));
    }

    if (game.mode === 'versus' && game.phase === 'playing' && me && !me.life && !defeated) {
      defeated = true;
      controls.clear();
      audio.cue('lose');
      bannerUntil = 0;
      defeatUntil = now + 1650;
      showOutcome(t('YOU LOSE!'), 'loss');
      setText('announce', t('You lose! You are now watching the other players.'));
    }
    const showBanner = !game.result && (game.phase === 'countdown' || now < bannerUntil);
    $('countdown').toggleAttribute('hidden', !showBanner);
    const limits = $('round-caps');
    limits.hidden = game.phase !== 'countdown';
    if (showBanner) {
      setText('seconds', flashTitle);
      setText('banner-label', flashLabel);
      if (!limits.hidden) setText('round-caps', t('{capacity} bombs · {speed} speed · {range} flame', BomberSim.roundCaps(game)));
    }

    if (game.result) {
      const key = [net.round, game.result, game.winner, net.slot].join('/');
      if (key !== resultKey) {
        resultKey = key;
        resultStarted = now;
        controls.clear();
        winner = game.players.find(p => p.id === game.winner) || null;
        const color = game.winnerColor;
        const team = color ? t('{color} TEAM', { color: t(color).toLocaleUpperCase(locale) }) : null;
        const won = game.result === 'win' || (team ? me?.team === game.winnerTeam : game.winner === net.slot);
        const draw = game.result === 'draw';
        const winnerLabel = team || 'P' + game.winner;
        const observing = queued || info.spectating;
        const title = draw ? t('DRAW!') : observing ? t('{winner} WINS!', { winner: winnerLabel }) : t(won ? 'YOU WIN!' : 'YOU LOSE!');
        const description = game.mode === 'practice' ? ''
          : draw ? t('The last bombers went down together.')
          : team ? t('{team} is the last team standing.', { team })
          : winner ? t('P{slot} ({color}) is the last bomber standing.', { slot: winner.id, color: t(winner.color) })
          : t('The round has ended.');
        if (won && !winner) winner = me;
        if (observing || won || draw || !defeated) audio.cue(draw ? 'draw' : (observing || won) ? 'win' : 'lose');
        const practice = game.mode === 'practice';
        showOutcome(title, draw ? 'draw' : (won || observing) ? 'win' : 'loss', winner);
        showResult(title, practice ? description : description + ' ' + t('Next round starts shortly.'));
      }
    } else {
      resultKey = '';
      winner = null;
      if (now >= defeatUntil && !$('end-title').hidden) $('end-title').hidden = true;
      $('again').hidden = true;
    }
    previousPhase = game.phase;
  }
  function showBomberMarker(game, me, now) {
    const marker = $('your-bomber');
    const show = me?.life > 0 && !game.result && (game.phase === 'countdown' || now < markerUntil);
    if (marker.hidden === show) marker.hidden = !show;
    if (!show) return;
    const onLeft = me.x >= canvas.width / 2;
    marker.dataset.side = onLeft ? 'left' : 'right';
    marker.style.left = (100 * (me.x + (onLeft ? -16 : 16)) / canvas.width) + '%';
    marker.style.top = (100 * (me.y - 2) / canvas.height) + '%';
  }
  let previousHudWorld, previousHudInfo;
  function hud(game, me, queued) {
    // Player stats and ping change on server updates. Predicted actions below
    // still update the buttons and messages on the very next animation frame.
    const authoritative = net.latest.world;
    if (authoritative !== previousHudWorld || info !== previousHudInfo) {
      corners.update(authoritative, info);
      previousHudWorld = authoritative;
      previousHudInfo = info;
    }
    setText('stage-name', t(stages[game.stage]?.name || 'Normal Zone'));
    audio.setStage(game.stage);
    const practice = game.mode === 'practice';
    const watching = game.phase === 'playing' && me?.life === 0;
    const online = info.phase === 'online';
    if (online) setText('mode', t(queued ? 'Watching · Next round' : info.spectating || watching ? 'Spectating' : ''));
    $('kids-indicator')?.toggleAttribute('hidden', !online || !me?.kidsMode);
    const active = online && me && me.life > 0 && me.stun <= game.time && !game.result && game.phase !== 'countdown';
    $('drop').setAttribute('aria-disabled', String(!active));
    $('punch-action').setAttribute('aria-disabled', String(!active || !me?.punch));
    $('reset').toggleAttribute('hidden', !(practice && me));
    $('reset').disabled = !online || Boolean(game.result);
    $('again').toggleAttribute('hidden', !(online && practice && me && game.result && performance.now() - resultStarted >= 650));
    $('take-seat').toggleAttribute('hidden', !(online && info.spectating));
    nameInput.disabled = Boolean(info.spectating);
    $('again').toggleAttribute('disabled', !online);
    const plantLabel = me && BomberSim.throwCandidate(game, me) ? 'Throw bomb' : 'Plant bomb';
    if (labels.plant !== plantLabel) {
      labels.plant = plantLabel;
      $('drop').setAttribute('aria-label', t(plantLabel));
    }
  }

  function showExit(reset = false) {
    const exit = new URL('/left.html', location.href);
    exit.searchParams.set('g', net.game);
    if (reset) exit.searchParams.set('reset', '1');
    location.replace(exit);
  }
  let leaving = false;
  $('leave').onclick = async () => {
    if (leaving) return;
    leaving = true;
    $('leave').disabled = true;
    controls.clear();
    const token = await net.requestRecap();
    try {
      if (token) sessionStorage.setItem('normal-zone-recap', token);
      else sessionStorage.removeItem('normal-zone-recap');
    } catch { /* Leaving still works when storage is unavailable. */ }
    net.leave();
    showExit();
  };
  $('reset').onclick = $('again').onclick = () => { controls.clear(); net.restart(); canvas.focus({preventScroll:true}); };
  $('take-seat').onclick = () => { controls.clear(); net.takeSeat(); canvas.focus({preventScroll:true}); };
  const fullscreen = $('fullscreen');
  if (fullscreen && window.matchMedia('(pointer: coarse)').matches && document.fullscreenEnabled) {
    fullscreen.hidden = false;
    fullscreen.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        setText('announce', t('Fullscreen is unavailable in this browser.'));
      }
    };
    document.addEventListener('fullscreenchange', () => {
      const active = Boolean(document.fullscreenElement);
      const label = t(active ? 'Exit fullscreen' : 'Enter fullscreen');
      fullscreen.setAttribute('aria-pressed', String(active));
      fullscreen.setAttribute('aria-label', label);
      fullscreen.title = label;
    });
  }
  let copyTimer;
  const invite = $('invite');
  invite.onclick = async () => {
    const url = net.inviteUrl;
    controls.clear();
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Bomberman Online', url });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      invite.dataset.copied = '';
      invite.title = t('Link copied!');
      setText('announce', t('Invite link copied.'));
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        delete invite.dataset.copied;
        invite.title = t('Invite friend');
      }, 1800);
    } catch {
      $('invite-url').value = url;
      if (!$('invite-fallback').open) $('invite-fallback').showModal();
      $('invite-url').select();
    }
  };

  net.connect();
  function frame(now) {
    const game = net.frame();
    if (game && info.phase !== 'full') {
      const me = game.players.find(p => p.id === net.slot);
      const queued = game.waiting?.some(p => p.id === net.slot) || false;
      roundUi(game, me, queued, now);
      hud(game, me, queued);
      renderer.draw(game, winner, game.result ? (now - resultStarted) / 1000 : 0);
      renderer.drawNames(game);
      showBomberMarker(game, me, now);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})().catch(error => {
  const message = 'Could not load arena. Refresh to try again.';
  document.getElementById('mode').textContent = window.ArenaI18n?.t(message) ?? message;
  console.error(error);
});
