(() => {
  'use strict';

  const goals = [12, 10, 11, 9];
  const lines = 8;
  const plans = new Map();

  function target(cycle = 0) {
    return goals[cycle % goals.length];
  }

  // Push, Hold, Ease change the pace before the stone moves. Spare
  // steps beyond the ridge roll it back down and bring it to a stop.
  function move({ step, pace }, pick, goal) {
    const speed = Math.max(0, Math.min(4, pace + 1 - pick));
    const end = step + speed;
    if (end <= goal) return { step: end, pace: speed, slip: 0 };
    const slip = end - goal;
    return { step: goal - slip, pace: 0, slip };
  }

  function trace(picks, goal) {
    const states = [{ step: 0, pace: 1, slip: 0 }];
    for (const pick of picks) states.push(move(states.at(-1), pick, goal));
    return states;
  }

  function won(state, goal) {
    return state.step === goal && state.pace === 0;
  }

  // Among winning routes, prefer fewer slips, then fewer stationary lines.
  // If a pause is necessary, put it as late in the climb as possible.
  function better(a, b) {
    if (!b) return true;
    if (a.slips !== b.slips) return a.slips < b.slips;
    if (a.pauses !== b.pauses) return a.pauses < b.pauses;
    return a.early < b.early;
  }

  function plan(state, left, goal) {
    if (!left) return won(state, goal) ? { slips: 0, pauses: 0, early: 0 } : null;
    const key = [goal, left, state.step, state.pace].join('/');
    if (plans.has(key)) return plans.get(key);
    let best = null;
    for (const pick of [1, 0, 2]) {
      const next = move(state, pick, goal);
      const rest = plan(next, left - 1, goal);
      if (!rest) continue;
      const pause = !next.slip && !next.pace && left > 1;
      const route = {
        pick,
        slips: rest.slips + (next.slip ? 1 : 0),
        pauses: rest.pauses + (pause ? 1 : 0),
        early: rest.early + (pause ? left : 0),
      };
      if (better(route, best)) best = route;
    }
    plans.set(key, best);
    return best;
  }

  function hint(picks, goal) {
    if (picks.length > lines) return null;
    const states = trace(picks, goal);
    if (picks.length === lines && won(states.at(-1), goal)) return null;
    // Try the current position first, then preserve the longest viable
    // prefix. Every opening, including a carried line, has a solution.
    const first = picks.length ? 1 : 0;
    for (let kept = picks.length; kept >= first; kept--) {
      const route = plan(states[kept], lines - kept, goal);
      if (route) return { undo: picks.length - kept, pick: route.pick };
    }
    return null;
  }

  window.Ascent = Object.freeze({ target, move, trace, won, hint });
})();
