// @ts-check
import { supportedEditions } from '../rules/editions.js';
import { DICE_MODES } from '../config/DicePreferences.js';
import {
  CHARACTER_IMAGE_TYPES,
  CHARACTER_IMAGE_FIELDS,
  CHARACTER_IMAGE_FILE_LIMIT,
} from '../config/characters/CharacterImages.js';

export const CLOUD_IMAGE_PIXEL_LIMIT = 16000000;
export const CLOUD_IMAGE_DIMENSION_LIMIT = 8192;
export const CLOUD_BACKUP_BYTE_LIMIT = 128000000;
export const CLOUD_BACKUP_BYTES_HEADER = 'X-TavernTable-Backup-Bytes';
export const CLOUD_BACKUP_DIGEST_HEADER = 'X-TavernTable-Backup-SHA256';
export const CLOUD_IMPORT_CHUNK_BYTES = 1024 * 1024;
export const CLOUD_BACKUP_INTERVAL_MS = 300000;
export const CLOUD_BACKUP_RETAIN = 20;
export const CLOUD_LIVE_WARNING_MS = 55 * 60 * 1000;
export const CLOUD_LIVE_INACTIVITY_MS = 60 * 60 * 1000;
export const CLOUD_LIVE_DISCONNECT_GRACE_MS = 15 * 60 * 1000;
export const CLOUD_STREAM_LEASE_MS = 90 * 1000;
export const CLOUD_LIVE_PRESENCE_COALESCE_MS = 60 * 1000;
// Keep headroom for minute-clamped background ACKs inside the 90-second proof lease.
export const CLOUD_LIVE_ACK_COALESCE_MS = 30 * 1000;
export const CLOUD_LIVE_ACK_INTERVAL_MS = 25000;
export const CLOUD_LIVE_CONNECTION_HEADER = 'X-TavernTable-Live-Connection';
export const CLOUD_FREE_ROAM_MOVE_LIMIT = 48;

export const isCloudUUID = (value) =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const CLOUD_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CLOUD_CAMPAIGN_TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const isCloudDigest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const isCloudAccessGeneration = (value) => Number.isSafeInteger(value) && value >= 0;
export const CLOUD_ACCESS_SEAT_HEADER = 'X-TavernTable-Seat';
export const CLOUD_ACCESS_GENERATION_HEADER = 'X-TavernTable-Access-Generation';

export function validCloudMovementDelta(previous, delta, nextState) {
  const count = delta.generation - delta.baseGeneration;
  if (!Object.hasOwn(delta, 'movementBatch')) return count === 1;
  return (
    delta.movementBatch === true &&
    count > 1 &&
    count <= CLOUD_FREE_ROAM_MOVE_LIMIT &&
    isCloudAccessGeneration(nextState?.sceneRevision) &&
    nextState.sceneRevision - previous.state.sceneRevision === count &&
    nextState.revision === previous.state.revision
  );
}

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, names) =>
  Object.keys(value).length === names.length &&
  Object.keys(value).every((key) => names.includes(key));

export function isCloudLiveSession(value) {
  if (
    !record(value) ||
    !keys(value, [
      'version',
      'campaignId',
      'generation',
      'sessionId',
      'state',
      'startedAt',
      'lastMeaningfulAt',
      'pausedAt',
      'pauseReason',
    ]) ||
    value.version !== 1 ||
    !isCloudUUID(value.campaignId) ||
    !Number.isSafeInteger(value.generation) ||
    value.generation < 0 ||
    !['paused', 'live'].includes(value.state)
  )
    return false;
  if (value.sessionId === null)
    return (
      value.generation === 0 &&
      value.state === 'paused' &&
      value.startedAt === null &&
      value.lastMeaningfulAt === null &&
      value.pausedAt === null &&
      value.pauseReason === 'not-started'
    );
  if (
    !isCloudUUID(value.sessionId) ||
    value.generation < 1 ||
    typeof value.startedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.startedAt)) ||
    typeof value.lastMeaningfulAt !== 'string' ||
    !Number.isFinite(Date.parse(value.lastMeaningfulAt)) ||
    Date.parse(value.lastMeaningfulAt) < Date.parse(value.startedAt) ||
    !Number.isFinite(
      new Date(Date.parse(value.lastMeaningfulAt) + CLOUD_LIVE_INACTIVITY_MS).getTime()
    )
  )
    return false;
  return value.state === 'live'
    ? value.pausedAt === null && value.pauseReason === null
    : value.generation > 1 &&
        ['owner-end', 'inactivity', 'disconnected'].includes(value.pauseReason) &&
        typeof value.pausedAt === 'string' &&
        Number.isFinite(Date.parse(value.pausedAt)) &&
        Date.parse(value.pausedAt) >= Date.parse(value.lastMeaningfulAt) &&
        (value.pauseReason !== 'inactivity' ||
          Date.parse(value.pausedAt) ===
            Date.parse(value.lastMeaningfulAt) + CLOUD_LIVE_INACTIVITY_MS);
}

