'use strict';

(() => {
  const { t, locale } = ArenaI18n;
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const stats = [
    { id: 'life', name: 'Hearts', icon: 3 },
    { id: 'capacity', name: 'Bomb capacity', icon: 1 },
    { id: 'range', name: 'Flame range', icon: 0 },
    { id: 'speed', name: 'Movement speed', icon: 2 }
  ];
  const abilities = [['kick', 'Bomb kick'], ['punch', 'Punch'], ['glove', 'Power glove']];

  function element(tag, className, parent) {
    const node = document.createElement(tag);
    node.className = className;
    parent.append(node);
    return node;
  }

  function describe(node, description) {
    node.title = description;
    node.setAttribute('aria-label', description);
  }

  class Corner {
    constructor(row, id, palettes) {
      this.id = id;
      this.palettes = palettes;
      this.panel = element('section', 'corner-player', row);
      this.panel.dataset.slot = id;
      this.panel.hidden = true;
      const front = element('div', 'corner-front', this.panel);
      this.portrait = element('canvas', 'corner-portrait', front);
      this.portrait.setAttribute('aria-hidden', 'true');
      this.queueLabel = element('span', 'corner-queue-label', front);
      this.queueLabel.textContent = t('Next round');
      this.loadout = element('div', 'corner-loadout', front);
      const counters = element('div', 'corner-stats', this.loadout);
      this.counters = {};
      for (const stat of stats) {
        const cell = element('span', 'corner-stat', counters);
        cell.setAttribute('role', 'img');
        const icon = element('i', 'corner-item', cell);
        icon.style.setProperty('--item-index', stat.icon);
        const value = element('b', 'corner-value', cell);
        this.counters[stat.id] = { cell, value };
      }
      const equipment = element('div', 'corner-tools', this.loadout);
      this.icons = {};
      for (const [ability] of abilities) {
        const icon = element('span', 'corner-tool corner-' + ability, equipment);
        icon.setAttribute('role', 'img');
        this.icons[ability] = icon;
      }
      const identity = element('div', 'corner-identity', front);
      this.name = element('strong', 'corner-name', identity);
      this.connection = element('span', 'corner-connection', identity);
      const scoreRow = element('div', 'corner-score-row', this.panel);
      this.playerName = element('span', 'corner-player-name', scoreRow);
      this.phone = element('i', 'corner-phone', this.playerName);
      this.phone.hidden = true;
      this.nameText = document.createTextNode('');
      this.playerName.append(this.nameText);
      this.survival = element('span', 'corner-score', scoreRow);
      this.announcement = element('span', 'corner-sr', this.panel);
      this.announcement.setAttribute('role', 'status');
      this.announcement.setAttribute('aria-live', 'polite');
    }

    update(player, info, waiting, ally) {
      if (!player) {
        if (!this.panel.hidden) this.panel.hidden = true;
        this.previous = null;
        return;
      }
      const own = info?.slot === this.id;
      const connected = info?.phase === 'online' && info.connectedSlots.includes(this.id);
      const ping = connected ? info.pings?.[this.id] : null;
      const knockedOut = !waiting && !player.life;
      const state = {
        own, waiting, ally, knockedOut, color: player.color,
        life: player.kidsMode && player.life > 0 ? Infinity : player.life,
        capacity: player.capacity, range: player.range, speed: player.speed,
        kick: !!player.kick, punch: !!player.punch, glove: !!player.glove,
        connected, ping, playerName: player.name || '', touch: !!player.touchAssist, survival: player.survival ?? null
      };
      const prev = this.previous;
      this.previous = state;
      const notices = [];
      if (this.panel.hidden) this.panel.hidden = false;
      if (!prev || prev.waiting !== waiting) {
        this.loadout.hidden = waiting;
        this.queueLabel.hidden = !waiting;
        if (waiting) notices.push(t('Watching until next round'));
        else if (prev?.waiting) notices.push(t('Entered the round'));
      }
      if (!prev || prev.own !== own || prev.ally !== ally || prev.color !== state.color) {
        const color = t(player.color);
        this.panel.classList.toggle('corner-own', own);
        this.name.textContent = own ? t('YOU') : ally ? t('ALLY') : 'P' + this.id;
        const identity = [t('Player {slot}, {color}', { slot: this.id, color }),
          own ? t('you') : ally ? t('teammate') : ''].filter(Boolean).join(', ');
        this.name.title = identity;
        this.panel.setAttribute('aria-label', identity);
      }
      if (!prev || prev.color !== state.color || prev.knockedOut !== knockedOut) {
        const palette = this.palettes[player.color] || this.palettes.white;
        window.PlayerPalette.drawPortrait(this.portrait, palette.hero, knockedOut);
      }
      if (!prev || prev.playerName !== state.playerName || prev.touch !== state.touch) {
        const name = state.playerName || 'P' + this.id;
        this.phone.hidden = !state.touch;
        this.nameText.data = name;
        describe(this.playerName, state.touch ? name + ' · ' + t('Touch controls') : name);
      }
      if (!prev || prev.survival !== state.survival) {
        const value = state.survival === null ? '—' : percent.format(state.survival / 100);
        this.survival.textContent = value;
        describe(this.survival, state.survival === null ? t('Survival average appears after 10 completed multiplayer rounds.')
          : t('{value} of opponents outlasted over the last 10 rounds', { value }));
      }
      if (!prev || prev.life !== state.life || prev.connected !== connected || prev.ping !== ping || prev.waiting !== waiting) {
        const reading = ping == null ? '—' : ping > 999 ? '999+' : ping + 'ms';
        const label = connected ? (ping == null ? t('Measuring ping') : t('{value} milliseconds round-trip', { value: ping })) : t('Reconnecting');
        this.connection.textContent = connected ? reading : 'OFF';
        this.connection.classList.toggle('corner-offline', !connected);
        this.panel.classList.toggle('corner-ko', knockedOut);
        describe(this.connection, [knockedOut && t('Knocked out'), label].filter(Boolean).join(', '));
        if (prev && prev.connected !== connected) notices.push(t(connected ? 'Reconnected' : 'Reconnecting'));
      }
      for (const { id, name } of stats) {
        if (waiting || (prev && !prev.waiting && prev[id] === state[id])) continue;
        const { cell, value } = this.counters[id];
        const unlimited = state[id] === Infinity;
        value.textContent = unlimited ? '∞' : state[id];
        const description = unlimited ? t('Unlimited hearts') : t(name) + ' ' + state[id];
        describe(cell, description);
        if (prev && own) notices.push(description);
      }
      for (const [id, name] of abilities) {
        if (waiting || (prev && !prev.waiting && prev[id] === state[id])) continue;
        this.icons[id].classList.toggle('corner-locked', !state[id]);
        const description = t(state[id] ? '{ability} unlocked' : '{ability} locked', { ability: t(name) });
        describe(this.icons[id], description);
        if (prev && own && state[id]) notices.push(description);
      }
      if (notices.length) this.announcement.textContent = t('{color} bomber', { color: t(player.color) }) + '. ' + notices.join('. ');
      else if (!prev) this.announcement.textContent = '';
    }
  }

  class CornerHUD {
    constructor(palettes) {
      this.panels = [];
      this.rows = ['corners-north', 'corners-south', 'corners-middle'].map(id => document.getElementById(id));
      this.positions = [null, [0, 1], [1, 2], [0, 2], [1, 1], [2, 1], [2, 2]];
      const board = this.rows[0].parentElement;
      this.emptySlots = [];
      for (const slot of BomberSim.SLOTS) {
        const [row, column] = this.positions[slot];
        const panel = this.panels[slot] = new Corner(this.rows[row], slot, palettes);
        panel.panel.dataset.side = column === 2 ? 'right' : 'left';
        panel.corner = slot;
        const empty = this.emptySlots[slot] = element('span', 'corner-empty', board);
        empty.dataset.corner = slot;
        empty.textContent = t('Waiting for player');
        empty.dataset.open = t('OPEN');
        empty.setAttribute('aria-hidden', 'true');
      }
      for (const row of this.rows.slice(1)) row.hidden = true;
    }

    update(game, info) {
      const players = game?.players || [];
      const waitingPlayers = game?.waiting || [];
      const occupiedCorners = new Set();
      const team = game?.teamMode ? players.find(player => player.id === info?.slot)?.team : null;
      for (const slot of BomberSim.SLOTS) {
        const player = players.find(entry => entry.id === slot);
        const waiting = waitingPlayers.find(entry => entry.id === slot);
        const standing = player || waiting;
        const panel = this.panels[slot];
        const corner = standing?.corner ?? slot;
        if (standing) occupiedCorners.add(corner);
        if (panel.corner !== corner) {
          const [row, column] = this.positions[corner];
          panel.panel.dataset.side = column === 2 ? 'right' : 'left';
          this.rows[row].append(panel.panel);
          panel.corner = corner;
        }
        panel.update(standing, info, !player && !!waiting, team != null && team === player?.team);
      }
      for (const corner of BomberSim.SLOTS) this.emptySlots[corner].hidden = occupiedCorners.has(corner);
      for (const row of this.rows.slice(1)) {
        const empty = Array.from(row.children).every(panel => panel.hidden);
        if (row.hidden !== empty) row.hidden = empty;
      }
    }
  }
  window.CornerHUD = CornerHUD;
})();
