(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const svg = 'http://www.w3.org/2000/svg';
  const markers = $('markers');
  let position = 0, goal, frame, after;
  const x = t => 62 + t * 453;
  const y = t => 262 - t * 183 + 12 * Math.sin(Math.PI * t);

  function mark(target) {
    if (target === goal) return;
    goal = target;
    const dots = [];
    for (let n = 0; n <= target; n++) {
      const point = document.createElementNS(svg, 'circle');
      point.setAttribute('cx', x(n / goal));
      point.setAttribute('cy', y(n / goal));
      point.setAttribute('r', 3.1);
      point.setAttribute('stroke', '#161311');
      point.setAttribute('stroke-width', 1.6);
      dots.push(point);
    }
    markers.replaceChildren(...dots);
  }

  function paint(t, falling = false) {
    position = t;
    const angle = Math.atan2(-183 + 12 * Math.PI * Math.cos(t * Math.PI), 453);
    const dx = 14 * Math.sin(angle), dy = -14 * Math.cos(angle);
    $('rock').setAttribute('transform', 'translate(' + (x(t) + dx) + ' ' + (y(t) + dy) +
      ') rotate(' + (t * 2000) + ')');
    if (!falling) {
      $('man').setAttribute('transform', 'translate(' + x(t) + ' ' + y(t) + ') rotate(' +
        (angle * 180 / Math.PI + 18) + ')');
      const reach = 9 + 5 * Math.cos(t * 142);
      const leg = 'M-4 -12 L' + (-reach * .45) + ' -6 L' + (-reach) + ' 0 h3';
      $('leg').setAttribute('d', leg);
      $('stride').setAttribute('d', leg);
    }
    for (let i = 0; i < markers.children.length; i++) {
      markers.children[i].setAttribute('fill', i <= t * goal + .001 ? '#ffdf9e' : '#8e8576');
    }
  }

  function travel(to, ms, falling, done) {
    const from = position;
    if (reduce.matches || from === to || !ms) {
      paint(to, falling);
      done?.();
      return;
    }
    const start = performance.now();
    function tick(now) {
      const u = Math.max(0, Math.min(1, (now - start) / ms));
      const progress = falling ? u * u : u * u * (3 - 2 * u);
      paint(from + (to - from) * progress, falling);
      if (u < 1) frame = requestAnimationFrame(tick);
      else done?.();
    }
    frame = requestAnimationFrame(tick);
  }

  function preview(step) {
    const ghost = $('ghost');
    ghost.setAttribute('opacity', step == null ? '0' : '1');
    if (step != null) {
      ghost.setAttribute('cx', x(step / goal));
      ghost.setAttribute('cy', y(step / goal));
    }
  }

  function show(state, target, { animate = false, ending = false } = {}) {
    cancelAnimationFrame(frame);
    clearTimeout(after);
    mark(target);
    preview(null);
    const destination = state.step / goal;
    const settle = () => {
      if (ending && destination > 0) {
        // The stone falls. The figure stays on the hill to look down.
        after = setTimeout(() => travel(0, 1480, true), 2100);
      }
    };
    if (animate && state.slip) {
      travel(1, 430, false, () => travel(destination, 420, false, settle));
    } else {
      travel(destination, animate ? 640 : 0, false, settle);
    }
  }

  window.Slope = Object.freeze({ show, preview });
})();