export function isCloudLiveAccess(value) {
  return (
    record(value) &&
    keys(value, ['version', 'session', 'participant']) &&
    value.version === 1 &&
    isCloudLiveSession(value.session) &&
    value.session.state === 'live' &&
    isCloudParticipantAccess(value.participant) &&
    value.participant.access.campaignId === value.session.campaignId
  );
}

export function isCloudLivePresenceAcknowledgement(value) {
  return (
    record(value) &&
    keys(value, ['version', 'connectionId', 'expiresAt']) &&
    value.version === 1 &&
    isCloudUUID(value.connectionId) &&
    Number.isSafeInteger(value.expiresAt) &&
    value.expiresAt > 0
  );
}

export function isCloudLivePresenceClosure(value) {
  return (
    record(value) &&
    keys(value, ['version', 'connectionId', 'closed', 'transportClosed']) &&
    value.version === 1 &&
    isCloudUUID(value.connectionId) &&
    typeof value.closed === 'boolean' &&
    typeof value.transportClosed === 'boolean'
  );
}

export function cloudLiveStatus(session, now, disconnectedAt = null) {
  if (
    !isCloudLiveSession(session) ||
    !Number.isFinite(now) ||
    !Number.isFinite(new Date(now).getTime())
  )
    throw new Error('Live status requires verified session state and a valid server clock');
  const observed = Math.max(
    now,
    Date.parse(session.pausedAt ?? session.lastMeaningfulAt ?? '1970-01-01T00:00:00.000Z')
  );
  const live = session.state === 'live';
  const last = Date.parse(session.lastMeaningfulAt);
  if (
    disconnectedAt !== null &&
    (typeof disconnectedAt !== 'string' ||
      !Number.isFinite(Date.parse(disconnectedAt)) ||
      !Number.isFinite(
        new Date(Date.parse(disconnectedAt) + CLOUD_LIVE_DISCONNECT_GRACE_MS).getTime()
      ) ||
      Date.parse(disconnectedAt) < Date.parse(session.startedAt) ||
      Date.parse(disconnectedAt) > observed)
  )
    throw new Error('Live status requires verified disconnected-presence timing');
  const graceUntil =
    live && disconnectedAt !== null
      ? new Date(Date.parse(disconnectedAt) + CLOUD_LIVE_DISCONNECT_GRACE_MS).toISOString()
      : null;
  const pauseAt = live
    ? new Date(
        Math.min(
          last + CLOUD_LIVE_INACTIVITY_MS,
          graceUntil === null ? Infinity : Date.parse(graceUntil)
        )
      ).toISOString()
    : null;
  if (live && observed >= Date.parse(pauseAt))
    throw new Error('Evaluate the expired live game before publishing its status');
  return {
    version: 1,
    session,
    activity: {
      observedAt: new Date(observed).toISOString(),
      warningAt: live ? new Date(last + CLOUD_LIVE_WARNING_MS).toISOString() : null,
      pauseAt,
      disconnectedAt: live ? disconnectedAt : null,
      graceUntil,
      phase: live ? (observed >= last + CLOUD_LIVE_WARNING_MS ? 'warning' : 'active') : 'paused',
    },
  };
}

