'use strict';

(async function start() {
  const elements = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
  const $ = id => elements[id];
  const labels = Object.create(null);
  const canvas = $('arena');
  const [data, config, stages] = await Promise.all([
    fetch('/assets/sprites.json').then(r => r.json()),
    fetch('/client-config.json').then(r => r.ok ? r.json() : {}).catch(() => ({})),
    fetch('/assets/stages.json').then(r => r.json()),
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
    if (document.hidden) renderer.clearFire();
  });
  const corners = new CornerHUD(palettes);
  let info = {}, previousPhase, previousRound, lastCount, bannerUntil = 0;
  let markerUntil = 0;
  let warned = false;
  let defeated = false, defeatUntil = 0, resultKey = '', resultStarted = 0, winner = null;
  let flashTitle = '', flashLabel = '';
  $('invite').hidden = Boolean(config.defaultGame);
  const net = new ArenaNetwork({
    inviteOrigin: config.inviteOrigin,
    defaultGame: config.defaultGame,
    onStatus(status) {
      if (status.phase === 'kicked') {
        showExit(true);
        return;
      }
      info = status;
      $('invite').disabled = !status.inviteUrl;
      $('leave').disabled = false;
      const messages = { connecting: 'Connecting…', reconnecting: 'Reconnecting…', offline: 'Retrying connection…', full: 'Arena full' };
      setText('connection', status.phase === 'online' ? '' : messages[status.phase]);
      if (status.phase === 'full') {
        showResult('Arena full', 'All six player slots are taken.', false);
        $('new-game').hidden = Boolean(config.defaultGame);
        $('countdown').hidden = true;
        $('round-clock').hidden = true;
        $('end-title').hidden = true;
        setText('mode', 'Arena full');
      }
    },
    onEvent(event) { audio.cue(event.type); },
    onFire: renderer.observeFire
  });
  const nameInput = $('player-name');
  nameInput.value = net.profile.name;
  nameInput.addEventListener('change', () => { nameInput.value = net.setName(nameInput.value); });
  nameInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') nameInput.blur();
  });
  const controls = new ArenaControls(net);
  function setText(id, value) {
    if (labels[id] === value) return;
    labels[id] = value;
    $(id).textContent = value;
  }
  function showResult(title, description, rematch) {
    $('again').hidden = !rematch;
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
      controls.clear();
      $('end-title').hidden = true;
    }
    if (game.phase === 'countdown') {
      const count = Math.max(1, Math.ceil(game.startsAt - game.time - .00001));
      if (count !== lastCount) {
        audio.cue('countdown', count);
        lastCount = count;
      }
      flashTitle = String(count);
      flashLabel = 'Round starts in';
    } else if (game.phase === 'playing' && previousPhase === 'countdown') {
      audio.cue('start');
      flash('GO!', '', 650);
      markerUntil = now + 1600;
    } else if (game.phase === 'practice' && previousPhase === 'countdown') {
      markerUntil = now + 1600;
    }
    const clock = $('round-clock');
    clock.toggleAttribute('hidden', !!game.result || !Number.isFinite(game.hurryAt));
    clock.classList.toggle('hurry', !!game.rush);
    if (game.rush) {
      setText('round-clock', 'HURRY UP!');
    } else if (!clock.hidden) {
      const remaining = game.phase === 'countdown' ? BomberSim.HURRY_AFTER : Math.max(0, Math.ceil(game.hurryAt - game.time));
      const seconds = String(remaining % 60).padStart(2, '0');
      setText('round-clock', String(Math.floor(remaining / 60)).padStart(2, '0') + ':' + seconds);
    }
    if (game.rush && !warned && !game.result && game.time < game.hurryAt + BomberSim.HURRY_WARNING) {
      warned = true;
      audio.cue('hurry');
      setText('announce', 'Hurry up! Falling blocks are closing the arena.');
    }

    if (game.mode === 'versus' && game.phase === 'playing' && me && !me.life && !defeated) {
      defeated = true;
      controls.clear();
      audio.cue('lose');
      bannerUntil = 0;
      defeatUntil = now + 1650;
      showOutcome('YOU LOSE!', 'loss');
      setText('announce', 'You lose! You are now watching the other players.');
    }
    const showBanner = !game.result && (game.phase === 'countdown' || now < bannerUntil);
    $('countdown').toggleAttribute('hidden', !showBanner);
    if (showBanner) {
      setText('seconds', flashTitle);
      setText('banner-label', flashLabel);
    }

    if (game.result) {
      const key = [net.round, game.result, game.winner, net.slot].join('/');
      if (key !== resultKey) {
        resultKey = key;
        resultStarted = now;
        controls.clear();
        winner = game.players.find(p => p.id === game.winner) || null;
        const color = game.winnerColor;
        const team = color ? color[0].toUpperCase() + color.slice(1) : null;
        const won = game.result === 'win' || (team ? me?.team === game.winnerTeam : game.winner === net.slot);
        const draw = game.result === 'draw';
        const winnerLabel = team ? team.toUpperCase() + ' TEAM' : 'P' + game.winner;
        const title = draw ? 'DRAW!' : queued ? winnerLabel + ' WINS!' : won ? 'YOU WIN!' : 'YOU LOSE!';
        const description = game.mode === 'practice' ? ''
          : draw ? 'The last bombers went down together.'
          : team ? team + ' team is the last team standing.'
          : winner ? 'P' + winner.id + ' (' + winner.color + ') is the last bomber standing.' : 'The round has ended.';
        if (won && !winner) winner = me;
        if (queued || won || draw || !defeated) audio.cue(draw ? 'draw' : (queued || won) ? 'win' : 'lose');
        const practice = game.mode === 'practice';
        showOutcome(title, draw ? 'draw' : (won || queued) ? 'win' : 'loss', winner);
        showResult(title, description + (practice ? '' : ' Next round starts shortly.'), practice);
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
    const show = me?.life > 0 && !game.result && now < markerUntil;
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
    setText('stage-name', stages[game.stage]?.name || 'Normal Zone');
    const practice = game.mode === 'practice';
    const watching = game.phase === 'playing' && me?.life === 0;
    setText('mode', queued ? 'Watching · Next round' : practice ? 'Solo practice' : watching ? 'Spectating' : game.teamMode ? 'Teams of two' : 'Last bomber standing');
    const online = info.phase === 'online';
    const active = online && me && me.life > 0 && me.stun <= game.time && !game.result && game.phase !== 'countdown';
    $('drop').setAttribute('aria-disabled', String(!active));
    $('punch-action').setAttribute('aria-disabled', String(!active || !me?.punch));
    $('reset').toggleAttribute('hidden', !(online && practice && !game.result));
    $('again').toggleAttribute('disabled', !online);
    const plantLabel = me && BomberSim.throwCandidate(game, me) ? 'Throw bomb' : 'Plant bomb';
    if (labels.plant !== plantLabel) {
      labels.plant = plantLabel;
      $('drop').setAttribute('aria-label', plantLabel);
    }
  }

  function showExit(reset = false) {
    const exit = new URL('/left.html', location.href);
    exit.searchParams.set('g', net.game);
    if (reset) exit.searchParams.set('reset', '1');
    location.replace(exit);
  }
  $('leave').onclick = () => {
    net.leave();
    showExit();
  };
  $('reset').onclick = $('again').onclick = () => { controls.clear(); net.restart(); canvas.focus({preventScroll:true}); };
  const fullscreen = $('fullscreen');
  if (fullscreen && window.matchMedia('(pointer: coarse)').matches && document.fullscreenEnabled) {
    fullscreen.hidden = false;
    fullscreen.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        setText('announce', 'Fullscreen is unavailable in this browser.');
      }
    };
    document.addEventListener('fullscreenchange', () => {
      const active = Boolean(document.fullscreenElement);
      const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
      fullscreen.setAttribute('aria-pressed', String(active));
      fullscreen.setAttribute('aria-label', label);
      fullscreen.title = label;
    });
  }
  let copyTimer;
  $('invite').onclick = async () => {
    try {
      await navigator.clipboard.writeText(net.inviteUrl);
      setText('invite', 'Link copied!');
      setText('announce', 'Invite link copied.');
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => setText('invite', 'Copy invite link'), 1800);
      canvas.focus({preventScroll:true});
    } catch {
      $('invite-fallback').hidden = false;
      $('invite-url').value = net.inviteUrl;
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
      showBomberMarker(game, me, now);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})().catch(error => {
  document.getElementById('mode').textContent = 'Could not load arena. Refresh to try again.';
  console.error(error);
});
