(() => {
  'use strict';

  // Poems in the collection are available without sending a request.
  const collection = [
    {
      poem: "At dusk the city shuts its gates.\nA swallow slips between the bars\nand takes a thread of evening sky\nto stitch the roofs back to the stars.",
      words: ['city', 'thread', 'stars']
    },
    {
      poem: "All winter in the empty house\na single clock kept time.\nI wound it once and heard again\nyour footsteps under mine.",
      words: ['winter', 'clock', 'footsteps']
    },
    {
      poem: "A coin lies face up in the well.\nThe emperor has lost his nose.\nThe girl who threw him in for luck\nis nearly old enough to know.",
      words: ['well', 'emperor', 'luck']
    },
    {
      poem: "The lighthouse sweeps the kitchen wall\nand for a breath the cups are gold.\n\nI pour a little tea for you\nand let the second cup go cold.",
      words: ['wall', 'gold', 'second', 'cold']
    },
    {
      poem: "The map said there would be a bridge.\nThe river had a different plan.\nWe rolled our trousers to the knee\nand crossed where all the minnows ran.",
      words: ['bridge', 'river', 'knee', 'minnows']
    },
    {
      poem: "Beneath the broken temple steps\na seed has split the stone in two.\nThe gods were loud and got no further\nthan this small root was able to.",
      words: ['temple', 'stone', 'loud', 'root']
    },
    {
      poem: "An apple drops. The orchard keeps\nits silence for a little while.\n\nBeyond the hedge a child begins\nto count the seconds to the next.",
      words: ['apple', 'silence', 'hedge', 'seconds']
    },
    {
      poem: "My father taught me how to row.\nI kept the mountains in my sight.\nThe only way to leave the shore\nwas looking at it all the while.",
      words: ['father', 'mountains', 'shore', 'looking']
    }
  ];
  const titles = ['Dusk', 'Memory', 'Fortune', 'Absence', 'Crossings', 'Ruins', 'Autumn', 'Home'];
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
  const SHIFT = 3;
  const MAX_GUESSES = 10;
  const byId = id => document.getElementById(id);
  const container = byId('poem-container');
  const source = byId('source');
  const feedback = byId('feedback');
  const answer = byId('answer');
  const guess = byId('guess');
  const dialog = byId('composer');
  const theme = byId('word-input');
  const notice = byId('notice');
  const generate = byId('generate-btn');
  const another = byId('another');
  const remaining = new Map();
  let current;
  let guessesLeft;
  let bookIndex = -1;
  let request;
  let liveAvailable = false;
  let failedTopic;
  let failures = 0;

  function encryptCaesarCipher(word, shift) {
    return word.split('').map(char => {
      if (/[A-Z]/.test(char)) return String.fromCharCode((char.charCodeAt(0) - 65 + shift) % 26 + 65);
      if (/[a-z]/.test(char)) return String.fromCharCode((char.charCodeAt(0) - 97 + shift) % 26 + 97);
      return char;
    }).join('');
  }

  const pips = Array.from({ length: MAX_GUESSES }, () => document.createElement('i'));
  byId('pips').append(...pips);

  function updateTracker() {
    pips.forEach((pip, i) => pip.classList.toggle('used', i >= guessesLeft));
    byId('guesses').textContent = guessesLeft + (guessesLeft === 1 ? ' guess left' : ' guesses left');
  }

  function closeAnswer(restoreFocus = true) {
    if (current) {
      current.setAttribute('aria-expanded', 'false');
      if (restoreFocus) current.focus();
    }
    current = null;
    answer.hidden = true;
    guess.value = '';
  }

  function selectWord(button) {
    if (current === button) return closeAnswer();
    closeAnswer(false);
    current = button;
    button.setAttribute('aria-expanded', 'true');
    byId('selected').textContent = button.textContent;
    answer.hidden = false;
    feedback.textContent = '';
    guess.focus();
  }

  function reveal(button, className) {
    const word = document.createElement('span');
    word.className = className;
    word.textContent = remaining.get(button);
    button.replaceWith(word);
    remaining.delete(button);
  }

  answer.addEventListener('submit', event => {
    event.preventDefault();
    const value = guess.value.trim();
    if (!current || !value) return guess.focus();
    guessesLeft--;
    updateTracker();
    const correct = value.toLowerCase() === remaining.get(current).toLowerCase();
    feedback.classList.toggle('miss', !correct);
    if (correct) {
      reveal(current, 'solved');
      closeAnswer(false);
    }
    if (!remaining.size || !guessesLeft) {
      const won = !remaining.size;
      closeAnswer(false);
      for (const button of remaining.keys()) reveal(button, 'revealed');
      feedback.classList.toggle('miss', !won);
      feedback.textContent = won
        ? 'Every word restored. The poem is yours.'
        : 'All ten guesses used. The remaining words are revealed.';
      another.textContent = 'Play again →';
      another.focus();
    } else if (correct) {
      feedback.textContent = 'Correct. ' + byId('guesses').textContent + '.';
      remaining.keys().next().value.focus();
    } else {
      feedback.textContent = 'Try again. ' + byId('guesses').textContent + '.';
      guess.select();
      guess.focus();
    }
  });
  byId('cancel').addEventListener('click', () => closeAnswer());
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !dialog.open && current) closeAnswer();
  });

  function play({ poem, words, encryptedWordIndices }, caption, focus = true) {
    // Match server.js indices while keeping the original spaces, line breaks and punctuation.
    const tokens = Array.from(poem.matchAll(/[\w']+|[.,!?;"]/g));
    const indices = words
      ? words.map(word => tokens.findIndex(token => token[0].toLowerCase() === word))
      : encryptedWordIndices;
    if (!Array.isArray(indices) || !indices.length || indices.length > MAX_GUESSES ||
        indices.some(i => !Number.isInteger(i) || !tokens[i] || !/[a-z]/i.test(tokens[i][0]))) {
      throw new Error('This poem has no playable puzzle. Try another theme.');
    }

    // Build the new poem before replacing anything the player has worked on.
    const fragment = document.createDocumentFragment();
    const hidden = new Map();
    let cursor = 0;
    tokens.forEach((token, i) => {
      if (!indices.includes(i)) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'encrypted';
      button.setAttribute('aria-controls', 'answer');
      button.setAttribute('aria-expanded', 'false');
      button.textContent = encryptCaesarCipher(token[0], SHIFT);
      button.addEventListener('click', () => selectWord(button));
      hidden.set(button, token[0]);
      fragment.append(poem.slice(cursor, token.index), button);
      cursor = token.index + token[0].length;
    });
    fragment.append(poem.slice(cursor));

    closeAnswer(false);
    remaining.clear();
    hidden.forEach((word, button) => remaining.set(button, word));
    source.textContent = caption;
    feedback.textContent = '';
    another.textContent = 'Next poem →';
    guessesLeft = MAX_GUESSES;
    updateTracker();
    container.replaceChildren(fragment);
    container.classList.add('arrive');
    if (dialog.open) dialog.close();
    if (focus) source.focus();
  }

  function openPoem(index, focus = true) {
    bookIndex = index;
    play(collection[index], numerals[index] + '  ·  ' + titles[index], focus);
  }
  function nextPoem(focus) {
    openPoem((bookIndex + 1) % collection.length, focus);
  }
  const themes = titles.map((title, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    const numeral = document.createElement('span');
    numeral.textContent = numerals[i];
    button.append(numeral, title);
    button.addEventListener('click', () => {
      stopRequest();
      if (bookIndex === i) dialog.close();
      else openPoem(i);
    });
    byId('themes').append(button);
    return button;
  });
  container.addEventListener('animationend', () => container.classList.remove('arrive'));
  another.addEventListener('click', () => nextPoem());
  byId('custom').addEventListener('click', () => {
    themes.forEach((button, i) => button.setAttribute('aria-current', String(i === bookIndex)));
    dialog.showModal();
    themes[bookIndex < 0 ? 0 : bookIndex].focus();
  });

  function updateForm() {
    const sameTopic = failedTopic === theme.value.trim();
    generate.disabled = !!request || !liveAvailable || (sameTopic && failures >= 2);
    theme.readOnly = !!request;
    generate.textContent = request ? 'Writing…' : sameTopic && failures === 1 && liveAvailable ? 'Try again' : 'Generate poem';
    byId('theme').setAttribute('aria-busy', String(!!request));
    byId('local').hidden = !request && !notice.textContent;
  }
  function stopRequest() {
    if (request) notice.textContent = '';
    request?.abort();
    request = null;
    updateForm();
  }
  byId('dismiss').addEventListener('click', () => dialog.close());
  window.Poetry?.ready?.then(available => {
    liveAvailable = available;
    byId('live-writing').hidden = !available;
    updateForm();
  });
  dialog.addEventListener('close', stopRequest);
  byId('local').addEventListener('click', () => {
    stopRequest();
    nextPoem();
  });
  theme.addEventListener('input', () => {
    if (liveAvailable) notice.textContent = '';
    updateForm();
  });

  byId('theme').addEventListener('submit', async event => {
    event.preventDefault();
    const topic = theme.value.trim();
    if (request || !liveAvailable || !dialog.open || (failedTopic === topic && failures >= 2)) return;
    if (!topic || topic.split(/\s+/).length > 10) {
      notice.textContent = 'Enter a theme of one to ten words.';
      return theme.focus();
    }
    const controller = new AbortController();
    request = controller;
    notice.textContent = 'Writing your poem…';
    updateForm();
    try {
      const result = await window.Poetry.poem(topic, controller.signal);
      if (request !== controller || !dialog.open) return;
      play(result, 'Written for you');
      bookIndex = -1;
      failedTopic = undefined;
      failures = 0;
      notice.textContent = '';
      theme.value = '';
    } catch (error) {
      if (request !== controller || !dialog.open) return;
      if (error.retryable === false && error.code !== 'invalid_input') liveAvailable = false;
      failures = failedTopic === topic || error.code === 'invalid_input' ? 2 : 1;
      failedTopic = topic;
      notice.textContent = error.message + ' Your current poem is safe.' +
        (liveAvailable && failures >= 2 ? ' Choose another theme.' : '');
    } finally {
      if (request === controller) {
        request = null;
        updateForm();
        if (dialog.open) (generate.disabled ? theme : generate).focus();
      }
    }
  });

  nextPoem(false);
})();

