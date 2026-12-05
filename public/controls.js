'use strict';

const MOVE_KEYS = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right'
};

const PUNCH_KEYS = new Set(['KeyZ', 'KeyX', 'KeyC']);

class ArenaControls {
  constructor(network) {
    this.network = network;
    this.padZone = document.querySelector('.dpad-zone');
    this.pad = document.querySelector('.dpad');
    this.guide = document.getElementById('game-guide');
    this.directions = new Map();
    this.padTouches = new Map();
    this.actionTouches = new Map();

    const landscapeTouch = window.matchMedia('(pointer: coarse) and (orientation: landscape)');
    const startStick = event => {
      if (event.button !== 0 || this.editor?.editing || this.guide?.open) return;
      event.preventDefault();
      this.padZone.setPointerCapture(event.pointerId);
      const { left, top } = this.padZone.getBoundingClientRect();
      this.padTouches.set(event.pointerId, {
        left, top, size: this.pad.offsetWidth,
        x: event.clientX, y: event.clientY, dx: 0, dy: 0, direction: null,
      });
      this.showStick();
    };
    this.padZone.addEventListener('pointerdown', startStick);
    document.addEventListener('pointerdown', event => {
      if (!landscapeTouch.matches || event.pointerType !== 'touch' || event.defaultPrevented ||
          event.target.closest?.('button, a, input, select, textarea, label, [contenteditable]')) return;
      startStick(event);
    });
    this.padZone.addEventListener('pointermove', event => {
      const stick = this.padTouches.get(event.pointerId);
      if (!stick) return;
      let dx = event.clientX - stick.x;
      let dy = event.clientY - stick.y;
      const distance = Math.hypot(dx, dy);
      const reach = stick.size * .28;
      if (distance > reach) {
        // Slide the base along with a long swipe, keeping the thumb cap under the finger.
        dx *= reach / distance;
        dy *= reach / distance;
        stick.x = event.clientX - dx;
        stick.y = event.clientY - dy;
      }
      stick.dx = dx;
      stick.dy = dy;
      stick.direction = this.directionAt(stick);
      this.showStick();
    });

    const drop = document.getElementById('drop');
    const punch = document.getElementById('punch-action');
    this.bindAction(drop, 'bomb');
    this.bindAction(punch, 'punch');
    if (document.getElementById('edit-controls')) this.editor = new TouchLayout(this, [punch, drop]);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      window.addEventListener(name, event => {
        if (name === 'lostpointercapture' && event.target !== this.padZone &&
            event.target !== this.actionTouches.get(event.pointerId)) return;
        this.releasePointer(event.pointerId);
      }, true);
    }
    window.addEventListener('keydown', event => this.keyDown(event));
    window.addEventListener('keyup', event => this.setDirection(event.code, null));
    window.addEventListener('blur', () => this.clear());
    window.addEventListener('resize', () => { if (this.padTouches.size) this.clear(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(); });
    document.querySelector('.controls').addEventListener('contextmenu', event => event.preventDefault());
  }

  directionAt({ dx: x, dy: y, size, direction: previous }) {
    if (Math.hypot(x, y) < Math.max(6, size * .075)) return null;
    let horizontal = Math.abs(x) >= Math.abs(y);
    // A narrow band around a diagonal keeps a resting thumb from chattering.
    if (previous && Math.abs(Math.abs(x) - Math.abs(y)) < size * .055) {
      horizontal = previous === 'left' || previous === 'right';
    }
    if (horizontal) return x < 0 ? 'left' : 'right';
    return y < 0 ? 'up' : 'down';
  }

  showStick() {
    const stick = [...this.padTouches.values()].at(-1);
    this.pad.dataset.tracking = stick ? 'true' : '';
    if (stick) {
      this.pad.style.setProperty('--stick-x', (stick.x - stick.left) + 'px');
      this.pad.style.setProperty('--stick-y', (stick.y - stick.top) + 'px');
      this.pad.style.setProperty('--thumb-x', stick.dx + 'px');
      this.pad.style.setProperty('--thumb-y', stick.dy + 'px');
    }
    this.setDirection('joystick', stick?.direction ?? null);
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
      if (event.button !== 0 || this.editor?.editing) return;
      if (event.pointerType === 'touch') this.network.touchAction?.(kind);
      if (button.disabled || button.getAttribute?.('aria-disabled') === 'true') return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      this.actionTouches.set(event.pointerId, button);
      button.classList.add('pressed');
      this.network.action(kind);
    });
    // Keyboard and assistive technology can activate a button without a pointer.
    button.addEventListener('click', event => {
      if (event.detail === 0 && !event.pointerType && !this.editor?.editing &&
          button.getAttribute?.('aria-disabled') !== 'true') this.network.action(kind);
    });
  }

  releasePointer(id) {
    if (this.padTouches.delete(id)) this.showStick();
    const button = this.actionTouches.get(id);
    if (button) {
      this.actionTouches.delete(id);
      if (![...this.actionTouches.values()].includes(button)) button.classList.remove('pressed');
    }
  }

  keyDown(event) {
    const target = event.target;
    if (this.editor?.editing || this.guide?.open || event.ctrlKey || event.altKey || event.metaKey || target.closest?.('input,select,textarea')) return;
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
    this.pad.dataset.tracking = '';
    for (const button of this.actionTouches.values()) button.classList.remove('pressed');
    this.actionTouches.clear();
    this.network.setDirection(null);
  }
}

