(() => {
  'use strict';

  // Each stanza has three possible continuations per line, and a fourth
  // position is always reserved for the player's own words.
  const stanzas = [
    [
      ['Before the birds, I wake beneath the hill.', 'The stone is warm where I left it.', 'This morning even the mountain looks tired.'],
      ['I set my shoulder to the work.', 'The path still knows my weight.', 'A beetle shoulders an acorn beside me.'],
      ['By noon my shadow walks ahead.', 'Two crows keep pace with me.', 'I count the steps I used to count.'],
      ['Somewhere below, a door swings shut.', 'A little rain collects inside my palm.', 'The sea lifts one bright corner.'],
      ['For once I stop to look at it.', 'I think of all the things I carried here.', 'I let the weight lean back.'],
      ['The summit is no wider than my hand.', 'One last step and the whole sky opens.', 'Above me there is nothing left to climb.'],
      ['I feel the stone decide against me.', 'A breath of wind undoes the day.', 'The valley takes its thunder back.'],
      ['I love the walk down best.', 'My hands stay open all the way home.', 'Before the birds, I will be here again.']
    ],
    [
      ['The last train leaves a little light behind.', 'At midnight I return to the platform.', 'There is a station at the end of sleep.'],
      ['A clock repeats its small mistake.', 'The rails go on pretending to meet.', 'The lamps are full of winter moths.'],
      ['I find my name on a folded ticket.', 'A stranger in the glass turns too.', 'I hear my footsteps coming back.'],
      ['The speaker coughs and says a town.', 'A suitcase leans against my knee.', 'I turn my collar to the wind.'],
      ['I must have made this trip before.', 'I know this silence by heart.', 'The same old rain begins to fall.'],
      ['A headlight draws a line across the dark.', 'The tunnel fills with other people’s windows.', 'Two silver doors slide open.'],
      ['My ticket trembles in my hand.', 'I take the seat across from me.', 'The glass goes black again.'],
      ['By morning I am back where I began.', 'The station follows me for miles.', 'Somewhere I am still waiting.']
    ]
  ];

  const $ = (id) => document.getElementById(id);
  const buttons = [...document.querySelectorAll('.phrase')];
  const input = $('user-phrase-input');
  const mode = $('mode');
  const notice = $('notice');
  const restart = $('restart-button');
  const dialog = document.querySelector('dialog');
  const numerals = ['I', 'II', 'III', 'IV'];
  const length = 8;
  const draftKey = 'sisyphus.draft.v1';
  const validLine = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 200 && !/[\r\n]/.test(s);
  const validChoice = (n) => Number.isInteger(n) && n >= 0 && n < 4;

  let book = Math.floor(Math.random() * stanzas.length);
  let history = [];
  let guess;
  let liveAvailable = false;
  let live = false;
  let request;
  let attempts = 0;
  const poem = () => history.map(turn => turn.line);
  const complete = () => history.length === length;

  // The longest familiar sequence wins. If there is none, fall back to
  // individual habits. This can learn repetitions even in an eight-line game.
  function predict() {
    const moves = history.map(turn => turn.pick);
    for (let depth = Math.min(3, moves.length - 1); depth >= 0; depth--) {
      const counts = [0, 0, 0, 0];
      const suffix = moves.slice(moves.length - depth);
      for (let i = depth; i < moves.length; i++) {
        if (suffix.every((move, j) => moves[i - depth + j] === move)) counts[moves[i]]++;
      }
      const max = Math.max(...counts);
      if (max) {
        const best = [0, 1, 2, 3].filter(i => counts[i] === max);
        return best[Math.floor(Math.random() * best.length)];
      }
    }
    return Math.floor(Math.random() * 4);
  }

  function remember() {
    try {
      if (!history.length) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, JSON.stringify({book, history, guess}));
    } catch {
      // Storage can be disabled. The in-memory game still works.
    }
  }

  function resume() {
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey));
      if (!draft || !Number.isInteger(draft.book) || !stanzas[draft.book] ||
          !Array.isArray(draft.history) || draft.history.length > length ||
          !draft.history.every(t => validLine(t.line) && validChoice(t.pick) && validChoice(t.guess)) ||
          (!validChoice(draft.guess) && draft.history.length < length)) return;
      ({book, history, guess} = draft);
      history.forEach(turn => appendLine(turn.line));
    } catch {
      // Ignore an invalid or unavailable draft. Live mode never resumes automatically.
    }
  }

  function appendLine(line) {
    const p = document.createElement('p');
    p.textContent = line;
    $('poem').append(p);
  }

  function updateProgress() {
    const round = history.length;
    const hits = history.filter(t => t.guess === t.pick).length;
    const last = history[round - 1];
    document.body.classList.toggle('started', round > 0);
    document.body.style.setProperty('--shadow', 0.14 + 0.07 * hits);
    $('pupil').setAttribute('r', 2 + hits * 0.45);
    $('intro').hidden = round > 0;
    $('round-counter').textContent = complete() ? 'Poem complete' : 'Line ' + (round + 1) + ' of ' + length;
    restart.hidden = !round;
    restart.textContent = complete() ? 'Write another' : 'Start over';
    $('source').hidden = complete() || !liveAvailable;
    $('play').hidden = complete();
    $('setting').hidden = round > 0 || live;
    $('setting').textContent = book === 0 ? 'Try the station' : 'Try the mountain';
    $('finale').hidden = !complete();
    $('decision-graph').replaceChildren();
    for (let i = 0; i < length; i++) {
      const dot = document.createElement('li');
      const turn = history[i];
      const hit = turn && turn.guess === turn.pick;
      dot.className = turn ? (hit ? 'hit' : 'miss') : i === round ? 'current' : '';
      dot.title = 'Line ' + (i + 1) + ' • ' + (turn ? (hit ? 'Predicted' : 'Missed') : i === round ? 'Current' : 'Unwritten');
      dot.setAttribute('aria-label', dot.title);
      $('decision-graph').append(dot);
    }
    $('score').textContent = round ? 'Dark Self · ' + hits + ' of ' + round + ' predicted' : 'Dark Self';
    let result = 'It has already made its first guess.';
    if (complete()) {
      result = hits === 0 ? 'Eight lines and it never caught you.' :
        hits === length ? 'It knew the whole poem before you did.' :
        'You surprised it ' + (length - hits === 1 ? 'once' : (length - hits) + ' times') + '.';
      showHistory();
    } else if (last) {
      result = 'It chose ' + numerals[last.guess] + '. You chose ' + numerals[last.pick] + '.';
    }
    $('feedback').textContent = result;
  }

  function showHistory() {
    const rows = [...document.querySelectorAll('#finale tr')];
    for (const row of rows) while (row.cells.length > 1) row.deleteCell(1);
    history.forEach(({pick, guess}, i) => {
      const heading = document.createElement('th');
      heading.scope = 'col';
      heading.textContent = i + 1;
      rows[0].append(heading);
      rows[1].insertCell().textContent = numerals[pick];
      const predicted = rows[2].insertCell();
      predicted.textContent = numerals[guess];
      if (pick === guess) predicted.className = 'hit';
    });
  }

  function display(lines) {
    buttons.forEach((button, i) => {
      button.disabled = !lines;
      button.lastElementChild.textContent = lines ? lines[i] : '…';
    });
    $('choices').setAttribute('aria-busy', String(!lines));
  }

  function stopRequest() {
    request?.abort();
    request = undefined;
  }

  function useBook(message = '') {
    live = false;
    stopRequest();
    display(stanzas[book][history.length]);
    $('setting').hidden = history.length > 0;
    mode.hidden = !liveAvailable || attempts >= 2;
    $('source').hidden = mode.hidden && !message;
    mode.textContent = message ? 'Retry live AI' : 'Use live AI';
    notice.textContent = [message, mode.hidden ? '' :
      'Live AI sends your poem so far to OpenAI for each new set of lines.'].filter(Boolean).join(' ');
  }

  async function useLive() {
    if (!liveAvailable || complete() || attempts >= 2 || request) return;
    attempts++;
    live = true;
    $('setting').hidden = true;
    const controller = new AbortController();
    request = controller;
    mode.textContent = 'Use written lines';
    notice.textContent = 'OpenAI is writing three new lines…';
    display(null);
    try {
      const lines = await window.Poetry.phrases(poem(), controller.signal);
      if (request !== controller) return;
      display(lines);
      notice.textContent = 'Live AI is on. OpenAI receives your poem for each new set of lines.';
    } catch (error) {
      if (request !== controller) return;
      if (error.code === 'invalid_input') attempts = 2;
      else if (!error.retryable) liveAvailable = false;
      const reason = error.code ? error.message : 'Live suggestions are unavailable.';
      useBook(reason + ' You can keep playing with written lines.');
    } finally {
      if (request === controller) request = undefined;
    }
  }

  function choose(pick, line) {
    if (complete() || !validLine(line)) return;
    stopRequest();
    history.push({line, pick, guess});
    input.value = '';
    appendLine(line);
    attempts = 0;
    // Commit once per line, before showing any options, including custom text.
    guess = complete() ? null : predict();
    remember();
    updateProgress();
    if (complete()) {
      $('copy').focus();
    } else if (live) {
      useLive();
    } else {
      useBook();
    }
  }

  buttons.forEach((button, i) => button.addEventListener('click', () => {
    if (!button.disabled) choose(i, button.lastElementChild.textContent);
  }));
  $('own').addEventListener('submit', event => {
    event.preventDefault();
    choose(3, input.value.trim());
  });
  mode.addEventListener('click', () => live ? useBook() : useLive());

  function startOver() {
    stopRequest();
    history = [];
    attempts = 0;
    guess = predict();
    book = (book + 1) % stanzas.length;
    input.value = '';
    $('poem').replaceChildren();
    $('copied').textContent = '';
    remember();
    updateProgress();
    useBook();
    buttons[0].focus();
  }
  $('setting').addEventListener('click', () => {
    if (history.length) return;
    book = (book + 1) % stanzas.length;
    updateProgress();
    useBook();
  });
  restart.addEventListener('click', () => {
    if (complete()) startOver();
    else {
      dialog.returnValue = 'keep';
      dialog.showModal();
    }
  });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'discard') startOver();
  });

  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(poem().join('\n'));
      $('copied').textContent = 'Copied';
    } catch {
      $('copied').textContent = 'Select the poem to copy it manually.';
    }
  });

  const audio = $('background-music');
  const music = $('music-control');
  audio.volume = 0.45;
  music.addEventListener('click', async () => {
    if (!audio.paused) {
      audio.pause();
      music.textContent = 'Play music';
      return;
    }
    try {
      await audio.play();
      music.textContent = 'Pause music';
    } catch {
      music.textContent = 'Retry music';
    }
  });

  resume();
  if (!complete() && guess === undefined) guess = predict();
  updateProgress();
  if (!complete()) useBook();
  window.Poetry?.ready?.then(available => {
    liveAvailable = available;
    if (available && !complete()) useBook();
  });
})();
