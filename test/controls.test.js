'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = new vm.Script(readFileSync(path.join(__dirname, '../public/controls.js'), 'utf8') + '\nArenaControls');

function fixture() {
  const window = new EventTarget(), document = new EventTarget();
  function button() {
    const classes = new Set();
    return Object.assign(new EventTarget(), {
      dataset: {}, setPointerCapture() {},
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    });
  }
  const pad = button(), plant = button(), punch = button(), controls = new EventTarget();
  pad.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  document.querySelector = selector => ({ '.dpad': pad, '.controls': controls })[selector];
  document.getElementById = id => ({ drop: plant, 'punch-action': punch })[id];
  const directions = [], actions = [];
  const ArenaControls = script.runInNewContext({ document, window });
  new ArenaControls({ setDirection: value => directions.push(value), action: value => actions.push(value) });
  return { window, pad, plant, punch, directions, actions };
}

function pointer(target, type, pointerId, clientX = 0, clientY = 0) {
  const event = new Event(type, { cancelable: true });
  target.dispatchEvent(Object.assign(event, { pointerId, clientX, clientY, button: 0, pointerType: 'touch' }));
}

test('the newest direction wins and releasing it restores the previous finger', () => {
  const { window, pad, directions } = fixture();
  pointer(pad, 'pointerdown', 1, 90, 50); // right
  pointer(pad, 'pointerdown', 2, 50, 10); // up
  pointer(pad, 'pointerdown', 3, 10, 50); // left
  pointer(window, 'pointerup', 3);
  pointer(window, 'pointerup', 2);
  pointer(window, 'pointercancel', 1);
  assert.deepEqual(directions, ['right', 'up', 'left', 'up', 'right', null]);
});

test('holding a direction, Plant and Punch fires each action once and releases independently', () => {
  const { window, pad, plant, punch, directions, actions } = fixture();
  pointer(pad, 'pointerdown', 1, 90, 50);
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
  const { pad, directions } = fixture();
  pointer(pad, 'pointerdown', 1, 50, 10);
  pointer(pad, 'pointermove', 1, 77, 24); // Slightly right of the up/right diagonal.
  assert.deepEqual(directions, ['up']);
  pointer(pad, 'pointermove', 1, 90, 32);
  pointer(pad, 'pointermove', 1, 74, 25); // Slightly above the same diagonal.
  assert.deepEqual(directions, ['up', 'right']);
  pointer(pad, 'pointermove', 1, 50, 50);
  assert.equal(directions.at(-1), null);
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
