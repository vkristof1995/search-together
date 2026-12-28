// While somebody is available, or on the way to where they were asked to go, the team sees where they are. Only the last place is sent, and only while this page is open;
// a running search tells it by itself. The apps do the same with the screen off.
import { S, api } from './core.js';
import { gpsProblem, track } from './track.js';
import { roughly } from '../geo.js';

export const duty = { pos: null, moved: () => {} };
let watch = null, exact = false, sent = 0, every = 15_000, sending = false;

export const myOffer = () => S.data?.offers.find((o) => o.mine);
// What I was asked to do: the one I said yes to, otherwise the newest.
export const myJob = () => S.data?.needs.find((n) => n.mine?.status === 'accepted') ?? S.data?.needs.find((n) => n.mine);
export const myPlace = () => track.pos ?? duty.pos ?? (myOffer()?.ready ? myOffer() : null);
export function followDuty() {
  const want = (!!myOffer()?.ready || myJob()?.mine.status === 'accepted') && S.data.case.status === 'active' && !track.on && !document.hidden && !gpsProblem();
  // Whoever only waits is asked for a rough place, and only that leaves the phone. On the way the team needs to know exactly.
  const going = myJob()?.mine.status === 'accepted';
  if (want === (watch !== null) && (!want || going === exact)) return;
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  if (want) { sent = 0; exact = going; watch = navigator.geolocation.watchPosition(keep, () => {}, { enableHighAccuracy: going, maximumAge: going ? 10_000 : 5 * 60_000 }); return; }
  watch = null; duty.pos = null;
  if (!track.on) duty.moved();
}
async function keep({ coords: c }) {
  duty.pos = { lat: c.latitude, lng: c.longitude };
  duty.moved();
  if (sending || Date.now() - sent < every) return;
  sending = true;
  // Without signal nothing is kept: an old place would be of no use to the team.
  try { every = (await api('POST', `/api/cases/${S.caseId}/here`, exact ? duty.pos : roughly(duty.pos))).every; sent = Date.now(); } catch (e) { console.warn('Place not sent:', e.message); sent = Date.now(); } finally { sending = false; }
}
document.addEventListener('visibilitychange', followDuty);
