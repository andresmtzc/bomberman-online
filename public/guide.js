'use strict';

class GameGuide {
  constructor(data, art, palettes, stages, onOpen) {
    const dialog = document.getElementById('game-guide');
    const button = document.getElementById('guide-open');
    const tabs = Array.from(dialog.querySelectorAll('[role="tab"]'));
    const playTab = tabs[0];
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const step = 1 / 60;
    const actionAt = .55;
    const length = 1.9;
    let loading, demos, rules, animation, startedAt;
    let activeTab = playTab;

    function makeDemos(base) {
      rules = { ...base, map: base.map.map((row, r) => row.map((cell, c) => {
        if (r !== 5 && r !== 6 && r !== 7 || c < 2 || c > 11) return cell;
        if (c === 11 || (r !== 6 && c === 2)) return 1;
        return r === 5 && c === 3 ? 2 : 0;
      })) };
      return Array.from(dialog.querySelectorAll('[data-guide-demo]'), canvas => {
        const source = document.createElement('canvas');
        source.width = 420;
        source.height = 270;
        const context = canvas.getContext('2d', { alpha: false });
        context.imageSmoothingEnabled = false;
        return { canvas, source, context, kind: canvas.dataset.guideDemo,
          renderer: new ArenaRenderer(source, data, art, palettes, { stages }) };
      });
    }

    function reset(demo) {
      const world = BomberSim.createGame(rules);
      world.stage = 'forest';
      const player = BomberSim.addPlayer(world, 1, { kick: 'white', punch: 'blue', throw: 'red' }[demo.kind]);
      player.x = demo.kind === 'throw' ? 90 : 110;
      player.y = 130;
      BomberSim.act(world, player.id, 'bomb', 'right');
      player.x = 90;
      player[demo.kind === 'throw' ? 'glove' : demo.kind] = 1;
      demo.world = world;
      demo.acted = false;
    }

    function paint(demo, elapsed) {
      if (!demo.world || demo.world.time > elapsed) reset(demo);
      const { kind, world } = demo;
      while (world.time + step <= elapsed + 1e-9 && !world.result) {
        if (!demo.acted && world.time >= actionAt) {
          demo.acted = true;
          if (kind !== 'kick') BomberSim.act(world, 1, kind === 'throw' ? 'bomb' : 'punch', 'right');
        }
        const walking = kind === 'kick' && world.time >= actionAt && world.time < .95;
        BomberSim.tick(world, rules, step, { 1: walking ? 'right' : null });
      }
      demo.renderer.draw(world);
      demo.context.drawImage(demo.source, 40, 106, 200, 60, 0, 0, demo.canvas.width, demo.canvas.height);
    }

    function showingDemos() {
      return dialog.open && !document.hidden && activeTab === playTab;
    }

    function frame(now) {
      if (!showingDemos()) return;
      startedAt ??= now;
      const elapsed = reduceMotion.matches ? .78 : (now - startedAt) / 1000 % length;
      for (const demo of demos) paint(demo, elapsed);
      if (!reduceMotion.matches) animation = requestAnimationFrame(frame);
    }

    async function start() {
      if (!showingDemos()) return;
      loading ??= fetch('/game/rules.json').then(response => {
        if (!response.ok) throw new Error('Demonstrations unavailable');
        return response.json();
      }).then(makeDemos).catch(() => { loading = null; return []; });
      demos = await loading;
      if (!showingDemos() || !demos.length) return;
      stop();
      animation = requestAnimationFrame(frame);
    }

    function stop() {
      cancelAnimationFrame(animation);
      startedAt = undefined;
    }

    function selectTab(tab) {
      activeTab = tab;
      for (const option of tabs) {
        const selected = option === tab;
        option.setAttribute('aria-selected', String(selected));
        option.tabIndex = selected ? 0 : -1;
        document.getElementById(option.getAttribute('aria-controls')).hidden = !selected;
      }
      dialog.scrollTop = 0;
      if (tab === playTab) start();
      else stop();
    }

    tabs.forEach((tab, index) => {
      tab.onclick = () => selectTab(tab);
      tab.addEventListener('keydown', event => {
        const target = {
          ArrowLeft: (index + tabs.length - 1) % tabs.length,
          ArrowRight: (index + 1) % tabs.length,
          Home: 0,
          End: tabs.length - 1,
        }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        selectTab(tabs[target]);
        tabs[target].focus();
      });
    });

    button.onclick = () => {
      onOpen();
      dialog.showModal();
      selectTab(playTab);
    };
    dialog.addEventListener('close', stop);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const { left, top, right, bottom } = dialog.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else start();
    });
  }
}
