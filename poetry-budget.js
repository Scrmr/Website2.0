// One ledger for both games, all server versions and all instances. Reservations
// are not refunded, even on timeout: the upstream might have billed the request.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Six eight-line climbs per minute site-wide, with room for a sustained
// ten choices per minute on one connection. Both games share the limits.
const PER_MINUTE = 48;
const PER_VISITOR_HOUR = 600;
const PER_DAY = 1200;
const MONTHLY_MICROS = 2_000_000;
const ALERT_MICROS = 500_000;
const visitorOK = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const monthOf = ms => new Date(ms).toISOString().slice(0, 7);
const unavailable = () => ({ allowed: false, retryAfter: 60, unavailable: true });

// Standard gpt-6-luna only. In millionths of a US dollar, $0.10/M input
// and $0.50/M output. Budget a token per UTF-8 byte of the entire serialized
// request plus a framing allowance and all 256 output tokens. Round up.
function costMicros(inputBytes) {
  return Math.ceil((inputBytes + 512 + 5 * 256) / 10);
}

function validLedger(state, now) {
  if (!state || state.version !== 1 || !Number.isSafeInteger(state.reservedMicros) ||
      state.reservedMicros > MONTHLY_MICROS || !Array.isArray(state.attempts) ||
      !state.attempts.length || state.attempts.length > PER_DAY) return false;
  let last = 0;
  let currentAttempts = 0;
  for (const item of state.attempts) {
    if (!Array.isArray(item) || item.length !== 2 || !visitorOK(item[1])) return false;
    const at = item[0];
    if (!Number.isSafeInteger(at) || at < last || at > now) return false;
    if (monthOf(at) === state.month) currentAttempts++;
    last = at;
  }
  return state.month === monthOf(last) &&
    state.reservedMicros >= currentAttempts * costMicros(1);
}

// A storage conflict can replay this function. It must never mutate the
// snapshot or log an alert before the conditional write succeeds.
function decide(snapshot, now, visitor, charge) {
  if (snapshot !== null && !validLedger(snapshot, now)) {
    return { state: null, result: unavailable() };
  }
  const month = monthOf(now);
  const before = snapshot?.month === month ? snapshot.reservedMicros : 0;
  const after = before + charge;
  // Preserve rolling windows even when the UTC month changes.
  const day = (snapshot?.attempts ?? []).filter(([at]) => at > now - DAY);
  const minute = day.filter(([at]) => at > now - MINUTE);
  const hour = day.filter(([at, id]) => id === visitor && at > now - HOUR);
  let unblock = now;
  if (after > MONTHLY_MICROS) {
    const date = new Date(now);
    unblock = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }
  for (const [entries, limit, window] of [
    [minute, PER_MINUTE, MINUTE], [hour, PER_VISITOR_HOUR, HOUR], [day, PER_DAY, DAY],
  ]) {
    if (entries.length >= limit) unblock = Math.max(unblock, entries.at(-limit)[0] + window);
  }
  if (unblock > now) {
    return { state: null, result: { allowed: false, retryAfter: Math.ceil((unblock - now) / 1000) } };
  }
  day.push([now, visitor]);
  return {
    state: { version: 1, month, reservedMicros: after, attempts: day },
    result: {
      allowed: true, reservedMicros: charge, monthlyMicros: after,
      alert: before < ALERT_MICROS && after >= ALERT_MICROS,
    },
  };
}

export function createPoetryBudget({ store, now = Date.now }) {
  return {
    async reserve(visitorId, inputBytes) {
      if (!visitorOK(visitorId) || !Number.isSafeInteger(inputBytes) ||
          inputBytes < 1 || inputBytes > 4096) return unavailable();
      try {
        const charge = costMicros(inputBytes);
        // A competing writer may have committed a newer timestamp. Recompute
        // each rolling window against the clock for this particular read.
        let at;
        const result = await store.update(state => {
          at = now();
          if (!Number.isSafeInteger(at) || at < 0) return { state: null, result: unavailable() };
          return decide(state, at, visitorId, charge);
        });
        if (result?.allowed === false && Number.isSafeInteger(result.retryAfter) &&
            result.retryAfter > 0) return result;
        if (!Number.isSafeInteger(at) || result?.allowed !== true || result.reservedMicros !== charge ||
            !Number.isSafeInteger(result.monthlyMicros) ||
            result.monthlyMicros < charge || result.monthlyMicros > MONTHLY_MICROS) return unavailable();
        if (result.alert) console.warn('Poetry budget: monthly reservations reached USD 0.50');
        // Do not send a new month's request against a previous month's reservation.
        return monthOf(now()) === monthOf(at) ? result : unavailable();
      } catch {
        // No storage, ambiguous write, or malformed response: no paid call.
        return unavailable();
      }
    },
  };
}
