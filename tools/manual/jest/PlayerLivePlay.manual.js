/* eslint-env jest */
import PlayerCommandAdapter from '../../../src/ui/sessions/PlayerCommandAdapter.js';
import { createPlayerAuthorityTable } from '../../../tests/helpers/playerAuthority.js';

test('nine overlapping player commands commit independent intents without waiting for other animations', async () => {
  const table = await createPlayerAuthorityTable({ activeTurn: false, playerCount: 9 });
  try {
    const before = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const states = await Promise.all(
      table.players.map(({ connection }) =>
        connection.call('playerState', [{ presentationVersion: 1 }])
      )
    );
    const acknowledgementMs = [];
    const outcomes = await Promise.allSettled(
      table.players.map(async ({ connection, tokenId }, index) => {
        const startedAt = performance.now();
        const receipt = await new PlayerCommandAdapter({
          connection,
          getState: () => states[index],
        }).move(tokenId, { mapId: 'map-main', gridX: index + 1, gridY: 2 });
        acknowledgementMs.push(performance.now() - startedAt);
        return receipt;
      })
    );
    expect(
      outcomes.map((result) => (result.status === 'fulfilled' ? 'applied' : result.reason.code))
    ).toEqual(Array(table.players.length).fill('applied'));
    const orderedAcknowledgements = acknowledgementMs.sort((left, right) => left - right);
    expect(
      orderedAcknowledgements[Math.max(0, Math.ceil(orderedAcknowledgements.length * 0.95) - 1)]
    ).toBeLessThanOrEqual(2000);
    const committed = await table.dm.connection.call('readCharacters', [table.campaign.id]);
    const scene = JSON.parse(committed.scene);
    expect(committed.sceneRevision).toBe(before.sceneRevision + table.players.length);
    for (let index = 0; index < table.players.length; index++)
      expect(scene.creatures.find(({ id }) => id === `token-${index + 1}`)).toMatchObject({
        gridY: 2,
        pose: { kind: 'ground', world: { x: index + 1.5, z: 2.5 } },
      });
  } finally {
    await table.close();
  }
}, 30000);

test('nine simultaneous players receive compact authoritative movement acknowledgements within one second', async () => {
  const table = await createPlayerAuthorityTable({
    activeTurn: false,
    liveUpdates: true,
    playerCount: 9,
  });
  const subscriptions = [];
  try {
    const ready = table.players.map(
      (player) =>
        new Promise((resolve) => {
          subscriptions.push(
            player.connection.subscribe((event) => {
              if (event.type === 'connected') resolve();
            })
          );
        })
    );
    await Promise.all(ready);
    const states = await Promise.all(
      table.players.map((player) =>
        player.connection.call('playerState', [
          { presentationVersion: 1, observerTokenId: player.tokenId },
        ])
      )
    );
    const acknowledgements = table.players.map(
      (player) =>
        new Promise((resolve) => {
          subscriptions.push(
            player.connection.subscribe((event) => {
              if (event.type === 'command-accepted' && event.actorId === player.identity.id)
                resolve(performance.now());
            })
          );
        })
    );
    const startedAt = performance.now();
    const responses = table.players.map((player, index) =>
      player.connection.call('playerCommand', [
        table.campaign.id,
        {
          version: 1,
          commandId: crypto.randomUUID(),
          sceneRevision: states[index].sceneRevision,
          charactersRevision: states[index].revision,
          observerTokenId: player.tokenId,
          tokenId: player.tokenId,
          kind: 'move',
          payload: {
            target: { mapId: 'map-main', gridX: index + 1, gridY: 2 },
          },
        },
      ])
    );
    const times = (await Promise.all(acknowledgements))
      .map((at) => at - startedAt)
      .sort((a, b) => a - b);
    expect(times[Math.ceil(times.length * 0.95) - 1]).toBeLessThanOrEqual(1000);
    expect((await Promise.all(responses)).every(({ outcome }) => outcome === 'applied')).toBe(true);
  } finally {
    for (const unsubscribe of subscriptions) unsubscribe();
    await table.close();
  }
}, 30000);
