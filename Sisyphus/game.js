(() => {
  'use strict';

  const { target, move, trace, won, hint } = window.Ascent;
  const slope = window.Slope;
  const $ = id => document.getElementById(id);
  const buttons = [...document.querySelectorAll('.phrase')];
  const names = ['Push', 'Hold', 'Ease'];
  const key = 'sisyphus.ascent.v2';
  const count = 8;
  const local = [
    [
      ['I drive the dawn into the stone.', 'The path is pale with olive dust.', 'A lark tries out a little sky.'],
      ['I lift my heel against the hill.', 'A line of ants keeps pace with me.', 'Dew gathers in the hollow of my wrist.'],
      ['My shoulder finds the seam in granite.', 'I know the olive by its scar.', 'I leave a spider to its work.'],
      ['I wrench the stone out of its bed.', 'The sweat runs down my crooked nose.', 'I taste the sea upon my lip.'],
      ['Both knees burn through the cloth.', 'A cicada winds its little clock.', 'The shade is just enough for one.'],
      ['I press the weight of summer uphill.', 'My shadow keeps a hand on me.', 'I watch a feather miss the ground.'],
      ['I spend the last heat of the sun.', 'Two swifts sew up the evening.', 'I let the wind between my fingers.'],
      ['Again my shoulder teaches stone to turn.', 'The ants are carrying the light away.', 'I have the whole walk home to listen.'],
    ],
    [
      ['I set my back against the morning.', 'A thread of smoke rises from the town.', 'Somebody downhill is baking bread.'],
      ['My soles bite deep into the clay.', 'The bells below count out my steps.', 'I let the smell of yeast find me.'],
      ['I lean my ribs against the world.', 'My hands know every grain of this.', 'A wren comes close enough to touch.'],
      ['I push until my footprints split.', 'A window opens far below.', 'I rest my cheek against the cool.'],
      ['A vein of quartz cuts through my palm.', 'A woman shakes the sheets out twice.', 'The linen takes a moment to come down.'],
      ['I plant a foot against the slipping earth.', 'A white road threads the roofs together.', 'I name the houses one by one.'],
      ['The mountain tightens like a fist.', 'One lamp comes on, and then another.', 'The evening sits beside me on the slope.'],
      ['I give the hill another inch of earth.', 'The town folds up its little streets.', 'I break the moon in two like bread.'],
    ],
  ];

  let cycle = 0, history = [], locked = false, board = null;
  let screen = 'intro', live = false, available = false, checked = false;
  let pending = null, paused = false, note = '', old = [];
  const cache = new Map();
  const goal = () => target(cycle);
  const picks = () => history.map(turn => turn.pick);
  const lines = () => history.map(turn => turn.lines[turn.pick]);
  const state = () => trace(picks(), goal()).at(-1);
  const valid = s => typeof s === 'string' && !!s.trim() && s.length <= 200 && !/[\r\n]/.test(s);
  const isSet = data => data && typeof data.ai === 'boolean' && Array.isArray(data.lines) &&
    data.lines.length === 3 && data.lines.every(valid) && new Set(data.lines).size === 3;
  const positionKey = () => JSON.stringify(lines());
  const steps = n => n + (n === 1 ? ' step' : ' steps');
  const depth = () => locked ? 1 : 0;
  const atEnd = () => history.length === count;

  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify({cycle, history, board, locked, live, screen}));
    } catch { /* Play without storage in private browsers. */ }
  }

  function load() {
    try {
      // An earlier game's free-text lines are readable locally, never sent.
      const prior = JSON.parse(sessionStorage.getItem('sisyphus.draft.v1'));
      if (Array.isArray(prior?.history) && prior.history.length <= count &&
          prior.history.every(t => valid(t?.line))) old = prior.history.map(t => t.line);
    } catch { /* An unreadable earlier draft is left untouched. */ }
    try {
      const draft = JSON.parse(sessionStorage.getItem(key));
      if (!draft || !Number.isSafeInteger(draft.cycle) || draft.cycle < 0 ||
          !Array.isArray(draft.history) || draft.history.length > count ||
          !draft.history.every(t => isSet(t) && [0, 1, 2].includes(t.pick)) ||
          (draft.board !== null && !isSet(draft.board)) ||
          typeof draft.locked !== 'boolean' || typeof draft.live !== 'boolean' ||
          (draft.locked && !draft.history.length) ||
          !['intro', 'play', 'end'].includes(draft.screen) ||
          (draft.screen === 'intro' && draft.history.length !== Number(draft.locked)) ||
          (draft.screen === 'end') !== (draft.history.length === count)) return;
      ({cycle, history, locked, screen, live, board} = draft);
      // Returning to a tab never starts a new paid request.
      paused = live && screen === 'play';
      if (live && screen === 'end') live = false;
    } catch { /* Ignore damaged or inaccessible session data. */ }
  }

  function intro() {
    $('chapter').textContent = cycle === 0 ? 'The bargain' : 'Ascent ' + (cycle + 1);
    $('promise').textContent = cycle === 0
      ? 'The gods have made you a promise. Bring the stone to rest on the summit in eight lines of verse, and you may go home.'
      : 'The gods have moved the summit to step ' + goal() + '. The terms are the same. Eight lines, and the stone must come to rest.';
    $('invitation').hidden = locked;
    $('seed').hidden = !locked;
    $('opening').textContent = locked ? lines()[0] : '';
    $('previous').hidden = old.length === 0;
    $('source').hidden = !available;
    $('written').classList.toggle('primary', !available && checked);
    $('written').textContent = available ? 'Play offline' : 'Begin with written lines';
    $('notice').textContent = !checked ? 'Checking for live verse…' : available
      ? 'OpenAI writes three choices at a time using only the lines you choose.'
      : 'Live verse is unavailable. You can still climb with the written collection.';
  }

  function verse() {
    $('verse').hidden = screen === 'intro' || !history.length;
    $('poem').replaceChildren(...lines().map(text => {
      const line = document.createElement('p');
      line.textContent = text;
      return line;
    }));
    $('read').hidden = history.length < 2 || screen !== 'play';
    $('read').textContent = 'Read all ' + history.length + ' lines';
  }

  function draw(animate = false) {
    const here = state();
    document.body.dataset.screen = screen;
    for (const id of ['intro', 'play', 'end']) $(id).hidden = screen !== id;
    $('rule-goal').textContent = 'Finish line eight on step ' + goal() + ' with a pace of zero.';
    $('readout').hidden = screen !== 'play';
    $('step').textContent = here.step;
    $('summit').textContent = ' / ' + goal();
    $('pace').textContent = here.pace;
    slope.show(here, goal(), {animate, ending: screen === 'end'});
    verse();
    if (screen === 'intro') intro();
    if (screen === 'play') {
      $('advice').hidden = true;
      $('round').textContent = 'Line ' + (history.length + 1) + ' of 8';
      $('goal').textContent = 'Finish on step ' + goal() + ' with a pace of 0.';
      $('progress').replaceChildren(...Array.from({length:count}, (_, i) => {
        const dot = document.createElement('i');
        dot.className = i < history.length ? 'filled' : i === history.length ? 'now' : '';
        return dot;
      }));
      $('undo').disabled = history.length <= depth();
      $('feedback').textContent = here.slip ? 'Over the crest. The stone slid back ' + steps(here.slip) + '.'
        : won(here, goal()) ? 'You are at rest. Keep the stone here until the poem ends.'
        : !history.length ? 'Each line changes your pace, then moves the stone.' :
          here.step === goal() ? 'At the summit, still moving.' :
          'The summit is ' + steps(goal() - here.step) + ' away.';
      showOptions();
    }
    if (screen === 'end') finish(here);
    save();
  }

  function showOptions() {
    const waiting = paused || !board;
    $('choices').hidden = waiting;
    $('waiting').hidden = !waiting;
    $('status').textContent = paused
      ? (checked ? 'Continue this poem? OpenAI receives the lines you have chosen.' : 'Checking for live verse…')
      : 'OpenAI is writing the next three lines…';
    $('continue-live').hidden = !paused || !available;
    $('mode').hidden = waiting || !live;
    $('mode').textContent = 'Go offline';
    $('credit').textContent = waiting ? '' : note || (board.ai
      ? (live ? 'Live verse · OpenAI' : 'Saved choices · New lines will come from the collection.')
      : 'Written collection · Offline');
    if (waiting) return;
    const here = state();
    buttons.forEach((button, i) => {
      const next = move(here, i, goal());
      button.querySelector('.line').textContent = board.lines[i];
      button.querySelector('.move span').textContent =
        next.slip ? 'Slip back ' + steps(next.slip) + ' · Stop at ' + next.step
          : 'Pace ' + next.pace + '  →  Step ' + next.step;
    });
  }

  function cancel() {
    pending?.abort();
    pending = null;
  }

  function written(message = '') {
    cancel();
    live = paused = false;
    note = message;
    const past = lines();
    const options = local[cycle % 2][history.length].map((line, i) => {
      if (!past.includes(line)) return line;
      return local[1 - cycle % 2][history.length][i];
    });
    board = { lines: options, ai: false };
    showOptions();
    save();
  }

  async function deal() {
    if (screen !== 'play' || pending || paused) return;
    if (!live) return written(note);
    const prefix = positionKey();
    if (cache.has(prefix)) {
      board = cache.get(prefix);
      showOptions();
      save();
      return;
    }
    board = null;
    const request = new AbortController();
    pending = request;
    showOptions();
    save();
    try {
      const options = await window.Poetry.phrases(lines(), request.signal);
      if (request !== pending) return;
      const next = { lines: options, ai: true };
      if (!isSet(next) || options.some(s => lines().includes(s))) throw new Error('Invalid verse');
      board = next;
      if (cache.size >= 64) cache.delete(cache.keys().next().value);
      cache.set(prefix, board);
      showOptions();
      save();
    } catch (error) {
      if (request !== pending) return;
      if (['offline','limited','quota'].includes(error.code)) available = false;
      written('Live verse paused. Using the written collection for the rest of this climb.');
    } finally {
      if (request === pending) pending = null;
    }
  }

  function start(withAI) {
    if (screen !== 'intro' || (withAI && !available)) return;
    live = withAI;
    screen = 'play';
    board = null;
    note = '';
    draw();
    $('round').focus({preventScroll:true});
    return deal();
  }

  function choose(i) {
    if (screen !== 'play' || paused || pending || !board) return;
    if (board.ai) cache.set(positionKey(), board);
    history.push({ ...board, pick: i });
    board = null;
    if (atEnd()) screen = 'end';
    draw(true);
    if (atEnd()) {
      $('ending').focus({preventScroll:true});
      return;
    }
    $('round').focus({preventScroll:true});
    return deal();
  }

  function undo() {
    if (history.length <= depth() || screen === 'intro') return;
    cancel();
    const {lines, ai} = history.pop();
    board = {lines, ai};
    screen = 'play';
    draw(true);
    $('round').focus({preventScroll:true});
  }

  function reset(nextCycle, carry = null) {
    cancel();
    cache.clear();
    if (nextCycle) cycle++;
    screen = 'intro';
    board = null;
    live = paused = false;
    locked = !!carry;
    history = carry ? [carry] : [];
    note = '';
    draw();
    (available ? $('begin') : $('written')).focus({preventScroll:true});
  }

  function finish(here) {
    const summit = goal();
    const success = won(here, summit);
    $('result').textContent = 'Step ' + here.step + ' of ' + summit + '  ·  Pace ' + here.pace;
    $('ending').textContent = success ? 'A moment of stillness.' :
      here.step === summit ? 'Still in motion.' :
        here.slip ? 'Over the crest.' :
          (summit - here.step === 1 ? 'One step' : steps(summit - here.step)) + ' short.';
    $('story').textContent = success
      ? 'For one breath the stone stands perfectly still. You wait for the gods to keep their word.'
      : here.step === summit ? 'You reach the summit as the last word leaves your mouth. The stone is still moving.'
      : here.slip ? 'Your last line sends the stone past the summit. It slips back ' + steps(here.slip) + '.'
      : 'The eighth line ends before the path does. You can go back and change a line.';
    $('keepsake').textContent = success
      ? 'Then it rolls down again. On the walk back, you find yourself repeating a line you love.'
      : here.step ? 'The stone rolls back. The poem is yours to keep.'
        : 'The stone is where you found it. The poem is yours to keep.';
    $('copied').textContent = '';
  }

  function page(content, title, carry = false) {
    $('page-title').textContent = title;
    $('page-note').textContent = carry
      ? 'Choose the opening line of your next ascent. It keeps its original pace change.' : '';
    $('page-lines').replaceChildren(...content.map((text, i) => {
      const entry = document.createElement(carry ? 'button' : 'p');
      entry.textContent = text;
      if (carry) {
        const label = document.createElement('span');
        label.textContent = names[history[i].pick];
        entry.append(label);
        entry.addEventListener('click', () => {
          $('pages').close();
          reset(true, history[i]);
        });
      }
      return entry;
    }));
    $('pages').showModal();
  }

  buttons.forEach((button, i) => {
    button.addEventListener('click', event => event.detail > 1 ? undefined : choose(i));
    const preview = () => {
      if (board && !paused && screen === 'play') slope.preview(move(state(), i, goal()).step);
    };
    button.addEventListener('pointerenter', preview);
    button.addEventListener('focus', preview);
    button.addEventListener('pointerleave', () => slope.preview(null));
    button.addEventListener('blur', () => slope.preview(null));
  });

  $('begin').addEventListener('click', () => start(true));
  $('written').addEventListener('click', () => start(false));
  $('forget').addEventListener('click', () => reset(false));
  $('hint').addEventListener('click', () => {
    const clue = hint(picks(), goal());
    if (!clue) return;
    $('advice').hidden = false;
    const next = names[clue.pick];
    $('advice').textContent = clue.undo
      ? 'Revise ' + (clue.undo === 1 ? 'the last line' : 'the last ' + clue.undo + ' lines') + ', then choose ' + next + '.'
      : 'Try ' + next + ' for line ' + (history.length + 1) + '.';
  });
  $('continue-live').addEventListener('click', () => {
    if (!available || !paused) return;
    paused = false;
    if (!board) return deal();
    showOptions();
    save();
  });
  $('use-book').addEventListener('click', () => written());
  $('mode').addEventListener('click', () => written());
  $('undo').addEventListener('click', undo);
  $('revise').addEventListener('click', undo);
  $('again').addEventListener('click', () => reset(true));
  $('restart').addEventListener('click', () => {
    $('discard').returnValue = 'keep';
    $('discard').showModal();
  });
  $('discard').addEventListener('close', () => {
    if ($('discard').returnValue === 'reset') reset(false);
  });
  $('read').addEventListener('click', () => page(lines(), 'Your poem'));
  $('previous').addEventListener('click', () => page(old, 'Earlier draft'));
  $('carry').addEventListener('click', () => page(lines(), 'Carry one line forward', true));
  $('help').addEventListener('click', () => $('guide').showModal());
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(lines().join('\n'));
      $('copied').textContent = 'Poem copied.';
    } catch { $('copied').textContent = 'Select the lines of your poem to copy them.'; }
  });

  const audio = $('background-music');
  audio.volume = .4;
  $('music-control').addEventListener('click', async () => {
    try {
      if (audio.paused) await audio.play();
      else audio.pause();
      $('music-control').setAttribute('aria-pressed', String(!audio.paused));
      $('music-label').textContent = audio.paused ? 'Music off' : 'Music on';
    } catch { $('music-label').textContent = 'Retry music'; }
  });

  load();
  draw();
  if (screen === 'play' && !paused && !board) written();
  Promise.resolve(window.Poetry?.ready).catch(() => false).then(ready => {
    checked = true;
    available = !!ready && window.Poetry.ascentReady === true;
    if (screen === 'intro') intro();
    else if (screen === 'play' && paused) {
      if (available) showOptions();
      else written('Live verse is unavailable. Your poem continues offline.');
    }
  });
})();