export function isCloudLiveStatus(value) {
  if (
    !record(value) ||
    !keys(value, ['version', 'session', 'activity']) ||
    value.version !== 1 ||
    !isCloudLiveSession(value.session) ||
    !record(value.activity) ||
    !keys(value.activity, [
      'observedAt',
      'warningAt',
      'pauseAt',
      'phase',
      'disconnectedAt',
      'graceUntil',
    ]) ||
    typeof value.activity.observedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.activity.observedAt))
  )
    return false;
  const now = Date.parse(value.activity.observedAt);
  const disconnectedAt = value.activity.disconnectedAt;
  if (
    disconnectedAt !== null &&
    (value.session.state !== 'live' ||
      typeof disconnectedAt !== 'string' ||
      !Number.isFinite(Date.parse(disconnectedAt)) ||
      !Number.isFinite(
        new Date(Date.parse(disconnectedAt) + CLOUD_LIVE_DISCONNECT_GRACE_MS).getTime()
      ) ||
      Date.parse(disconnectedAt) < Date.parse(value.session.startedAt) ||
      Date.parse(disconnectedAt) > now)
  )
    return false;
  if (
    value.session.state === 'live' &&
    now >=
      Math.min(
        Date.parse(value.session.lastMeaningfulAt) + CLOUD_LIVE_INACTIVITY_MS,
        disconnectedAt === null
          ? Infinity
          : Date.parse(disconnectedAt) + CLOUD_LIVE_DISCONNECT_GRACE_MS
      )
  )
    return false;
  const expected = cloudLiveStatus(value.session, now, disconnectedAt);
  return Object.entries(expected.activity).every(([key, item]) => value.activity[key] === item);
}

export function isCloudBackupRecord(value) {
  return (
    record(value) &&
    keys(value, ['name', 'createdAt', 'bytes', 'generation']) &&
    isCloudUUID(value.name) &&
    typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    Number.isSafeInteger(value.bytes) &&
    value.bytes > 0 &&
    value.bytes <= CLOUD_BACKUP_BYTE_LIMIT &&
    Number.isSafeInteger(value.generation) &&
    value.generation > 0
  );
}

export function isCloudBackupStatus(value) {
  return (
    record(value) &&
    keys(value, ['state', 'error', 'latest', 'intervalMs', 'retain']) &&
    ['none', 'pending', 'saved', 'error'].includes(value.state) &&
    (value.error === null ||
      (typeof value.error === 'string' && value.error.length > 0 && value.error.length <= 512)) &&
    (value.state === 'error') === (value.error !== null) &&
    (value.latest === null || isCloudBackupRecord(value.latest)) &&
    (value.state !== 'saved' || value.latest !== null) &&
    value.intervalMs === CLOUD_BACKUP_INTERVAL_MS &&
    value.retain === CLOUD_BACKUP_RETAIN
  );
}

export function isCloudImportReceipt(value) {
  if (
    !record(value) ||
    !keys(value, ['version', 'importId', 'bytes', 'sha256', 'campaign']) ||
    value.version !== 1 ||
    !isCloudUUID(value.importId) ||
    !Number.isSafeInteger(value.bytes) ||
    value.bytes < 1 ||
    value.bytes > CLOUD_BACKUP_BYTE_LIMIT ||
    !isCloudDigest(value.sha256) ||
    !record(value.campaign)
  )
    return false;
  const campaign = value.campaign;
  const profile = supportedEditions.find((entry) => entry.id === campaign.ruleset);
  return (
    keys(campaign, [
      'version',
      'id',
      'name',
      'ruleset',
      'coreVersion',
      'sourcePacks',
      'charactersRevision',
      'sceneRevision',
      'sceneSavedAt',
      'createdAt',
      ...(Object.hasOwn(campaign, 'diceMode') ? ['diceMode'] : []),
    ]) &&
    campaign.version === 1 &&
    (campaign.diceMode === undefined || DICE_MODES.includes(campaign.diceMode)) &&
    isCloudUUID(campaign.id) &&
    typeof campaign.name === 'string' &&
    campaign.name.trim().length > 0 &&
    campaign.name.length <= 100 &&
    profile !== undefined &&
    campaign.coreVersion === profile.srd &&
    campaign.charactersRevision === 1 &&
    [0, 1].includes(campaign.sceneRevision) &&
    (campaign.sceneRevision === 0
      ? campaign.sceneSavedAt === null
      : typeof campaign.sceneSavedAt === 'string' &&
        Number.isFinite(Date.parse(campaign.sceneSavedAt))) &&
    typeof campaign.createdAt === 'string' &&
    Number.isFinite(Date.parse(campaign.createdAt)) &&
    Array.isArray(campaign.sourcePacks) &&
    campaign.sourcePacks.length > 0 &&
    campaign.sourcePacks.every(
      (source) =>
        record(source) &&
        keys(source, ['id', 'version', 'ruleset', 'enabled']) &&
        typeof source.id === 'string' &&
        source.id.length > 0 &&
        typeof source.version === 'string' &&
        source.version.length > 0 &&
        source.ruleset === campaign.ruleset &&
        typeof source.enabled === 'boolean'
    ) &&
    new Set(campaign.sourcePacks.map((source) => source.id)).size === campaign.sourcePacks.length
  );
}

