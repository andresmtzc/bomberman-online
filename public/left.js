'use strict';

(async function showRecap() {
  const { t, locale } = ArenaI18n;
  const $ = id => document.getElementById(id);
  const link = new URL('/', location.href);
  const query = new URLSearchParams(location.search);
  const shared = /^\/r\/([a-f0-9]{48})$/.exec(location.pathname)?.[1];
  const sharedClip = shared && /^[1-9]\d*$/.test(query.get('clip') || '') ? Number(query.get('clip')) - 1 : 0;
  const sharedStart = shared && /^[1-9]\d*$/.test(query.get('t') || '') ? Number(query.get('t')) : 0;
  const sharedMoment = shared && /^\d+$/.test(query.get('m') || '') ? Number(query.get('m')) : null;
  const game = query.get('g');
  if (!shared && /^[a-f0-9]{32}$/.test(game || '')) link.searchParams.set('g', game);
  $('rejoin').href = link.href;
  if (shared) {
    $('exit-title').textContent = t('Session replay');
    $('rejoin').textContent = t('Play now');
    $('rejoin').classList.add('play-now');
  } else if (query.get('reset') === '1') {
    $('exit-title').textContent = t('The game was reset');
    return;
  }

  let token;
  try { if (!shared) token = sessionStorage.getItem('normal-zone-recap'); } catch { /* The rejoin link is still available. */ }
  const status = $('recap-status');
  const showStatus = message => {
    status.textContent = t(message);
    status.hidden = !message;
  };
  const get = async (url, recapToken) => {
    const headers = recapToken ? { Authorization: 'Bearer ' + recapToken } : {};
    const response = await fetch(url, { headers, cache: 'no-store' });
    if (!response.ok) throw new Error('Recap unavailable');
    return response.json();
  };
  showStatus('Loading session recap…');
  const currentEndpoint = shared ? '/api/recap/shared/' + shared : '/api/recap';
  const [current, history] = await Promise.all([
    shared || token ? get(currentEndpoint, token).catch(() => null) : null,
    shared ? [] : get('/api/recap/history').then(result => result.sessions).catch(() => []),
  ]);
  if (!current && !history.length) {
    showStatus(shared || token ? 'This session recap is no longer available.' : '');
    return;
  }
  if (!shared) $('exit-title').textContent = t('Session recap');
  showStatus('');

  const [sprites, stages] = await Promise.all(['/assets/sprites.json', '/assets/stages.json']
    .map(url => fetch(url).then(response => response.json())));
  const art = Object.fromEntries(await Promise.all(Object.entries(sprites.art).map(async ([key, url]) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return [key, image];
  })));
  const palettes = PlayerPalette.create(art.hero, art.actions);
  const table = $('standings');
  function showStandings(standings) {
    table.replaceChildren();
    for (const { rank, name, color, wins } of standings) {
      const row = table.insertRow();
      row.insertCell().textContent = rank;
      const player = row.insertCell();
      const label = document.createElement('span');
      label.className = 'recap-player';
      const portrait = document.createElement('canvas');
      portrait.className = 'recap-portrait';
      portrait.setAttribute('aria-hidden', 'true');
      const playerName = document.createElement('span');
      playerName.className = 'recap-name';
      playerName.textContent = name;
      label.append(portrait, playerName);
      player.append(label);
      row.insertCell().textContent = wins;
      PlayerPalette.drawPortrait(portrait, (palettes[color] || palettes.white).hero, false);
    }
  }

  const reel = $('reel');
  $('recap').hidden = false;
  const renderer = new ArenaRenderer($('replay-arena'), sprites, art, palettes, { stages });
  const audio = new ArenaAudio(sprites, { active: false });
  const enableAudio = $('enable-replay-audio');
  if (!audio.interacted && (audio.enabled || audio.musicEnabled)) {
    enableAudio.hidden = false;
    const hideEnableAudio = () => {
      if (!audio.interacted) return;
      enableAudio.hidden = true;
      document.removeEventListener('click', hideEnableAudio, true);
      document.removeEventListener('keydown', hideEnableAudio, true);
    };
    document.addEventListener('click', hideEnableAudio, true);
    document.addEventListener('keydown', hideEnableAudio, true);
  }
  const previous = $('clip-previous'), play = $('clip-play'), next = $('clip-next');
  const caption = $('clip-name');
  const highlights = $('replay-highlights');
  const highlightButtons = $('highlight-buttons');
  const sessionPicker = $('recap-session');
  const sessionControls = $('session-controls');
  const older = $('session-older'), newer = $('session-newer');
  const shareButton = $('share-replay');
  const gifButton = $('export-gif'), gifStatus = $('gif-status');
  const playbackRate = 1.25;
  const cutFade = .025;
  const maxSoundLag = 150;
  let index = 0, selection = 0, preloaded, timeline, elapsed = 0, resumedAt = null, animation, nextSound = 0;
  let previousSegment, finishCaption, highlightCaption, recap, replayPath, replayToken, sessionSelection = 0;
  let displayedOffset = 0, selectedReplay, gifBusy = false;
  const chapterButtons = new Map();
  let chosenChapter = null, markedChapter = null, fromHighlight = false;

  const dateLabel = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (current) sessionPicker.add(new Option(current.completedAt ? dateLabel.format(new Date(current.completedAt)) : t('This session'), 'current'));
  for (const session of history) {
    if (session.id === current?.id) continue;
    const option = new Option(dateLabel.format(new Date(session.completedAt)), session.id);
    option.title = session.id;
    sessionPicker.add(option);
  }
  sessionControls.hidden = Boolean(shared);
  older.hidden = newer.hidden = sessionPicker.options.length < 2;

  function playbackOffset(now) {
    return Math.min(timeline.duration, elapsed + Math.max(0, now - resumedAt) * playbackRate);
  }

  function setPlaying(active) {
    cancelAnimationFrame(animation);
    const now = performance.now();
    if (resumedAt !== null) elapsed = playbackOffset(now);
    resumedAt = active ? now : null;
    audio.setActive(active);
    play.textContent = t(active && !fromHighlight ? 'Pause' : 'Play all');
    if (active) animation = requestAnimationFrame(frame);
  }

  function paint(offset) {
    displayedOffset = offset;
    const { world, celebration, segmentStart, highlight } = timeline.frameAt(offset);
    if (previousSegment !== segmentStart) {
      if (previousSegment !== undefined) audio.stopEffects(cutFade);
      previousSegment = segmentStart;
    }
    if (chosenChapter && (offset >= chosenChapter.end || (!chosenChapter.finish && world.result))) chosenChapter = null;
    const chapter = chosenChapter?.group ?? chosenChapter ??
      timeline.chapters.findLast(chapter => chapter.start <= offset && offset <= chapter.end);
    if (markedChapter !== chapter) {
      chapterButtons.get(markedChapter)?.setAttribute('aria-pressed', 'false');
      chapterButtons.get(chapter)?.setAttribute('aria-pressed', 'true');
      markedChapter = chapter;
    }
    const label = (chapter ? !chapter.finish : highlight) ? highlightCaption : finishCaption;
    if (caption.textContent !== label) caption.textContent = label;
    const winner = world.result ? world.players.find(player => player.id === world.winner) : null;
    renderer.draw(world, winner, celebration);
    renderer.drawNames(world);
    return segmentStart;
  }

  function frame(now) {
    const offset = playbackOffset(now);
    const segmentStart = paint(offset);
    const oldestAudible = Math.max(segmentStart, offset - maxSoundLag);
    while (timeline.soundCues[nextSound]?.offset <= offset) {
      const cue = timeline.soundCues[nextSound++];
      if (cue.offset >= oldestAudible) audio.cue(cue.type);
    }
    if (offset < timeline.duration) animation = requestAnimationFrame(frame);
    else if (recap.clips.length === 1) playChapter(null);
    else select((index + 1) % recap.clips.length, { automatic: true });
  }

  function resetGifControl() {
    gifButton.disabled = true;
    gifButton.textContent = gifBusy ? t('Making GIF…') : 'GIF';
    gifStatus.textContent = '';
  }

  function seek(start) {
    cancelAnimationFrame(animation);
    resumedAt = null;
    if (previousSegment !== undefined) audio.stopEffects(cutFade);
    elapsed = start;
    nextSound = timeline.soundCues.findIndex(cue => cue.offset >= start);
    if (nextSound < 0) nextSound = timeline.soundCues.length;
    previousSegment = undefined;
    paint(start);
  }

  function playChapter(chapter) {
    ++selection;
    resetGifControl();
    gifButton.disabled = gifBusy;
    chosenChapter = chapter;
    fromHighlight = chapter !== null;
    seek(chapter?.start ?? 0);
    setPlaying(true);
  }

  function showHighlights() {
    markedChapter = null;
    chapterButtons.clear();
    highlightButtons.replaceChildren();
    const chapters = timeline?.chapters || [];
    highlights.hidden = chapters.length < 2;
    if (highlights.hidden) return;
    chapters.forEach((chapter, index) => {
      const button = document.createElement('button');
      const letter = String.fromCharCode(65 + index % 26).repeat(1 + Math.floor(index / 26));
      const label = chapter.finish ? t('Finish') : t('Highlight {letter}', { letter });
      button.type = 'button';
      button.textContent = chapter.finish ? label : letter;
      button.title = label;
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => playChapter(chapter);
      chapterButtons.set(chapter, button);
      highlightButtons.append(button);
    });
  }

  async function select(target, { start = 0, moment = null, automatic = false } = {}) {
    const attempt = ++selection;
    const clipPath = replayPath + target;
    const token = replayToken;
    cancelAnimationFrame(animation);
    if (automatic) audio.stopEffects(cutFade);
    else audio.setActive(false);
    resumedAt = null;
    elapsed = 0;
    nextSound = 0;
    previousSegment = undefined;
    timeline = selectedReplay = null;
    chosenChapter = null;
    fromHighlight = false;
    showHighlights();
    resetGifControl();
    index = target;
    const clip = recap.clips[index];
    previous.disabled = index === 0;
    next.disabled = index + 1 >= recap.clips.length;
    play.disabled = true;
    const stage = t(clip.stageName);
    finishCaption = stage + ' · ' + clip.winners.map(winner => winner.name).join(' & ') +
      (clip.unranked ? ' · ' + t('Kids Mode') : '');
    highlightCaption = stage + ' · ' + t('Heart loss');
    caption.textContent = finishCaption;
    $('clip-index').textContent = t('Match {number} / {total}', { number: index + 1, total: recap.clips.length });
    try {
      const cached = preloaded?.index === target && await preloaded.data;
      if (attempt !== selection) return;
      const replay = cached || await get(clipPath, token);
      if (attempt !== selection) return;
      selectedReplay = replay;
      timeline = ReplayTimeline.createTimeline(replay);
      audio.setStage(replay.stage);
      chosenChapter = timeline.chapterForLink(start, moment);
      fromHighlight = chosenChapter !== null;
      showHighlights();
      seek(timeline.validStarts.has(start) ? start : 0);
      play.disabled = false;
      gifButton.disabled = gifBusy;
      setPlaying(true);
      const following = (target + 1) % recap.clips.length;
      preloaded = following !== target
        ? { index: following, data: get(replayPath + following, token).catch(() => null) } : null;
    } catch {
      if (attempt === selection) {
        audio.setActive(false);
        caption.textContent = t('This replay is unavailable.');
      }
    }
  }

  async function selectSession(id) {
    const attempt = ++sessionSelection;
    ++selection;
    cancelAnimationFrame(animation);
    audio.setActive(false);
    resumedAt = null;
    timeline = preloaded = selectedReplay = null;
    chosenChapter = null;
    fromHighlight = false;
    showHighlights();
    resetGifControl();
    previous.disabled = play.disabled = next.disabled = true;
    older.disabled = sessionPicker.selectedIndex >= sessionPicker.options.length - 1;
    newer.disabled = sessionPicker.selectedIndex <= 0;
    shareButton.hidden = true;
    showStatus('');
    const endpoint = id === 'current' ? currentEndpoint : '/api/recap/history/' + encodeURIComponent(id);
    try {
      const selected = id === 'current' ? current : await get(endpoint);
      if (attempt !== sessionSelection) return;
      recap = selected;
      replayPath = endpoint + '/replays/';
      replayToken = id === 'current' ? token : undefined;
      showStandings(recap.standings);
      reel.hidden = !recap.clips.length;
      if (reel.hidden) $('session-fallback').append(sessionControls);
      else $('clip-index').before(sessionControls);
      shareButton.hidden = Boolean(shared || !recap.id || !recap.clips.length);
      if (recap.clips.length) {
        if (sharedClip < recap.clips.length) select(sharedClip, { start: sharedStart, moment: sharedMoment });
        else select(0);
      } else showStatus('This session has no saved win clips.');
    } catch {
      if (attempt === sessionSelection) showStatus('This session recap is unavailable.');
    }
  }

  sessionPicker.onchange = () => selectSession(sessionPicker.value);
  older.onclick = () => { sessionPicker.selectedIndex++; selectSession(sessionPicker.value); };
  newer.onclick = () => { sessionPicker.selectedIndex--; selectSession(sessionPicker.value); };
  const shareDialog = $('share-dialog'), shareUrl = $('share-url'), shareCopy = $('share-copy'), shareSend = $('share-send');
  const shareStatus = $('share-status');
  shareSend.hidden = typeof navigator.share !== 'function';
  shareButton.onclick = async () => {
    const clipToShare = index + 1;
    const chapter = chosenChapter ?? (fromHighlight ? markedChapter : null);
    const startToShare = chapter?.start ?? timeline?.shareStart(displayedOffset) ?? 0;
    const chapterToShare = chapter?.at;
    shareUrl.hidden = true;
    shareCopy.disabled = shareSend.disabled = true;
    shareStatus.textContent = t('Creating link…');
    shareDialog.showModal();
    try {
      const response = await fetch('/api/recap/history/' + encodeURIComponent(recap.id) + '/share', { method: 'POST' });
      if (!response.ok) throw new Error('Link unavailable');
      const url = new URL((await response.json()).path, location.origin);
      url.searchParams.set('clip', String(clipToShare));
      if (startToShare > 0) url.searchParams.set('t', String(startToShare));
      if (chapterToShare !== undefined) url.searchParams.set('m', String(chapterToShare));
      shareUrl.value = url.href;
      shareUrl.hidden = false;
      shareCopy.disabled = shareSend.disabled = false;
      shareStatus.textContent = '';
    } catch { shareStatus.textContent = t('The replay link could not be created.'); }
  };
  shareCopy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl.value);
      shareStatus.textContent = t('Link copied.');
    } catch {
      shareUrl.focus();
      shareUrl.select();
      shareStatus.textContent = t('Copy the selected link.');
    }
  };
  shareSend.onclick = async () => {
    try { await navigator.share({ title: t('Bomberman Online replay'), url: shareUrl.value }); }
    catch (error) { if (error.name !== 'AbortError') shareStatus.textContent = t('Use Copy link to share this replay.'); }
  };
  gifButton.onclick = async () => {
    if (!selectedReplay || gifBusy) return;
    const attempt = selection;
    const offset = displayedOffset;
    const chapterAt = (chosenChapter ?? (fromHighlight ? markedChapter : null))?.at;
    const capture = ReplayTimeline.createTimeline(selectedReplay);
    const name = 'bomberman-' + selectedReplay.stage + '-round-' + recap.clips[index].round + '.gif';
    gifBusy = true;
    gifButton.disabled = true;
    gifButton.textContent = t('Making GIF…');
    gifStatus.textContent = t('Making a cropped GIF of this moment.');
    try {
      const blob = await ReplayGif.create(capture, offset, playbackRate, sprites, art, palettes, stages, chapterAt);
      const url = URL.createObjectURL(blob);
      const download = document.createElement('a');
      download.hidden = true;
      download.href = url;
      download.download = name;
      document.body.append(download);
      download.click();
      download.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (attempt === selection) gifStatus.textContent = t('GIF download started.');
    } catch {
      if (attempt === selection) gifStatus.textContent = t('GIF export failed. Try again.');
    } finally {
      gifBusy = false;
      gifButton.disabled = !timeline;
      gifButton.textContent = 'GIF';
    }
  };
  previous.onclick = () => select(index - 1);
  next.onclick = () => select(index + 1);
  enableAudio.onclick = () => {
    if (!timeline || resumedAt !== null) return;
    if (elapsed >= timeline.duration) select(index);
    else setPlaying(true);
  };
  play.onclick = () => {
    if (fromHighlight) playChapter(null);
    else setPlaying(resumedAt === null);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && resumedAt !== null) setPlaying(false);
  });
  selectSession(sessionPicker.value);
})().catch(() => {
  const status = document.getElementById('recap-status');
  status.hidden = false;
  const message = 'Replay playback is unavailable.';
  status.textContent = window.ArenaI18n?.t(message) ?? message;
});
