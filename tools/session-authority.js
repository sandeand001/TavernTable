const { DatabaseSync } = require('node:sqlite');
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { playerRoomVisitEntries } = require('./player-room-visits.js');
const {
  defaultMenuAppearance,
  MenuAppearanceError,
  validateMenuAppearanceChange,
  validateMenuAppearanceReceipt,
} = require('../src/config/MenuAppearance.js');

const digest = (value) => createHash('sha256').update(value).digest('hex');
const denied = (message = 'This operation requires the DM') =>
  Object.assign(new Error(message), { status: 403 });

class SessionAuthority {
  constructor({ filename, hostKey, now = Date.now, sessionTtlMs = 43200000 }) {
    if (hostKey !== null && (typeof hostKey !== 'string' || hostKey.length < 16))
      throw new Error('The host access key is invalid');
    this.hostHash = hostKey === null ? null : Buffer.from(digest(hostKey), 'hex');
    this.now = now;
    this.sessionTtlMs = sessionTtlMs;
    this.sessions = new Map();
    this.database = new DatabaseSync(filename);
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS players (
        id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, name TEXT NOT NULL,
        invite_hash TEXT NOT NULL UNIQUE, revoked INTEGER NOT NULL DEFAULT 0,
        generation INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS assignments (
        player_id TEXT NOT NULL REFERENCES players(id),
        character_id TEXT NOT NULL,
        PRIMARY KEY(player_id, character_id)
      );
      CREATE TABLE IF NOT EXISTS published_maps (
        campaign_id TEXT NOT NULL, map_id TEXT NOT NULL,
        PRIMARY KEY(campaign_id, map_id)
      );
      CREATE TABLE IF NOT EXISTS player_rooms (
        player_id TEXT NOT NULL REFERENCES players(id), map_id TEXT NOT NULL,
        PRIMARY KEY(player_id, map_id)
      );
      CREATE TABLE IF NOT EXISTS placement_grants (
        id TEXT PRIMARY KEY,
        player_id TEXT NOT NULL REFERENCES players(id),
        character_id TEXT NOT NULL,
        map_id TEXT NOT NULL,
        grid_x INTEGER NOT NULL,
        grid_y INTEGER NOT NULL,
        surface_id TEXT,
        area INTEGER NOT NULL DEFAULT 0,
        UNIQUE(player_id, character_id)
      );
      CREATE TABLE IF NOT EXISTS user_appearance (
        identity TEXT PRIMARY KEY, preferences TEXT NOT NULL
      );
    `);
    if (
      !this.database
        .prepare('PRAGMA table_info(placement_grants)')
        .all()
        .some((column) => column.name === 'area')
    )
      this.database.exec('ALTER TABLE placement_grants ADD COLUMN area INTEGER NOT NULL DEFAULT 0');
  }

  _pruneExpiredSessions(now = this.now()) {
    for (const [key, session] of this.sessions)
      if (session.expiresAt <= now) this.sessions.delete(key);
  }

  _issue(role, playerId = null, generation = null) {
    const issuedAt = this.now();
    this._pruneExpiredSessions(issuedAt);
    const token = randomBytes(32).toString('base64url');
    const session = {
      id: randomUUID(),
      role,
      playerId,
      generation,
      csrf: randomBytes(32).toString('base64url'),
      expiresAt: issuedAt + this.sessionTtlMs,
    };
    this.sessions.set(digest(token), session);
    return { token, session };
  }

  signInHost(key) {
    if (
      this.hostHash !== null &&
      (typeof key !== 'string' ||
        key.length > 512 ||
        !timingSafeEqual(this.hostHash, Buffer.from(digest(key), 'hex')))
    )
      throw Object.assign(new Error('The host access key is incorrect'), { status: 401 });
    return this._issue('dm');
  }

  join(invite) {
    if (typeof invite !== 'string' || invite.length > 512)
      throw Object.assign(new Error('The invitation is invalid or revoked'), { status: 401 });
    const player = this.database
      .prepare('SELECT id, generation FROM players WHERE invite_hash = ? AND revoked = 0')
      .get(digest(invite));
    if (!player)
      throw Object.assign(new Error('The invitation is invalid or revoked'), { status: 401 });
    return this._issue('player', player.id, player.generation);
  }

  authenticate(cookie, name = 'tt-session') {
    const now = this.now();
    this._pruneExpiredSessions(now);
    const token = (cookie || '')
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(name + '='))
      ?.slice(name.length + 1);
    if (!token) return null;
    const key = digest(token);
    const session = this.sessions.get(key);
    if (!session) return null;
    if (
      session.expiresAt <= now ||
      (session.role === 'player' &&
        this._player(session.playerId)?.generation !== session.generation)
    ) {
      this.sessions.delete(key);
      return null;
    }
    return session;
  }

  logout(cookie, name = 'tt-session') {
    const token = (cookie || '')
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(name + '='))
      ?.slice(name.length + 1);
    if (token) this.sessions.delete(digest(token));
  }

  cookie(token, secure = false, name = 'tt-session') {
    return `${name}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(this.sessionTtlMs / 1000)}${secure ? '; Secure' : ''}`;
  }

  _player(id) {
    return this.database
      .prepare(
        'SELECT id, campaign_id AS campaignId, name, generation FROM players WHERE id = ? AND revoked = 0'
      )
      .get(id);
  }

  _assertSession(session) {
    const now = this.now();
    this._pruneExpiredSessions(now);
    if (!session || session.expiresAt <= now || ![...this.sessions.values()].includes(session))
      throw Object.assign(new Error('Sign in as the host or join with a private invitation'), {
        status: 401,
      });
  }

  profile(session) {
    this._assertSession(session);
    if (session.role === 'dm') return { id: session.id, role: 'dm', csrf: session.csrf };
    const player = this._player(session.playerId);
    if (!player || player.generation !== session.generation)
      throw denied('This invitation was revoked');
    return {
      id: session.id,
      role: 'player',
      csrf: session.csrf,
      playerId: player.id,
      campaignId: player.campaignId,
      name: player.name,
      characterIds: this.ownedCharacterIds(session),
    };
  }

  requireDM(session) {
    if (this.profile(session).role !== 'dm') throw denied();
  }

  getAppearance(session) {
    const profile = this.profile(session);
    const identity = profile.role === 'dm' ? 'host' : `player:${profile.playerId}`;
    const row = this.database
      .prepare('SELECT preferences FROM user_appearance WHERE identity = ?')
      .get(identity);
    if (!row) return { version: 1, revision: 0, appearance: defaultMenuAppearance() };
    try {
      return validateMenuAppearanceReceipt(JSON.parse(row.preferences));
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof MenuAppearanceError)) throw error;
      throw Object.assign(new Error('Stored account appearance is invalid.', { cause: error }), {
        status: 500,
      });
    }
  }

  saveAppearance(session, input) {
    const profile = this.profile(session);
    const identity = profile.role === 'dm' ? 'host' : `player:${profile.playerId}`;
    let change;
    try {
      change = validateMenuAppearanceChange(input);
    } catch (error) {
      if (!(error instanceof MenuAppearanceError)) throw error;
      throw Object.assign(error, { status: 400, code: 'invalid-appearance-settings' });
    }
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const current = this.getAppearance(session);
      if (current.revision !== change.revision)
        throw Object.assign(
          new Error('Appearance changed in another window. Reload before saving.'),
          {
            status: 409,
            code: 'appearance-conflict',
          }
        );
      const saved = { version: 1, revision: current.revision + 1, appearance: change.appearance };
      this.database
        .prepare(
          'INSERT INTO user_appearance (identity, preferences) VALUES (?, ?) ON CONFLICT(identity) DO UPDATE SET preferences = excluded.preferences'
        )
        .run(identity, JSON.stringify(saved));
      this.database.exec('COMMIT');
      return saved;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  createInvite(session, campaignId, name, playerId = null) {
    this.requireDM(session);
    if (
      typeof campaignId !== 'string' ||
      !campaignId ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.trim().length > 80
    )
      throw new Error('A player invitation needs a campaign and a name of at most 80 characters');
    const existing = playerId
      ? this.database
          .prepare('SELECT campaign_id AS campaignId FROM players WHERE id = ?')
          .get(playerId)
      : null;
    if (playerId && existing?.campaignId !== campaignId)
      throw new Error('The player does not belong to this campaign');
    const id = playerId || randomUUID();
    const invite = randomBytes(32).toString('base64url');
    this.database
      .prepare(
        `
      INSERT INTO players(id, campaign_id, name, invite_hash, revoked) VALUES (?, ?, ?, ?, 0)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, invite_hash = excluded.invite_hash,
        revoked = 0, generation = players.generation + 1
    `
      )
      .run(id, campaignId, name.trim(), digest(invite));
    this._invalidatePlayer(id);
    return { id, name: name.trim(), invite };
  }

  _invalidatePlayer(playerId) {
    for (const [key, session] of this.sessions)
      if (session.playerId === playerId) this.sessions.delete(key);
  }

  revokeInvite(session, campaignId, playerId) {
    this.requireDM(session);
    const changed = this.database
      .prepare('UPDATE players SET revoked = 1 WHERE id = ? AND campaign_id = ?')
      .run(playerId, campaignId);
    if (!changed.changes) throw new Error('The player invitation was not found');
    this._invalidatePlayer(playerId);
    return { revoked: true };
  }

  assignCharacter(session, campaignId, playerId, characterId, assigned) {
    this.requireDM(session);
    if (
      this._player(playerId)?.campaignId !== campaignId ||
      typeof characterId !== 'string' ||
      !characterId ||
      typeof assigned !== 'boolean'
    )
      throw new Error('Choose a player and saved character in this campaign');
    if (assigned)
      this.database
        .prepare('INSERT OR IGNORE INTO assignments(player_id, character_id) VALUES (?, ?)')
        .run(playerId, characterId);
    else {
      this.database.exec('BEGIN IMMEDIATE');
      try {
        this.database
          .prepare('DELETE FROM assignments WHERE player_id = ? AND character_id = ?')
          .run(playerId, characterId);
        this.database
          .prepare('DELETE FROM placement_grants WHERE player_id = ? AND character_id = ?')
          .run(playerId, characterId);
        this.database.exec('COMMIT');
      } catch (error) {
        try {
          this.database.exec('ROLLBACK');
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            'Character unassignment could not roll back'
          );
        }
        throw error;
      }
    }
    return { assigned };
  }

  ownedCharacterIds(session) {
    this._assertSession(session);
    if (session?.role !== 'player' || !this._player(session.playerId))
      throw denied('The player session is unavailable');
    return this.database
      .prepare(
        'SELECT character_id AS id FROM assignments WHERE player_id = ? ORDER BY character_id'
      )
      .all(session.playerId)
      .map((row) => row.id);
  }

  recordRoomVisits(campaignId, scene) {
    this.recordRoomVisitEntries(campaignId, playerRoomVisitEntries(scene));
  }

  recordRoomVisitEntries(campaignId, entries) {
    if (
      typeof campaignId !== 'string' ||
      !campaignId ||
      !Array.isArray(entries) ||
      entries.length > 10000 ||
      entries.some(
        (entry) =>
          !entry ||
          typeof entry.characterId !== 'string' ||
          !entry.characterId ||
          entry.characterId.length > 300 ||
          typeof entry.mapId !== 'string' ||
          !entry.mapId ||
          entry.mapId.length > 300
      )
    )
      throw new Error('Room discovery requires a valid campaign and character-room checkpoints');
    if (!entries.length) return;
    const insert = this.database.prepare(`
      INSERT OR IGNORE INTO player_rooms(player_id, map_id)
      SELECT players.id, ? FROM players
      JOIN assignments ON assignments.player_id = players.id
      WHERE players.campaign_id = ? AND assignments.character_id = ?
    `);
    this.database.exec('BEGIN IMMEDIATE');
    try {
      for (const { characterId, mapId } of entries) insert.run(mapId, campaignId, characterId);
      this.database.exec('COMMIT');
    } catch (error) {
      try {
        this.database.exec('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Room discovery could not roll back after an access database failure'
        );
      }
      throw error;
    }
  }

  visitedRoomIds(session) {
    const profile = this.profile(session);
    if (profile.role !== 'player') throw denied('Room discovery belongs to a player');
    return this.database
      .prepare('SELECT map_id AS id FROM player_rooms WHERE player_id = ? ORDER BY map_id')
      .all(profile.playerId)
      .map((row) => row.id);
  }

  grantPlacement(session, campaignId, playerId, characterId, destination) {
    this.requireDM(session);
    const assignment = this.database
      .prepare('SELECT 1 FROM assignments WHERE player_id = ? AND character_id = ?')
      .get(playerId, characterId);
    if (
      this._player(playerId)?.campaignId !== campaignId ||
      !assignment ||
      typeof destination?.mapId !== 'string' ||
      !destination.mapId ||
      (destination.area !== undefined && typeof destination.area !== 'boolean') ||
      (destination.area !== true &&
        (!Number.isInteger(destination.gridX) || !Number.isInteger(destination.gridY)))
    )
      throw new Error('Choose an assigned character and explicit placement destination');
    const id = randomUUID();
    this.database
      .prepare(
        'INSERT INTO placement_grants(id, player_id, character_id, map_id, grid_x, grid_y, surface_id, area) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(player_id, character_id) DO UPDATE SET id = excluded.id, map_id = excluded.map_id, grid_x = excluded.grid_x, grid_y = excluded.grid_y, surface_id = excluded.surface_id, area = excluded.area'
      )
      .run(
        id,
        playerId,
        characterId,
        destination.mapId,
        destination.gridX ?? 0,
        destination.gridY ?? 0,
        destination.surfaceId ?? null,
        Number(destination.area === true)
      );
    return {
      id,
      characterId,
      ...destination,
      gridX: destination.gridX ?? 0,
      gridY: destination.gridY ?? 0,
    };
  }

  revokePlacement(session, campaignId, playerId, characterId) {
    this.requireDM(session);
    if (this._player(playerId)?.campaignId !== campaignId || typeof characterId !== 'string')
      throw new Error('Choose a campaign player and character');
    this.database
      .prepare('DELETE FROM placement_grants WHERE player_id = ? AND character_id = ?')
      .run(playerId, characterId);
    return { characterId, revoked: true };
  }

  placementGrant(session, id) {
    const profile = this.profile(session);
    const row = this.database
      .prepare(
        'SELECT id, player_id AS playerId, character_id AS characterId, map_id AS mapId, grid_x AS gridX, grid_y AS gridY, surface_id AS surfaceId, area FROM placement_grants WHERE id = ?'
      )
      .get(id);
    if (
      profile.role !== 'player' ||
      row?.playerId !== profile.playerId ||
      !profile.characterIds.includes(row.characterId)
    )
      throw denied('This placement destination is not authorized');
    const { area, ...grant } = row;
    return area ? { ...grant, area: true } : grant;
  }

  placementGrants(session) {
    const profile = this.profile(session);
    if (profile.role !== 'player') throw denied();
    return this.database
      .prepare('SELECT id FROM placement_grants WHERE player_id = ?')
      .all(profile.playerId)
      .map(({ id }) => this.placementGrant(session, id));
  }

  publishMap(session, campaignId, mapId, published) {
    this.requireDM(session);
    if (typeof mapId !== 'string' || !mapId || typeof published !== 'boolean')
      throw new Error('Choose a map and its publication state');
    if (published)
      this.database
        .prepare('INSERT OR IGNORE INTO published_maps(campaign_id, map_id) VALUES (?, ?)')
        .run(campaignId, mapId);
    else
      this.database
        .prepare('DELETE FROM published_maps WHERE campaign_id = ? AND map_id = ?')
        .run(campaignId, mapId);
    return { published };
  }

  publishedMapIds(campaignId) {
    return this.database
      .prepare('SELECT map_id AS id FROM published_maps WHERE campaign_id = ? ORDER BY map_id')
      .all(campaignId)
      .map((row) => row.id);
  }

  summary(session, campaignId) {
    this.requireDM(session);
    return {
      players: this.database
        .prepare('SELECT id, name, revoked FROM players WHERE campaign_id = ? ORDER BY name')
        .all(campaignId)
        .map((player) => ({
          ...player,
          revoked: !!player.revoked,
          characterIds: this.database
            .prepare(
              'SELECT character_id AS id FROM assignments WHERE player_id = ? ORDER BY character_id'
            )
            .all(player.id)
            .map((row) => row.id),
          placementGrants: this.database
            .prepare(
              'SELECT id, character_id AS characterId, map_id AS mapId, grid_x AS gridX, grid_y AS gridY, surface_id AS surfaceId, area FROM placement_grants WHERE player_id = ?'
            )
            .all(player.id)
            .map(({ area, ...grant }) => (area ? { ...grant, area: true } : grant)),
        })),
      publishedMapIds: this.publishedMapIds(campaignId),
    };
  }

  close() {
    this.sessions.clear();
    this.database.close();
  }
}

module.exports = { SessionAuthority };