export function isCloudImportTicket(value) {
  return (
    record(value) &&
    keys(value, ['version', 'importId', 'campaignId', 'bytes', 'sha256', 'parts', 'completed']) &&
    value.version === 1 &&
    isCloudUUID(value.importId) &&
    isCloudUUID(value.campaignId) &&
    Number.isSafeInteger(value.bytes) &&
    value.bytes > 0 &&
    value.bytes <= CLOUD_BACKUP_BYTE_LIMIT &&
    isCloudDigest(value.sha256) &&
    Array.isArray(value.parts) &&
    value.parts.length <= Math.ceil(value.bytes / CLOUD_IMPORT_CHUNK_BYTES) &&
    value.parts.every(
      (part) =>
        record(part) &&
        keys(part, ['index', 'bytes', 'sha256']) &&
        Number.isSafeInteger(part.index) &&
        part.index >= 0 &&
        part.index < Math.ceil(value.bytes / CLOUD_IMPORT_CHUNK_BYTES) &&
        part.bytes ===
          Math.min(CLOUD_IMPORT_CHUNK_BYTES, value.bytes - part.index * CLOUD_IMPORT_CHUNK_BYTES) &&
        isCloudDigest(part.sha256)
    ) &&
    new Set(value.parts.map((part) => part.index)).size === value.parts.length &&
    (value.completed === null ||
      (isCloudImportReceipt(value.completed) &&
        value.completed.importId === value.importId &&
        value.completed.bytes === value.bytes &&
        value.completed.sha256 === value.sha256 &&
        value.completed.campaign.id === value.campaignId))
  );
}

export function isCloudAssetReference(value, campaignId) {
  return (
    record(value) &&
    keys(value, [
      'version',
      'campaignId',
      'mimeType',
      'bytes',
      'sha256',
      'generation',
      'width',
      'height',
    ]) &&
    value.version === 1 &&
    isCloudUUID(campaignId) &&
    value.campaignId === campaignId &&
    CHARACTER_IMAGE_TYPES.includes(value.mimeType) &&
    Number.isSafeInteger(value.bytes) &&
    value.bytes > 0 &&
    value.bytes <= CHARACTER_IMAGE_FILE_LIMIT &&
    isCloudDigest(value.sha256) &&
    typeof value.generation === 'string' &&
    /^[1-9][0-9]*$/.test(value.generation) &&
    Number.isSafeInteger(value.width) &&
    Number.isSafeInteger(value.height) &&
    value.width > 0 &&
    value.height > 0 &&
    value.width <= CLOUD_IMAGE_DIMENSION_LIMIT &&
    value.height <= CLOUD_IMAGE_DIMENSION_LIMIT &&
    value.width * value.height <= CLOUD_IMAGE_PIXEL_LIMIT
  );
}

export function isCloudAssetManifest(value) {
  return (
    record(value) &&
    keys(value, ['version', 'access', 'charactersRevision', 'images']) &&
    value.version === 1 &&
    isCloudAccessScope(value.access) &&
    Number.isSafeInteger(value.charactersRevision) &&
    value.charactersRevision >= 0 &&
    Array.isArray(value.images) &&
    value.images.every(
      (image) =>
        record(image) &&
        keys(image, ['characterId', 'field', 'reference']) &&
        typeof image.characterId === 'string' &&
        image.characterId.length > 0 &&
        CHARACTER_IMAGE_FIELDS.includes(image.field) &&
        isCloudAssetReference(image.reference, value.access.campaignId)
    ) &&
    new Set(value.images.map((image) => image.characterId + ':' + image.field)).size ===
      value.images.length
  );
}

