'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = new vm.Script(readFileSync(path.join(__dirname, '../public/controls.js'), 'utf8') + '\nArenaControls');

function fixture({ landscapeTouch = false } = {}) {
  const window = new EventTarget(), document = new EventTarget();
  window.matchMedia = () => ({ matches: landscapeTouch });
  function button() {
    const classes = new Set();
    return Object.assign(new EventTarget(), {
      dataset: {}, setPointerCapture() {},
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    });
  }
  const pad = button(), zone = button(), plant = button(), punch = button(), controls = new EventTarget();
  const style = new Map();
  pad.style = { setProperty: (name, value) => style.set(name, value) };
  pad.offsetWidth = 100;
  zone.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 220 });
  document.querySelector = selector => ({ '.dpad': pad, '.dpad-zone': zone, '.controls': controls })[selector];
  document.getElementById = id => ({ drop: plant, 'punch-action': punch })[id];
  const directions = [], actions = [];
  const ArenaControls = script.runInNewContext({ document, window });
  new ArenaControls({ setDirection: value => directions.push(value), action: value => actions.push(value) });
  return { window, document, zone, pad, style, plant, punch, directions, actions };
}

function pointer(target, type, pointerId, clientX = 0, clientY = 0, extras = {}) {
  const event = new Event(type, { cancelable: true });
  target.dispatchEvent(Object.assign(event, { pointerId, clientX, clientY, button: 0, pointerType: 'touch', ...extras }));
  return event;
}

test('the newest direction wins and releasing it restores the previous finger', () => {
  const { window, zone, directions } = fixture();
  pointer(zone, 'pointerdown', 1, 70, 50);
  pointer(zone, 'pointermove', 1, 90, 50); // right
  pointer(zone, 'pointerdown', 2, 50, 40);
  pointer(zone, 'pointermove', 2, 50, 20); // up
  pointer(zone, 'pointerdown', 3, 30, 50);
  pointer(zone, 'pointermove', 3, 10, 50); // left
  pointer(window, 'pointerup', 3);
  pointer(window, 'pointerup', 2);
  pointer(window, 'pointercancel', 1);
  assert.deepEqual(directions, ['right', null, 'up', null, 'left', 'up', 'right', null]);
});

test('holding a direction, Plant and Punch fires each action once and releases independently', () => {
  const { window, zone, plant, punch, directions, actions } = fixture();
  pointer(zone, 'pointerdown', 1, 70, 50);
  pointer(zone, 'pointermove', 1, 90, 50);
  pointer(plant, 'pointerdown', 2);
  pointer(punch, 'pointerdown', 3);
  assert.ok(plant.classList.contains('pressed') && punch.classList.contains('pressed'));
  pointer(window, 'pointerup', 2);
  pointer(plant, 'click', 2); // Some browsers also deliver a click after touch release.
  assert.ok(!plant.classList.contains('pressed') && punch.classList.contains('pressed'));
  pointer(window, 'pointercancel', 3);
  assert.ok(!punch.classList.contains('pressed'));
  assert.deepEqual(actions, ['bomb', 'punch']);
  assert.deepEqual(directions, ['right']);
  pointer(window, 'pointerup', 1);
  assert.equal(directions.at(-1), null);
});

test('a sliding thumb keeps its axis near a diagonal, switches on a clear lean and stops at the center', () => {
  const { zone, directions } = fixture();
  pointer(zone, 'pointerdown', 1, 70, 80);
  pointer(zone, 'pointermove', 1, 70, 60);
  pointer(zone, 'pointermove', 1, 86, 65); // Slightly right of the up/right diagonal.
  assert.deepEqual(directions, ['up']);
  pointer(zone, 'pointermove', 1, 93, 68);
  pointer(zone, 'pointermove', 1, 84, 65); // Slightly above the same diagonal.
  assert.deepEqual(directions, ['up', 'right']);
  pointer(zone, 'pointermove', 1, 70, 80);
  assert.equal(directions.at(-1), null);
});

test('landscape touch starts the stick anywhere except interactive controls', () => {
  const { window, document, zone, pad, directions, actions } = fixture({ landscapeTouch: true });
  const start = pointer(document, 'pointerdown', 1, 400, 100);
  assert.equal(start.defaultPrevented, true);
  assert.equal(pad.dataset.tracking, 'true');
  pointer(window, 'lostpointercapture', 1); // The original element can lose implicit capture.
  pointer(zone, 'pointermove', 1, 420, 100);
  assert.deepEqual(directions, ['right']);
  document.closest = () => ({ tagName: 'BUTTON' });
  assert.equal(pointer(document, 'pointerdown', 2, 450, 120).defaultPrevented, false);
  assert.deepEqual(directions, ['right']);
  assert.deepEqual(actions, []);
  pointer(window, 'pointercancel', 1);
  assert.equal(pad.dataset.tracking, '');
  assert.deepEqual(directions, ['right', null]);
});

test('a touch outside the pad leaves portrait controls idle', () => {
  const { document, pad } = fixture();
  assert.equal(pointer(document, 'pointerdown', 1, 400, 100).defaultPrevented, false);
  assert.notEqual(pad.dataset.tracking, 'true');
});

test('the stick starts neutral at the touch and follows a long drag', () => {
  const { window, zone, pad, style, directions } = fixture();
  pointer(zone, 'pointerdown', 1, 160, 150);
  assert.equal(pad.dataset.tracking, 'true');
  assert.deepEqual([...style.values()], ['150px', '130px', '0px', '0px']);
  assert.deepEqual(directions, []);
  pointer(zone, 'pointermove', 1, 250, 150);
  assert.equal(parseFloat(style.get('--stick-x')), 212);
  assert.ok(Math.abs(parseFloat(style.get('--thumb-x')) - 28) < .01);
  pointer(zone, 'pointermove', 1, 206, 150);
  pointer(window, 'pointercancel', 1);
  assert.deepEqual(directions, ['right', 'left', null]);
  assert.equal(pad.dataset.tracking, '');
});

test('Z, X and C each punch once per key press', () => {
  const { window, actions } = fixture();
  for (const code of ['KeyZ', 'KeyX', 'KeyC']) {
    const press = new Event('keydown', { cancelable: true });
    window.dispatchEvent(Object.assign(press, { code, repeat: false }));
    assert.equal(press.defaultPrevented, true);
    window.dispatchEvent(Object.assign(new Event('keydown'), { code, repeat: true }));
  }
  assert.deepEqual(actions, ['punch', 'punch', 'punch']);
});
