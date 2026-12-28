// Live positions matter less than a server that keeps up. When it is busy, the phones are asked to collect their points and
// send them together, and only if that is not enough are some uploads turned away for a while. Nothing is lost, the phones
// keep every point. Calls for help, reports, messages and everything else are never slowed down.
import { performance } from 'node:perf_hooks';

const EVERY = 10_000; // how often the load is looked at
const CALM = 0.5, BUSY = 0.7, FULL = 0.9; // share of the time the server was working
const CROWDED = 8000; // what the phones do by themselves, so asking for less than this changes nothing
export const LONGEST = 120_000; // after three minutes without news somebody counts as lost
const MOST = LONGEST / CROWDED;

export function createLoad({ log = () => {}, random = Math.random } = {}) {
  let slow = 1, refuse = 0, before = performance.eventLoopUtilization(), told = false;
  // Up fast, down slowly, otherwise everybody would come back at once.
  const learn = (busy) => {
    if (busy > BUSY) slow = Math.min(MOST, slow * (busy > FULL ? 2 : 1.4));
    else if (busy < CALM) slow = Math.max(1, slow * 0.85);
    if (busy > FULL && slow === MOST) refuse = Math.min(0.9, refuse + 0.3);
    else if (busy < BUSY) refuse = Math.max(0, refuse - 0.1);
    if (told !== slow > 2) { told = !told; log(told ? 'Busy: the phones are asked to send less often' : 'Not busy any more'); }
  };
  const timer = setInterval(() => {
    const at = performance.eventLoopUtilization();
    learn(performance.eventLoopUtilization(at, before).utilization);
    before = at;
  }, EVERY).unref();
  const stretch = (ms) => (slow > 1 ? Math.max(ms, CROWDED) * slow : ms);
  return {
    learn,
    // How long to wait until the next upload. Not the same for everybody, so that they do not come together.
    every: (ms) => { const want = stretch(ms); return want < CROWDED ? want : Math.round(Math.min(LONGEST, want * (0.85 + random() * 0.3))); },
    // On the way to where help is needed: at least once a minute, whatever happens.
    going: (ms) => Math.round(Math.min(55_000, ms * slow)),
    // How long the others wait for the next positions.
    news: (ms) => Math.min(60_000, ms * slow),
    // Seconds to wait if this upload is not taken now, otherwise 0.
    refused: () => (random() < refuse ? 30 + Math.floor(random() * 90) : 0),
    stop: () => clearInterval(timer),
  };
}
