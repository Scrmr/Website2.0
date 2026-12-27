// probability.js

const ORDER4 = 4;
const MODELS = ['freq', 'order1', 'order4', 'ensemble'];

let userInputHistory = [];
let guessHistory     = [];
let freqCounts       = { a: 0, d: 0 };
let order1Table      = {};  // { 'a': {a,d}, 'd': {a,d} }
let order4Table      = {};  // { 'adda': {a,d}, ... }
let pending          = { freq: null, order1: null, order4: null, ensemble: null };
let correct          = { freq: 0, order1: 0, order4: 0, ensemble: 0 };
let attempts         = { freq: 0, order1: 0, order4: 0, ensemble: 0 };
let accuracyHistory  = { freq: [], order1: [], order4: [], ensemble: [] };

// Each model's chart type survives reset — user preference
const activeChart = { freq: 'accuracy', order1: 'accuracy', order4: 'accuracy', ensemble: 'accuracy' };
let showPredictions = false;

document.addEventListener('DOMContentLoaded', () => {

    // ------------------------------------------------------------------ //
    // Recording — called after pushing the new input to userInputHistory  //
    // ------------------------------------------------------------------ //

    function recordAll(history) {
        const curr = history[history.length - 1];

        freqCounts[curr]++;

        if (history.length >= 2) {
            const prev = history[history.length - 2];
            if (!order1Table[prev]) order1Table[prev] = { a: 0, d: 0 };
            order1Table[prev][curr]++;
        }

        if (history.length >= ORDER4 + 1) {
            const state = history.slice(-(ORDER4 + 1), -1).join('');
            if (!order4Table[state]) order4Table[state] = { a: 0, d: 0 };
            order4Table[state][curr]++;
        }
    }

    // ------------------------------------------------------------------ //
    // Estimation — returns {p, weight} or null                            //
    //   p      = P(next='a'), weight = |countA - countD|                 //
    //   null   = no data at all for this context                         //
    // ------------------------------------------------------------------ //

    function estimateFreq() {
        const total = freqCounts.a + freqCounts.d;
        if (total === 0) return null;
        return { p: freqCounts.a / total, weight: Math.abs(freqCounts.a - freqCounts.d) };
    }

    function estimateOrder1(history) {
        if (history.length === 0) return null;
        const counts = order1Table[history[history.length - 1]];
        if (!counts) return null;
        const total = counts.a + counts.d;
        if (total === 0) return null;
        return { p: counts.a / total, weight: Math.abs(counts.a - counts.d) };
    }

    function estimateOrder4(history) {
        if (history.length < ORDER4) return null;
        const counts = order4Table[history.slice(-ORDER4).join('')];
        if (!counts) return null;
        const total = counts.a + counts.d;
        if (total === 0) return null;
        return { p: counts.a / total, weight: Math.abs(counts.a - counts.d) };
    }

    // ------------------------------------------------------------------ //
    // Prediction — argmax on each model's estimate                        //
    // ------------------------------------------------------------------ //

    function predictFreq() {
        const est = estimateFreq();
        return est ? (est.p >= 0.5 ? 'a' : 'd') : null;
    }

    function predictOrder1(history) {
        const est = estimateOrder1(history);
        return est ? (est.p >= 0.5 ? 'a' : 'd') : null;
    }

    function predictOrder4(history) {
        const est = estimateOrder4(history);
        if (est) return est.p >= 0.5 ? 'a' : 'd';
        return predictFreq(); // unseen state — fall back to global frequency
    }

    function predictEnsemble(history) {
        const ests = [estimateFreq(), estimateOrder1(history), estimateOrder4(history)]
            .filter(e => e !== null && e.weight > 0);
        if (ests.length === 0) return predictFreq();
        const totalW    = ests.reduce((s, e) => s + e.weight, 0);
        const weightedP = ests.reduce((s, e) => s + e.weight * e.p, 0);
        return (weightedP / totalW) >= 0.5 ? 'a' : 'd';
    }

    // The SVG scales horizontally while the rules, numerals and dot stay crisp.
    // The gold band marks the original 45–55% target. The series itself stays
    // blank until this predictor has actually made a guess.
    function drawAccuracyChart(model) {
        const container = document.getElementById(model + 'Chart');
        const data = accuracyHistory[model];
        const last = data.at(-1);
        const line = last === undefined ? '' : data.map((value, i) =>
            `${(1000 * i / Math.max(1, data.length - 1)).toFixed(2)},${100 - value}`
        ).join(' ');
        const description = last === undefined
            ? 'No predictions scored yet.'
            : `${last}% accuracy. ${correct[model]} of ${attempts[model]} guesses correct.`;
        container.innerHTML = `
            <div class="plot ${last > 50 ? 'above' : 'below'}" role="img" aria-label="${description} Target 45 to 55 percent.">
                <div class="guide top"><span>100</span></div>
                <div class="guide middle"><span>50</span></div>
                <div class="guide base"><span>0</span></div>
                ${data.length > 1 ? `<svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">
                    <polyline points="${line}"/>
                </svg>` : ''}
                ${data.length ? `<span class="end" style="left:${data.length === 1 ? 50 : 100}%;top:${100 - last}%"></span>` : ''}
            </div>`;
    }

    // Each letter is the guess. Strike through misses so colour is optional.
    function drawHitMissStream(model) {
        const container = document.getElementById(model + 'Chart');
        const relevant = guessHistory.filter(e => e[model] !== null);
        if (relevant.length === 0) {
            container.innerHTML = '<p class="empty">No guesses yet</p>';
            return;
        }

        const blocks = relevant.map(e => {
            const hit = e[model] === e.user;
            const cls = hit ? 'hm-hit' : 'hm-miss';
            const guess = e[model].toUpperCase();
            const label = `${hit ? 'Hit' : 'Miss'}. Predicted ${guess}, actual ${e.user.toUpperCase()}.`;
            return `<span role="listitem" class="hm-block ${cls}" aria-label="${label}" title="${label}">${guess}</span>`;
        }).join('');

        const list = container.querySelector('.hm-stream');
        if (!list) {
            container.innerHTML = '<div class="hm-stream" role="list" aria-label="Predictions, with misses crossed out"></div>';
        }
        const stream = list || container.firstElementChild;
        stream.innerHTML = blocks;
        stream.scrollTop = stream.scrollHeight;
    }

    function updateChart(model) {
        if (activeChart[model] === 'accuracy') drawAccuracyChart(model);
        else drawHitMissStream(model);
    }

    function updateAllCharts() {
        MODELS.forEach(updateChart);
    }

    // ------------------------------------------------------------------ //
    // Chart toggle buttons                                                 //
    // ------------------------------------------------------------------ //

    document.querySelectorAll('.chart-btn').forEach(btn => {
        btn.addEventListener('click', function () {
            const model = this.dataset.model;
            activeChart[model] = this.dataset.chart;
            document.querySelectorAll(`.chart-btn[data-model="${model}"]`).forEach(b => {
                b.setAttribute('aria-pressed', String(b === this));
            });
            updateChart(model);
        });
    });

    // ------------------------------------------------------------------ //
    // Predictions toggle                                                   //
    // ------------------------------------------------------------------ //

    document.getElementById('togglePredictions').addEventListener('click', function () {
        showPredictions = !showPredictions;
        document.querySelectorAll('.next-guess-row').forEach(el => {
            el.hidden = !showPredictions;
        });
        this.setAttribute('aria-pressed', String(showPredictions));
        this.textContent = showPredictions ? 'Hide predictions' : 'Show predictions';
    });

    // ------------------------------------------------------------------ //
    // Reset                                                                //
    // ------------------------------------------------------------------ //

    document.getElementById('resetButton').addEventListener('click', function () {
        userInputHistory = [];
        guessHistory     = [];
        freqCounts       = { a: 0, d: 0 };
        order1Table      = {};
        order4Table      = {};
        pending          = { freq: null, order1: null, order4: null, ensemble: null };
        correct          = { freq: 0, order1: 0, order4: 0, ensemble: 0 };
        attempts         = { freq: 0, order1: 0, order4: 0, ensemble: 0 };
        accuracyHistory  = { freq: [], order1: [], order4: [], ensemble: [] };

        updatePressCount();
        MODELS.forEach(model => {
            document.getElementById(model + 'Accuracy').textContent = '—';
            document.getElementById(model + 'Guess').textContent    = '—';
        });
        updateAllCharts();
    });

    // ------------------------------------------------------------------ //
    // Main input handler                                                   //
    // ------------------------------------------------------------------ //

    function updatePressCount() {
        const n = userInputHistory.length;
        document.getElementById('buttonPressCount').textContent = String(n);
        document.getElementById('pressLabel').textContent = n === 1 ? 'press' : 'presses';
    }

    // Give physical keys and taps the same brief visual response.
    const releaseTimers = {};
    function showKey(input) {
        const key = document.getElementById('button' + input.toUpperCase());
        clearTimeout(releaseTimers[input]);
        key.classList.add('pressed');
        releaseTimers[input] = setTimeout(() => key.classList.remove('pressed'), 105);
    }

    function handleUserInput(input) {

        // Step 1: Score the predictions that were made before this press.
        // Each model is only scored when it actually made a (non-null) prediction.
        if (userInputHistory.length > 0) {
            MODELS.forEach(model => {
                if (pending[model] !== null) {
                    attempts[model]++;
                    if (pending[model] === input) correct[model]++;
                    const acc = Math.round((correct[model] / attempts[model]) * 100);
                    document.getElementById(model + 'Accuracy').textContent = acc + '%';
                    accuracyHistory[model].push(acc);
                }
            });

            guessHistory.push({
                freq:     pending.freq,
                order1:   pending.order1,
                order4:   pending.order4,
                ensemble: pending.ensemble,
                user:     input
            });

            updateAllCharts();
        }

        // Step 2: Record the new input into all model tables.
        userInputHistory.push(input);
        updatePressCount();
        showKey(input);
        recordAll(userInputHistory);

        // Step 3: Make new predictions for the next press.
        pending.freq     = predictFreq();
        pending.order1   = predictOrder1(userInputHistory);
        pending.order4   = predictOrder4(userInputHistory);
        pending.ensemble = predictEnsemble(userInputHistory);

        // Step 4: Display the predictions (row is hidden by default).
        MODELS.forEach(model => {
            document.getElementById(model + 'Guess').textContent = pending[model] ?? '—';
        });
    }

    // ------------------------------------------------------------------ //
    // Event listeners                                                      //
    // ------------------------------------------------------------------ //

    document.getElementById('buttonA').addEventListener('click', () => handleUserInput('a'));
    document.getElementById('buttonD').addEventListener('click', () => handleUserInput('d'));

    document.addEventListener('keypress', event => {
        if (event.key === 'a' || event.key === 'A')      handleUserInput('a');
        else if (event.key === 'd' || event.key === 'D') handleUserInput('d');
    });

    // Initialise all chart areas on load to show the empty state
    updateAllCharts();
});
