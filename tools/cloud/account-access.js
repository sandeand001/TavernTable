const { createHash } = require('node:crypto');

const { CloudError, metadataUnavailable } = require('./cloud-error.js');
const {
  defaultMenuAppearance,
  MenuAppearanceError,
  validateMenuAppearanceChange,
  validateMenuAppearanceReceipt,
} = require('../../src/config/MenuAppearance.js');
const accessError = (status, code, message) => new CloudError(status, code, message);
const invalidIdentityCodes = new Set([
  'auth/argument-error',
  'auth/invalid-argument',
  'auth/invalid-id-token',
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/user-disabled',
  'auth/user-not-found',
]);
const unavailableIdentityCodes = new Set([
  'app/network-error',
  'app/network-timeout',
  'auth/internal-error',
  'auth/network-request-failed',
  'auth/too-many-requests',
]);

function pilotAccountKey(uid) {
  if (typeof uid !== 'string' || !uid || uid.length > 128)
    throw accessError(401, 'invalid-identity', 'The verified account identity is invalid');
  return createHash('sha256').update(uid).digest('hex');
}

class CloudAccountAccess {
  constructor({ auth, firestore, eligibilityMode = 'pilot' }) {
    if (
      typeof auth?.verifyIdToken !== 'function' ||
      typeof firestore?.collection !== 'function' ||
      !['pilot', 'public'].includes(eligibilityMode)
    )
      throw new Error('Cloud account access requires identity and metadata clients');
    this.auth = auth;
    this.firestore = firestore;
    this.eligibilityMode = eligibilityMode;
  }

  async verifyAuthorization(authorization) {
    const principal = await this.verifyIdentity(authorization);
    await this.assertEligibility(principal.uid);
    return principal;
  }

  async verifyIdentity(authorization) {
    const bearer = typeof authorization === 'string' && /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!bearer)
      throw accessError(401, 'authentication-required', 'Sign in before using cloud campaigns');
    let identity;
    try {
      identity = await this.auth.verifyIdToken(bearer[1], true);
    } catch (error) {
      if (invalidIdentityCodes.has(error.code))
        throw accessError(401, 'invalid-identity', 'Sign in again before using cloud campaigns');
      if (unavailableIdentityCodes.has(error.code))
        throw accessError(
          503,
          'identity-unavailable',
          'Cloud identity is temporarily unavailable; retry online'
        );
      throw error;
    }
    pilotAccountKey(identity.uid);
    if (identity.email_verified !== true)
      throw accessError(
        403,
        'email-verification-required',
        'Verify your email before using campaigns'
      );
    if (!Number.isSafeInteger(identity.auth_time) || identity.auth_time < 0)
      throw accessError(401, 'invalid-identity', 'The verified sign-in session is invalid');
    return Object.freeze({
      uid: identity.uid,
      emailVerified: true,
      authTime: identity.auth_time,
    });
  }

  async assertEligibility(uid, transaction = null) {
    const record = await this._eligibility(uid, transaction);
    if (record === null && this.eligibilityMode === 'public') return;
    if (record?.enabled === false && this.eligibilityMode === 'public')
      throw accessError(403, 'account-disabled', 'This account is disabled for cloud campaigns');
    if (!record?.enabled)
      throw accessError(
        403,
        'pilot-access-required',
        'This account has not been approved or enabled for the private pilot'
      );
  }

  async assertInvitationEligibility(uid, transaction) {
    const record = await this._eligibility(uid, transaction);
    if (record?.enabled === false && this.eligibilityMode === 'public')
      throw accessError(403, 'account-disabled', 'This account is disabled for cloud campaigns');
    if (record !== null && !record.enabled)
      throw accessError(
        403,
        'pilot-access-required',
        'This account is not enabled for the private pilot'
      );
    return record !== null || this.eligibilityMode === 'public';
  }

  _appearance(snapshot, uid) {
    if (!snapshot.exists) return { version: 1, revision: 0, appearance: defaultMenuAppearance() };
    const record = snapshot.data();
    if (
      !record ||
      Object.keys(record).sort().join(',') !== 'appearance,revision,uid,version' ||
      record.uid !== uid
    )
      throw accessError(503, 'invalid-appearance-state', 'Stored account appearance is invalid.');
    try {
      return validateMenuAppearanceReceipt({
        version: record.version,
        revision: record.revision,
        appearance: record.appearance,
      });
    } catch (error) {
      if (!(error instanceof MenuAppearanceError)) throw error;
      throw accessError(503, 'invalid-appearance-state', 'Stored account appearance is invalid.');
    }
  }

  async getAppearance(principal) {
    const key = pilotAccountKey(principal.uid);
    try {
      const snapshot = await this.firestore.collection('accountAppearance').doc(key).get();
      return this._appearance(snapshot, principal.uid);
    } catch (error) {
      if (!metadataUnavailable(error)) throw error;
      throw accessError(503, 'appearance-unavailable', 'Account appearance could not be loaded.');
    }
  }

  async saveAppearance(principal, input) {
    const key = pilotAccountKey(principal.uid);
    let change;
    try {
      change = validateMenuAppearanceChange(input);
    } catch (error) {
      if (!(error instanceof MenuAppearanceError)) throw error;
      throw accessError(400, 'invalid-appearance-settings', error.message);
    }
    try {
      return await this.firestore.runTransaction(async (transaction) => {
        await this.assertEligibility(principal.uid, transaction);
        const reference = this.firestore.collection('accountAppearance').doc(key);
        const current = this._appearance(await transaction.get(reference), principal.uid);
        if (current.revision !== change.revision)
          throw accessError(
            409,
            'appearance-conflict',
            'Appearance changed in another window. Reload before saving.'
          );
        const saved = { version: 1, revision: current.revision + 1, appearance: change.appearance };
        transaction.set(reference, { uid: principal.uid, ...saved });
        return saved;
      });
    } catch (error) {
      if (!metadataUnavailable(error)) throw error;
      throw accessError(503, 'appearance-unavailable', 'Account appearance could not be saved.');
    }
  }

  async _eligibility(uid, transaction = null) {
    const key = pilotAccountKey(uid);
    if (transaction !== null && typeof transaction.get !== 'function')
      throw new Error('Eligibility checks require a Firestore transaction or a direct read');
    let snapshot;
    try {
      const reference = this.firestore.collection('pilotAccounts').doc(key);
      snapshot = transaction ? await transaction.get(reference) : await reference.get();
    } catch (error) {
      if (!transaction && metadataUnavailable(error))
        throw accessError(
          503,
          'eligibility-unavailable',
          'Cloud account access is temporarily unavailable; retry online'
        );
      throw error;
    }
    if (!snapshot.exists) return null;
    const record = snapshot.data();
    if (record?.version !== 1 || record.uid !== uid || typeof record.enabled !== 'boolean')
      throw accessError(
        503,
        'invalid-account-eligibility',
        'Account eligibility could not be verified'
      );
    return record;
  }
}

module.exports = { CloudAccountAccess, pilotAccountKey };
