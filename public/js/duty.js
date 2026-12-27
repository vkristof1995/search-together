// While somebody is available, the team sees where they are. Only the last place is sent, and only while this page is open;
// a running search tells it by itself. The apps do the same with the screen off.
import { S, api } from './core.js';
import { gpsProblem, track } from './track.js';

export const duty = { pos: null, moved: () => {} };
let watch = null, sent = 0, every = 15_000, sending = false;

export const myOffer = () => S.data?.offers.find((o) => o.mine);
export function followDuty() {
  const want = !!myOffer()?.ready && S.data.case.status === 'active' && !track.on && !document.hidden && !gpsProblem();
  if (want === (watch !== null)) return;
  if (want) { sent = 0; watch = navigator.geolocation.watchPosition(keep, () => {}, { enableHighAccuracy: true, maximumAge: 10_000 }); return; }
  navigator.geolocation.clearWatch(watch);
  watch = null; duty.pos = null;
  if (!track.on) duty.moved();
}
async function keep({ coords: c }) {
  duty.pos = { lat: c.latitude, lng: c.longitude };
  duty.moved();
  if (sending || Date.now() - sent < every) return;
  sending = true;
  // Without signal nothing is kept: an old place would be of no use to the team.
  try { every = (await api('POST', `/api/cases/${S.caseId}/here`, duty.pos)).every; sent = Date.now(); } catch (e) { console.warn('Place not sent:', e.message); sent = Date.now(); } finally { sending = false; }
}
document.addEventListener('visibilitychange', followDuty);