export function isCloudCampaignSettings(value) {
  return (
    record(value) &&
    keys(value, ['version', 'generation', 'campaign']) &&
    value.version === 1 &&
    Number.isSafeInteger(value.generation) &&
    value.generation > 0 &&
    record(value.campaign) &&
    value.campaign.version === 1 &&
    (value.campaign.diceMode === undefined || DICE_MODES.includes(value.campaign.diceMode)) &&
    isCloudUUID(value.campaign.id)
  );
}

export function isCloudInvitationLink(value) {
  return (
    record(value) &&
    keys(value, ['version', 'id', 'secret']) &&
    value.version === 1 &&
    isCloudUUID(value.id) &&
    isCloudDigest(value.secret)
  );
}

export function isCloudCampaignAccess(value) {
  if (
    !record(value) ||
    !keys(value, ['version', 'campaign', 'role', 'seatId']) ||
    value.version !== 1 ||
    !['owner', 'member'].includes(value.role) ||
    (value.role === 'owner' ? value.seatId !== null : !isCloudUUID(value.seatId))
  )
    return false;
  const campaign = value.campaign;
  return (
    record(campaign) &&
    keys(campaign, ['id', 'name', 'ruleset', 'coreVersion']) &&
    isCloudUUID(campaign.id) &&
    typeof campaign.name === 'string' &&
    campaign.name.length > 0 &&
    campaign.name.length <= 100 &&
    campaign.name === campaign.name.trim() &&
    supportedEditions.some(
      (profile) => profile.id === campaign.ruleset && profile.srd === campaign.coreVersion
    )
  );
}

export function isCloudCampaignTrash(value) {
  return (
    record(value) &&
    keys(value, ['id', 'trashedAt', 'restoreUntil']) &&
    isCloudUUID(value.id) &&
    typeof value.trashedAt === 'string' &&
    typeof value.restoreUntil === 'string' &&
    Date.parse(value.restoreUntil) - Date.parse(value.trashedAt) === CLOUD_CAMPAIGN_TRASH_TTL_MS
  );
}

export function isCloudCampaignTrashReceipt(value) {
  return (
    record(value) &&
    keys(value, ['version', 'campaignId', 'trash']) &&
    value.version === 1 &&
    isCloudUUID(value.campaignId) &&
    (value.trash === null || isCloudCampaignTrash(value.trash))
  );
}

export function isCloudAccessScope(value) {
  return (
    record(value) &&
    keys(value, ['version', 'uid', 'campaignId', 'role', 'seatId', 'accessGeneration']) &&
    value.version === 1 &&
    typeof value.uid === 'string' &&
    value.uid.length > 0 &&
    value.uid.length <= 128 &&
    isCloudUUID(value.campaignId) &&
    isCloudAccessGeneration(value.accessGeneration) &&
    (value.role === 'owner'
      ? value.seatId === null && value.accessGeneration === 0
      : value.role === 'member' && isCloudUUID(value.seatId))
  );
}

export function isCloudParticipantAccess(value) {
  if (
    !record(value) ||
    !keys(value, ['version', 'access', 'campaign', 'characterIds']) ||
    value.version !== 1 ||
    !isCloudAccessScope(value.access) ||
    !Array.isArray(value.characterIds) ||
    value.characterIds.some((id) => typeof id !== 'string' || !id) ||
    new Set(value.characterIds).size !== value.characterIds.length ||
    (value.access.role === 'owner' && value.characterIds.length !== 0)
  )
    return false;
  return (
    isCloudCampaignAccess({
      version: 1,
      campaign: value.campaign,
      role: value.access.role,
      seatId: value.access.seatId,
    }) && value.campaign.id === value.access.campaignId
  );
}

const participantViewFields = (value) =>
  isCloudUUID(value.sessionId) &&
  [value.observerTokenId, value.mapId].every(
    (entry) =>
      entry === null ||
      (typeof entry === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(entry))
  ) &&
  (value.assetKey === null || isCloudDigest(value.assetKey));

export function isCloudParticipantRequest(value) {
  return (
    record(value) &&
    keys(value, [
      'sessionId',
      'observerTokenId',
      'mapId',
      'assetKey',
      ...(Object.hasOwn(value, 'placementGrantId') ? ['placementGrantId'] : []),
    ]) &&
    (value.placementGrantId === undefined ||
      (isCloudUUID(value.placementGrantId) && value.observerTokenId === null)) &&
    participantViewFields(value)
  );
}

