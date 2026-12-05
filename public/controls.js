'use strict';

const MOVE_KEYS = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right'
};

const PUNCH_KEYS = new Set(['KeyZ', 'KeyX', 'KeyC']);

class ArenaControls {
  constructor(network) {
    this.network = network;
    this.pad = document.querySelector('.dpad');
    this.directions = new Map();
    this.padTouches = new Map();
    this.actionTouches = new Map();

    this.pad.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      this.pad.setPointerCapture(event.pointerId);
      const bounds = this.pad.getBoundingClientRect();
      this.padTouches.set(event.pointerId, bounds);
      this.setDirection(event.pointerId, this.directionAt(event, bounds));
    });
    this.pad.addEventListener('pointermove', event => {
      const bounds = this.padTouches.get(event.pointerId);
      if (bounds) this.setDirection(event.pointerId, this.directionAt(event, bounds));
    });

    this.bindAction(document.getElementById('drop'), 'bomb');
    this.bindAction(document.getElementById('punch-action'), 'punch');
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      window.addEventListener(name, event => {
        // A touch can transfer its implicit capture from an arrow to the pad.
        if (name === 'lostpointercapture' && event.target.matches?.('[data-dir]')) return;
        this.releasePointer(event.pointerId);
      }, true);
    }
    window.addEventListener('keydown', event => this.keyDown(event));
    window.addEventListener('keyup', event => this.setDirection(event.code, null));
    window.addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(); });
    document.querySelector('.controls').addEventListener('contextmenu', event => event.preventDefault());
  }

  directionAt(event, bounds) {
    const x = 2 * (event.clientX - bounds.left) / bounds.width - 1;
    const y = 2 * (event.clientY - bounds.top) / bounds.height - 1;
    if (Math.max(Math.abs(x), Math.abs(y)) > 1.25 || Math.hypot(x, y) < .19) return null;

    const previous = this.directions.get(event.pointerId);
    let horizontal = Math.abs(x) >= Math.abs(y);
    // A narrow band around a diagonal keeps a resting thumb from chattering.
    if (previous && Math.abs(Math.abs(x) - Math.abs(y)) < .12) {
      horizontal = previous === 'left' || previous === 'right';
    }
    if (horizontal) return x < 0 ? 'left' : 'right';
    return y < 0 ? 'up' : 'down';
  }

  setDirection(source, direction) {
    if ((this.directions.get(source) ?? null) === direction) return;
    this.directions.delete(source);
    if (direction) this.directions.set(source, direction);
    const active = [...this.directions.values()].at(-1) ?? null;
    this.pad.dataset.active = active || '';
    this.network.setDirection(active);
  }

  bindAction(button, kind) {
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || button.disabled) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      this.actionTouches.set(event.pointerId, button);
      button.classList.add('pressed');
      this.network.action(kind);
    });
    // Keyboard and assistive technology can activate a button without a pointer.
    button.addEventListener('click', event => {
      if (event.detail === 0 && !event.pointerType) this.network.action(kind);
    });
  }

  releasePointer(id) {
    if (this.padTouches.delete(id)) this.setDirection(id, null);
    const button = this.actionTouches.get(id);
    if (button) {
      this.actionTouches.delete(id);
      if (![...this.actionTouches.values()].includes(button)) button.classList.remove('pressed');
    }
  }

  keyDown(event) {
    const target = event.target;
    if (event.ctrlKey || event.altKey || event.metaKey || target.closest?.('input,select,textarea')) return;
    const padKey = event.code === 'Space' || event.code === 'Enter';
    const direction = MOVE_KEYS[event.code] || (padKey && target.dataset?.dir);
    if (direction) {
      event.preventDefault();
      if (!event.repeat) this.setDirection(event.code, direction);
    } else if (event.code === 'Space' && !target.closest?.('button,a')) {
      event.preventDefault();
      if (!event.repeat) this.network.action('bomb');
    } else if (PUNCH_KEYS.has(event.code) && !event.repeat) {
      event.preventDefault();
      this.network.action('punch');
    } else if (event.code === 'KeyR' && !event.repeat && !document.getElementById('reset').hidden) {
      this.network.restart();
    }
  }

  clear() {
    this.directions.clear();
    this.padTouches.clear();
    this.pad.dataset.active = '';
    for (const button of this.actionTouches.values()) button.classList.remove('pressed');
    this.actionTouches.clear();
    this.network.setDirection(null);
  }
}
