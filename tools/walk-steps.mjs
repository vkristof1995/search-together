/** The main paths, the same on every platform. Names are the English texts of the apps. */
export default async function ({ ui, step, until, state, admin, cid, home, sleep, kind, account }) {
  const pin = async (text) => (await state()).pins.find((p) => p.text === text);
  const me = async () => (await admin.call('GET', `/api/cases/${cid}/searchers`)).find((s) => s.name === 'Walker' || s.user?.name === 'Walker');
  await ui.place(home);

  await step('a stranger opens a search from a link', async () => {
    await ui.start(); await ui.see('Someone is missing', 20);
    await ui.link(`searchtogether://s/${cid}`); await ui.tap('Got it', 20); await ui.see('Search');
  });
  await step('joins and starts to search', async () => {
    await ui.tap('Search'); await ui.type('Your name', 'Walker'); await ui.tap('I accept the terms and the privacy notice'); await ui.tap('Join');
    await ui.see('How many of you are there?', 8); // by itself, without a second tap on Search
    await ui.tap('Start searching'); await ui.quiet?.();
    await ui.tap('Now I only search', 20); await ui.see('Finish');
    await until('the walk', me);
  });
  await step('reports something found', async () => {
    await ui.tap('Report'); await ui.tap('I found something'); await ui.type('What did you find?', 'red glove'); await ui.tap('Send');
    await until('the report', () => pin('red glove')); await ui.see('Finish');
  });
  await step('calls for help', async () => {
    await ui.tap('SOS'); await ui.see('Call 112'); await ui.type('What happened?', 'broken ankle'); await ui.tap('Send');
    await until('the call for help', async () => (await pin('broken ankle'))?.type === 'sos'); 
  });
  await step('writes in the chat', async () => {
    await ui.tap('Chat'); await ui.type('Message', 'hello from the wood'); await ui.tap('Send');
    await until('the message', async () => (await state()).messages.some((m) => m.text === 'hello from the wood')); await ui.close(); await ui.gone('Message'); await ui.see('Finish');
  });
  await step('finds a report and opens it', async () => {
    await ui.tap('Find a person, request, report…'); await ui.type('Name, word, phone number', 'glove'); await ui.tap('red glove');
    await ui.see('Clue, object');
  });
  await step('opens and closes the other pages', async () => {
    await ui.close(); await ui.see('Report');
    for (const [name, inside] of [['Map layers', 'Searched ground'], ['Notifications', 'Messages']]) {
      await ui.tap(name); await sleep(800);
      if (name === 'Map layers' && await ui.is('Satellite') && !await ui.is(inside)) await ui.tap(name); // on a phone it is a menu first
      await ui.see(inside); await ui.close(); await ui.gone(inside);
    }
  });
  await step('goes where somebody is needed', async () => {
    if (kind === 'ios') await ui.tap('Helen Smith').catch(() => {}); // the list is below the edge of a phone
    await ui.tap('Tasks'); await ui.tap('I’m going', 20); await ui.see('If you go, the team sees where you are until you are done.'); await ui.tap('I’m going');
    await until('the answer', async () => JSON.stringify((await state()).needs).includes('Walker'));
    await ui.gone('Tasks'); await ui.see('Directions'); await ui.see('SOS'); // only this is left, and what may be needed on the way
  });
  await step('sees everything again when they want to', async () => { await ui.tap('Show everything'); await ui.see('Tasks'); await ui.see('Directions'); });
  await step('has done it', async () => {
    await ui.tap('Done'); await ui.gone('Directions'); await until('that it is done', async () => !(await state()).needs.some((n) => n.people?.some((p) => p.name === 'Walker' && p.status === 'accepted')));
  });
  await step('comes back from the home screen', async () => { await ui.home(); await sleep(1500); await ui.front(); await ui.see('Finish'); });
  await step('finishes the walk', async () => {
    await ui.tap('Finish'); await sleep(800); await ui.tap('Finish'); await ui.see('Search', 15); await until('the end of the walk', async () => !await me());
  });
  await step('decides a report as one of the team, and sends somebody there', async () => {
    const { user_id } = await pin('red glove'); account(user_id); await admin.call('POST', `/api/cases/${cid}/roles`, { user_id, role: 'moderator' });
    for (let i = 0; i < 8; i++) { if (await ui.is('Got it')) { await ui.tap('Got it'); break; } await sleep(1000); } // whoever is new in the team is told what to do
    // On the first screen the most urgent waits first, and can be decided there.
    await ui.see('broken ankle');
    const next = (await state()).pins.filter((p) => p.status === 'open' && ['danger', 'sighting'].includes(p.type)).sort((a, b) => b.t - a.t)[0];
    await ui.tap(`Confirm: ${next.text}`); await until('the decision on the first screen', async () => (await pin(next.text)).status === 'verified');
    // One tap leaves only what waits for the team on the map, another brings the rest back.
    const waiting = async () => { const d = await state(); return `Waits for a decision · ${d.pins.filter((p) => p.status === 'open' && !p.hidden && !p.same_as && p.lat != null).length + d.needs.filter((n) => n.status === 'open').length}`; };
    await ui.tap('Map layers'); await ui.tap(await waiting()); await ui.gone('Searched ground'); await ui.see(await waiting()); await ui.tap(await waiting()); await ui.gone(await waiting());
    await ui.tap('Find a person, request, report…', 20); await ui.type('Name, word, phone number', 'glove'); await ui.tap('red glove');
    await ui.see('Directions'); await ui.tap('New task here'); await ui.type('What should they do there?', 'look around the glove'); await ui.tap('Find somebody');
    await until('the task', async () => (await state()).needs.some((n) => n.text === 'look around the glove'));
    if (!await ui.is('Confirm')) { await ui.close(); await ui.tap('Find a person, request, report…', 20); await ui.type('Name, word, phone number', 'glove'); await ui.tap('red glove'); }
    await ui.tap('Confirm'); await until('the decision', async () => (await pin('red glove')).status === 'verified');
  });
}