export function isCloudPlacementDestination(value) {
  const identifier = (value) =>
    typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
  return (
    record(value) &&
    keys(value, [
      'mapId',
      'gridX',
      'gridY',
      'surfaceId',
      ...(Object.hasOwn(value, 'area') ? ['area'] : []),
    ]) &&
    identifier(value.mapId) &&
    Number.isSafeInteger(value.gridX) &&
    value.gridX >= 0 &&
    Number.isSafeInteger(value.gridY) &&
    value.gridY >= 0 &&
    (value.area === undefined || typeof value.area === 'boolean') &&
    (value.surfaceId === null || identifier(value.surfaceId))
  );
}

export function isCloudPlacementGrant(value) {
  if (
    !record(value) ||
    !keys(value, [
      'id',
      'characterId',
      'mapId',
      'gridX',
      'gridY',
      'surfaceId',
      ...(Object.hasOwn(value, 'area') ? ['area'] : []),
    ]) ||
    !isCloudUUID(value.id) ||
    typeof value.characterId !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value.characterId)
  )
    return false;
  return isCloudPlacementDestination({
    mapId: value.mapId,
    gridX: value.gridX,
    gridY: value.gridY,
    surfaceId: value.surfaceId,
    ...(value.area === undefined ? {} : { area: value.area }),
  });
}

export function isCloudPlacementReceipt(value) {
  return (
    record(value) &&
    keys(value, ['version', 'campaignId', 'seatId', 'accessGeneration', 'generation', 'grant']) &&
    value.version === 1 &&
    isCloudUUID(value.campaignId) &&
    isCloudUUID(value.seatId) &&
    isCloudAccessGeneration(value.accessGeneration) &&
    isCloudAccessGeneration(value.generation) &&
    value.generation > 0 &&
    isCloudPlacementGrant(value.grant)
  );
}

export function isCloudOwnerWorldRequest(value) {
  return record(value) && keys(value, ['sessionId']) && isCloudUUID(value.sessionId);
}

export function isCloudOwnerHeadEvent(value) {
  return (
    record(value) &&
    keys(value, ['kind', 'version', 'access', 'sessionId', 'head']) &&
    value.kind === 'owner-head' &&
    value.version === 1 &&
    isCloudAccessScope(value.access) &&
    value.access.role === 'owner' &&
    isCloudUUID(value.sessionId) &&
    record(value.head) &&
    keys(value.head, ['generation', 'charactersRevision', 'sceneRevision', 'sceneSavedAt']) &&
    isCloudAccessGeneration(value.head.generation) &&
    value.head.generation > 0 &&
    isCloudAccessGeneration(value.head.charactersRevision) &&
    isCloudAccessGeneration(value.head.sceneRevision) &&
    (value.head.sceneRevision === 0
      ? value.head.sceneSavedAt === null
      : typeof value.head.sceneSavedAt === 'string' &&
        Number.isFinite(Date.parse(value.head.sceneSavedAt)))
  );
}

export function validateCloudWorldCommand(command) {
  if (command?.kind !== 'door.state') return validatePlayerCommand(command);
  const identifier = (value) =>
    typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value);
  if (
    !record(command) ||
    !keys(command, [
      'version',
      'commandId',
      'sceneRevision',
      'charactersRevision',
      'observerTokenId',
      'tokenId',
      'kind',
      'payload',
      'view',
    ]) ||
    command.version !== 1 ||
    !isCloudUUID(command.commandId) ||
    !isCloudAccessGeneration(command.sceneRevision) ||
    !isCloudAccessGeneration(command.charactersRevision) ||
    !identifier(command.observerTokenId) ||
    command.tokenId !== command.observerTokenId ||
    !record(command.payload) ||
    !keys(command.payload, ['doorId', 'open']) ||
    !identifier(command.payload.doorId) ||
    typeof command.payload.open !== 'boolean' ||
    !record(command.view) ||
    !keys(command.view, ['mapId', 'assetKey']) ||
    (command.view.mapId !== null && !identifier(command.view.mapId)) ||
    (command.view.assetKey !== null && !isCloudDigest(command.view.assetKey))
  )
    throw Object.assign(new Error('Choose an explicit current player door command'), {
      status: 400,
      code: 'invalid-command',
    });
  return command;
}