class TouchLayout {
  constructor(controls, buttons) {
    this.controls = controls;
    this.handles = [...buttons, controls.pad];
    this.gear = document.getElementById('edit-controls');
    this.strip = document.getElementById('control-editor');
    this.bounds = document.getElementById('control-bounds');
    this.coarse = window.matchMedia('(pointer: coarse)');
    this.landscape = window.matchMedia('(orientation: landscape)');
    this.key = 'normal-zone-buttons';
    try { this.layouts = JSON.parse(localStorage.getItem(this.key)) || {}; }
    catch { this.layouts = {}; }
    this.apply();
    this.gear.onclick = () => this.toggle(!this.editing);
    document.getElementById('done-layout').onclick = () => this.toggle(false);
    document.getElementById('reset-layout').onclick = () => {
      delete this.layouts[this.orientation()];
      this.apply();
    };
    this.coarse.addEventListener('change', () => this.toggle(false));
    this.landscape.addEventListener('change', () => { this.drag = null; this.apply(); });
    window.addEventListener('resize', () => this.apply());
    for (const handle of this.handles) {
      handle.addEventListener('pointerdown', event => {
        if (!this.editing || this.drag || event.button !== 0) return;
        event.preventDefault();
        const rect = handle.getBoundingClientRect();
        this.drag = { pointerId: event.pointerId, handle,
          dx: event.clientX - rect.left - rect.width / 2, dy: event.clientY - rect.top - rect.height / 2 };
        handle.setPointerCapture(event.pointerId);
      });
      handle.addEventListener('pointermove', event => {
        if (this.drag?.pointerId !== event.pointerId || this.drag.handle !== handle) return;
        const bounds = this.bounds.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        const layout = this.layouts[this.orientation()] ||= {};
        layout[handle.id] = [(event.clientX - this.drag.dx - bounds.left) / bounds.width,
          (event.clientY - this.drag.dy - bounds.top) / bounds.height].map(value => Math.max(0, Math.min(1, value)));
        this.apply();
      });
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        handle.addEventListener(name, event => {
          if (this.drag?.pointerId === event.pointerId) this.drag = null;
        });
      }
    }
  }

  orientation() {
    return this.landscape.matches ? 'landscape' : 'portrait';
  }

  toggle(editing) {
    const wasEditing = this.editing;
    this.editing = editing && this.coarse.matches;
    this.drag = null;
    this.controls.clear();
    this.strip.hidden = !this.editing;
    this.gear.setAttribute('aria-pressed', String(this.editing));
    document.body.classList.toggle('editing-controls', this.editing);
    if (wasEditing && !this.editing) {
      try { localStorage.setItem(this.key, JSON.stringify(this.layouts)); } catch {}
    }
    this.apply();
  }

  apply() {
    this.gear.hidden = !this.coarse.matches;
    const bounds = this.bounds.getBoundingClientRect();
    const layout = this.layouts[this.orientation()];
    for (const handle of this.handles) {
      const point = this.coarse.matches ? layout?.[handle.id] : null;
      const custom = Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
      handle.classList.toggle('custom-position', custom);
      if (!custom) continue;
      const { width, height } = handle.getBoundingClientRect();
      const x = Math.max(width / 2, Math.min(bounds.width - width / 2, point[0] * bounds.width));
      const y = Math.max(height / 2, Math.min(bounds.height - height / 2, point[1] * bounds.height));
      handle.style.setProperty('--custom-x', (bounds.left + x - width / 2) + 'px');
      handle.style.setProperty('--custom-y', (bounds.top + y - height / 2) + 'px');
    }
  }
}