export function isCloudWorldCommandReceipt(value) {
  return (
    record(value) &&
    keys(value, [
      'version',
      'campaignId',
      'commandId',
      'access',
      'sessionId',
      'kind',
      'applied',
      'outcome',
      ...(value.kind === 'door.state' ? ['door'] : []),
      ...(value.kind === 'place' ? ['tokenId'] : []),
      ...(Object.hasOwn(value, 'freeRoam') ? ['freeRoam'] : []),
    ]) &&
    value.version === 1 &&
    isCloudUUID(value.campaignId) &&
    isCloudUUID(value.commandId) &&
    isCloudAccessScope(value.access) &&
    (value.access.role === 'member' || value.freeRoam === true) &&
    value.access.campaignId === value.campaignId &&
    isCloudUUID(value.sessionId) &&
    (PLAYER_COMMAND_KINDS.includes(value.kind) || value.kind === 'door.state') &&
    (!Object.hasOwn(value, 'freeRoam') || (value.freeRoam === true && value.kind === 'move')) &&
    (value.kind !== 'place' ||
      (typeof value.tokenId === 'string' &&
        /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value.tokenId))) &&
    (value.kind !== 'door.state' ||
      (record(value.door) &&
        keys(value.door, ['id', 'open', 'locked']) &&
        typeof value.door.id === 'string' &&
        /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,299}$/.test(value.door.id) &&
        typeof value.door.open === 'boolean' &&
        typeof value.door.locked === 'boolean')) &&
    ['applied', 'duplicate'].includes(value.outcome) &&
    record(value.applied) &&
    keys(value.applied, ['generation', 'sceneRevision', 'charactersRevision']) &&
    isCloudAccessGeneration(value.applied.generation) &&
    value.applied.generation > 0 &&
    isCloudAccessGeneration(value.applied.sceneRevision) &&
    value.applied.sceneRevision > 0 &&
    isCloudAccessGeneration(value.applied.charactersRevision)
  );
}

export function isCloudParticipantAssetRequest(value) {
  return (
    record(value) &&
    keys(value, [
      'sessionId',
      'observerTokenId',
      'mapId',
      'assetKey',
      'viewKey',
      ...(Object.hasOwn(value, 'placementGrantId') ? ['placementGrantId'] : []),
    ]) &&
    (value.placementGrantId === undefined ||
      (isCloudUUID(value.placementGrantId) && value.observerTokenId === null)) &&
    participantViewFields(value) &&
    isCloudDigest(value.viewKey)
  );
}

export function isCloudAssignedCharacterState(value) {
  return (
    record(value) &&
    keys(value, [
      'version',
      'access',
      'characterIds',
      'campaign',
      'revision',
      'records',
      'scene',
      'sceneRevision',
      'sceneSavedAt',
    ]) &&
    value.version === 1 &&
    isCloudAccessScope(value.access) &&
    value.access.role === 'member' &&
    record(value.campaign) &&
    keys(value.campaign, [
      'version',
      'id',
      'name',
      'ruleset',
      'coreVersion',
      'sourcePacks',
      'createdAt',
      'charactersRevision',
      'sceneRevision',
      'sceneSavedAt',
      ...(Object.hasOwn(value.campaign, 'diceMode') ? ['diceMode'] : []),
    ]) &&
    (value.campaign.diceMode === undefined || DICE_MODES.includes(value.campaign.diceMode)) &&
    Array.isArray(value.characterIds) &&
    value.characterIds.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(value.characterIds).size === value.characterIds.length &&
    value.campaign?.id === value.access.campaignId &&
    isCloudAccessGeneration(value.revision) &&
    isCloudAccessGeneration(value.sceneRevision) &&
    (value.sceneRevision === 0
      ? value.sceneSavedAt === null
      : typeof value.sceneSavedAt === 'string' &&
        Number.isFinite(Date.parse(value.sceneSavedAt))) &&
    value.scene === null &&
    Array.isArray(value.records) &&
    value.records.length <= 10000 &&
    value.records.every(
      (row) =>
        record(row) &&
        keys(row, ['key', 'value']) &&
        typeof row.key === 'string' &&
        row.key.length > 0 &&
        typeof row.value === 'string'
    ) &&
    new Set(value.records.map((row) => row.key)).size === value.records.length
  );
}

export function isCloudAssignedCharacterReceipt(value) {
  return (
    record(value) &&
    keys(value, ['version', 'campaignId', 'access', 'revision', 'sceneRevision', 'sceneSavedAt']) &&
    value.version === 1 &&
    isCloudAccessScope(value.access) &&
    value.access.role === 'member' &&
    value.campaignId === value.access.campaignId &&
    isCloudAccessGeneration(value.revision) &&
    value.revision > 0 &&
    isCloudAccessGeneration(value.sceneRevision) &&
    (value.sceneRevision === 0
      ? value.sceneSavedAt === null
      : typeof value.sceneSavedAt === 'string' && Number.isFinite(Date.parse(value.sceneSavedAt)))
  );
}

export function isCloudInvitation(value) {
  return (
    record(value) &&
    keys(value, ['version', 'id', 'campaignId', 'seatId', 'createdAt', 'expiresAt']) &&
    value.version === 1 &&
    isCloudUUID(value.id) &&
    isCloudUUID(value.campaignId) &&
    isCloudUUID(value.seatId) &&
    typeof value.createdAt === 'string' &&
    typeof value.expiresAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    Date.parse(value.expiresAt) - Date.parse(value.createdAt) === CLOUD_INVITATION_TTL_MS
  );
}

export function isCloudInvitationRevocation(value) {
  return (
    record(value) &&
    keys(value, ['version', 'invitationId', 'revokedAt']) &&
    value.version === 1 &&
    isCloudUUID(value.invitationId) &&
    typeof value.revokedAt === 'string' &&
    Number.isFinite(Date.parse(value.revokedAt))
  );
}

export function isCloudInvitationAcceptance(value) {
  return (
    record(value) &&
    keys(value, ['version', 'invitationId', 'access']) &&
    value.version === 1 &&
    isCloudUUID(value.invitationId) &&
    isCloudCampaignAccess(value.access) &&
    value.access.role === 'member'
  );
}

export function isCloudMemberRemoval(value) {
  return (
    record(value) &&
    keys(value, ['version', 'seatId', 'accessGeneration', 'removedAt']) &&
    value.version === 1 &&
    isCloudUUID(value.seatId) &&
    isCloudAccessGeneration(value.accessGeneration) &&
    value.accessGeneration > 0 &&
    typeof value.removedAt === 'string' &&
    Number.isFinite(Date.parse(value.removedAt))
  );
}

export function isCloudCharacterAssignment(value) {
  return (
    record(value) &&
    keys(value, ['version', 'seatId', 'characterIds', 'accessGeneration', 'changed']) &&
    value.version === 1 &&
    isCloudUUID(value.seatId) &&
    isCloudAccessGeneration(value.accessGeneration) &&
    typeof value.changed === 'boolean' &&
    (!value.changed || value.accessGeneration > 0) &&
    Array.isArray(value.characterIds) &&
    value.characterIds.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(value.characterIds).size === value.characterIds.length
  );
}

export function isCloudPlayerSeat(value, campaignId) {
  if (
    !record(value) ||
    !keys(value, [
      'version',
      'id',
      'name',
      'characterIds',
      'joined',
      'invitation',
      ...(value.version === 2 ? ['accessGeneration'] : []),
    ]) ||
    ![1, 2].includes(value.version) ||
    (value.version === 2 && !isCloudAccessGeneration(value.accessGeneration)) ||
    !isCloudUUID(value.id) ||
    typeof value.name !== 'string' ||
    !value.name.trim() ||
    value.name.length > 80 ||
    !Array.isArray(value.characterIds) ||
    value.characterIds.some((id) => typeof id !== 'string' || !id) ||
    new Set(value.characterIds).size !== value.characterIds.length ||
    typeof value.joined !== 'boolean'
  )
    return false;
  if (value.invitation === null) return true;
  if (value.joined || !record(value.invitation)) return false;
  const { status, ...invitation } = value.invitation;
  return (
    ['pending', 'expired', 'revoked'].includes(status) &&
    isCloudInvitation(invitation) &&
    invitation.campaignId === campaignId &&
    invitation.seatId === value.id
  );
}
import { PLAYER_COMMAND_KINDS, validatePlayerCommand } from './PlayerCommandProtocol.js';
