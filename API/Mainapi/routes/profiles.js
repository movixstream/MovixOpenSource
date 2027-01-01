/**
 * Profile management routes.
 * Extracted from server.js -- CRUD operations for user profiles.
 * Mount point: app.use('/api/profiles', router)
 */

const express = require('express');
const router = express.Router();
const fsp = require('fs').promises;
const { v4: uuidv4 } = require('uuid');

const { getAuthIfValid } = require('../middleware/auth');
const { getPool } = require('../mysqlPool');
const {
  ensureSafeProfileId,
  getOwnedProfile,
  getProfileFilePath,
  sanitizeProfileData,
  SyncPolicyError,
  validateProfileName
} = require('../utils/syncPolicy');
const parental = require('../utils/parentalCode');

// Lazy imports from sync module to avoid circular dependencies
let _syncModule = null;
function getSyncModule() {
  if (!_syncModule) _syncModule = require('./sync');
  return _syncModule;
}

// === Routes ===

// GET / - Get all profiles for authenticated user
router.get('/', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { readUserData } = getSyncModule();
    const userData = await readUserData(auth.userType, auth.userId);
    const profiles = userData.profiles || [];

    res.status(200).json({ success: true, profiles, parentalCode: parental.hasCode(userData) });
  } catch (error) {
    console.error('Error getting profiles:', error);
    res.status(500).json({ error: 'Failed to get profiles' });
  }
});

// Refus commun : `code` dit à l'appli s'il faut demander le code, ou attendre.
function sendRefusal(res, { status, code, error }) {
  return res.status(status).json({ success: false, error, code });
}

// PUT /parental - Choisir ou changer le code parental du compte
router.put('/parental', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const { code, parentalCode } = req.body;
    if (!parental.isValid(code)) return res.status(400).json({ error: 'Code must be 4 digits' });

    const { readUserData, writeUserData } = getSyncModule();
    const userData = await readUserData(auth.userType, auth.userId);
    const refused = await parental.refusal(auth, userData, parentalCode);
    if (refused) return sendRefusal(res, refused);

    await parental.setCode(auth, userData, code);
    const success = await writeUserData(auth.userType, auth.userId, userData);
    if (!success) return res.status(500).json({ error: 'Failed to save parental code' });
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error saving parental code:', error);
    res.status(500).json({ error: 'Failed to save parental code' });
  }
});

// DELETE /parental - Retirer le code parental
router.delete('/parental', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const { readUserData, writeUserData } = getSyncModule();
    const userData = await readUserData(auth.userType, auth.userId);
    const refused = await parental.refusal(auth, userData, req.body?.parentalCode);
    if (refused) return sendRefusal(res, refused);

    delete userData.parentalCode;
    const success = await writeUserData(auth.userType, auth.userId, userData);
    if (!success) return res.status(500).json({ error: 'Failed to remove parental code' });
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error removing parental code:', error);
    res.status(500).json({ error: 'Failed to remove parental code' });
  }
});

// POST /parental/check - Essayer le code (changer de profil dans une appli)
router.post('/parental/check', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const userData = await getSyncModule().readUserData(auth.userType, auth.userId);
    const refused = await parental.refusal(auth, userData, req.body?.parentalCode);
    if (refused) return sendRefusal(res, refused);
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error checking parental code:', error);
    res.status(500).json({ error: 'Failed to check parental code' });
  }
});

// POST / - Create new profile (max 5 per user)
router.post('/', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { name, avatar, ageRestriction } = req.body;
    if (!name || !avatar) return res.status(400).json({ error: 'Name and avatar are required' });
    if (avatar && !avatar.startsWith('/avatars/') && avatar !== '') {
      return res.status(400).json({ error: 'Invalid avatar URL. Must be a local path starting with /avatars/' });
    }
    let safeName;
    try {
      safeName = validateProfileName(name);
    } catch (e) {
      if (e instanceof SyncPolicyError) return res.status(e.status).json({ error: e.message, code: e.code });
      throw e;
    }
    const validAgeRestrictions = [0, 7, 12, 16, 18];
    const ageRestrictionValue = validAgeRestrictions.includes(Number(ageRestriction)) ? Number(ageRestriction) : 0;

    const { readUserData, writeUserData } = getSyncModule();
    const userData = await readUserData(auth.userType, auth.userId);
    const profiles = userData.profiles || [];

    if (profiles.length >= 5) return res.status(400).json({ error: 'Maximum 5 profiles allowed' });
    const refused = await parental.refusal(auth, userData, req.body.parentalCode);
    if (refused) return sendRefusal(res, refused);

    const profileId = uuidv4();
    const newProfile = {
      id: profileId,
      name: safeName,
      avatar,
      ageRestriction: ageRestrictionValue,
      createdAt: new Date().toISOString(),
      isDefault: profiles.length === 0
    };

    userData.profiles = [...profiles, newProfile];
    userData.lastUpdated = Date.now();

    const success = await writeUserData(auth.userType, auth.userId, userData);
    if (!success) return res.status(500).json({ error: 'Failed to create profile' });

    res.status(200).json({ success: true, profile: newProfile });
  } catch (error) {
    console.error('Error creating profile:', error);
    res.status(500).json({ error: 'Failed to create profile' });
  }
});

// PUT /:profileId - Update profile (name, avatar)
router.put('/:profileId', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const profileId = ensureSafeProfileId(req.params.profileId);
    const { name, avatar, ageRestriction } = req.body;
    if (!name && !avatar && ageRestriction === undefined) return res.status(400).json({ error: 'Name, avatar, or ageRestriction is required' });
    if (avatar && !avatar.startsWith('/avatars/') && avatar !== '') {
      return res.status(400).json({ error: 'Invalid avatar URL. Must be a local path starting with /avatars/' });
    }

    const { readUserData, writeUserData } = getSyncModule();
    const userData = await readUserData(auth.userType, auth.userId);
    const profiles = userData.profiles || [];

    const profileIndex = profiles.findIndex(p => p.id === profileId);
    if (profileIndex === -1) return res.status(404).json({ error: 'Profile not found' });

    if (name) {
      try {
        profiles[profileIndex].name = validateProfileName(name);
      } catch (e) {
        if (e instanceof SyncPolicyError) return res.status(e.status).json({ error: e.message, code: e.code });
        throw e;
      }
    }
    if (avatar) profiles[profileIndex].avatar = avatar;
    if (ageRestriction !== undefined) {
      const validAgeRestrictions = [0, 7, 12, 16, 18];
      const target = validAgeRestrictions.includes(Number(ageRestriction)) ? Number(ageRestriction) : 0;
      if (parental.loosens(profiles[profileIndex].ageRestriction || 0, target)) {
        const refused = await parental.refusal(auth, userData, req.body.parentalCode);
        if (refused) return sendRefusal(res, refused);
      }
      profiles[profileIndex].ageRestriction = target;
    }

    userData.profiles = profiles;
    userData.lastUpdated = Date.now();

    const success = await writeUserData(auth.userType, auth.userId, userData);
    if (!success) return res.status(500).json({ error: 'Failed to update profile' });

    res.status(200).json({ success: true, profile: profiles[profileIndex] });
  } catch (error) {
    console.error('Error updating profile:', error);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// DELETE /:profileId - Delete profile (except last one)
router.delete('/:profileId', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const profileId = ensureSafeProfileId(req.params.profileId);
    const { readUserData, writeUserData, deleteProfileHistory, USERS_DIR } = getSyncModule();
    const userData = await readUserData(auth.userType, auth.userId);
    const profiles = userData.profiles || [];

    const isLastProfile = profiles.length <= 1;
    const profileIndex = profiles.findIndex(p => p.id === profileId);
    if (profileIndex === -1) return res.status(404).json({ error: 'Profile not found' });

    const refused = await parental.refusal(auth, userData, req.body?.parentalCode);
    if (refused) return sendRefusal(res, refused);

    const wasDefault = profiles[profileIndex]?.isDefault;
    profiles.splice(profileIndex, 1);

    if (isLastProfile) {
      let defaultName = 'Profil';
      let defaultAvatar = '/avatars/disney/disney_avatar_1.png';

      if (auth.userType === 'bip39' && userData.auth) {
        try {
          const authData = JSON.parse(userData.auth);
          if (authData.userProfile) {
            defaultName = authData.userProfile.username || 'Profil';
            defaultAvatar = authData.userProfile.avatar || defaultAvatar;
          }
        } catch (e) {
          console.log('Could not parse auth data for new default profile');
        }
      }

      const newProfileId = uuidv4();
      const newDefaultProfile = {
        id: newProfileId, name: defaultName, avatar: defaultAvatar,
        createdAt: new Date().toISOString(), isDefault: true
      };
      profiles.push(newDefaultProfile);
    } else if (wasDefault && profiles.length > 0) {
      profiles[0].isDefault = true;
    }

    userData.profiles = profiles;
    userData.lastUpdated = Date.now();

    const success = await writeUserData(auth.userType, auth.userId, userData);
    if (!success) return res.status(500).json({ error: 'Failed to delete profile' });

    // Delete profile data file
    const profilePath = getProfileFilePath(USERS_DIR, auth.userType, auth.userId, profileId);
    try { await fsp.unlink(profilePath); } catch (e) { /* Ignore if file doesn't exist */ }

    // Historique et progression du profil (au mieux, ne lève jamais).
    await deleteProfileHistory(auth.userType, auth.userId, profileId);

    // Delete associated votes (likes/dislikes) for this profile
    try {
      const pool = getPool();
      if (pool) {
        await pool.execute(
          'DELETE FROM likes WHERE user_id = ? AND user_type = ? AND profile_id = ?',
          [auth.userId, auth.userType, profileId]
        );
      }
    } catch (e) {
      console.error('Error deleting profile votes:', e.message);
    }

    res.status(200).json({ success: true, newDefaultProfile: isLastProfile ? profiles[profiles.length - 1] : null });
  } catch (error) {
    console.error('Error deleting profile:', error);
    res.status(500).json({ error: 'Failed to delete profile' });
  }
});

// GET /:profileId/data - Get profile-specific data
router.get('/:profileId/data', async (req, res) => {
  try {
    const sync = getSyncModule();
    if (sync.isShuttingDown && sync.isShuttingDown()) return res.status(503).json({ error: 'Server is shutting down' });
    sync.startOperation();

    try {
      const auth = await getAuthIfValid(req);
      if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
        return res.status(401).json({ error: 'Unauthorized' });
      }

      const profileId = ensureSafeProfileId(req.params.profileId);

      const userData = await sync.readUserData(auth.userType, auth.userId);
      getOwnedProfile(userData, profileId);

      const profileData = await sync.readProfileData(auth.userType, auth.userId, profileId);
      // `prefix` : seulement les clés qui commencent ainsi (les « Vu » : `watched_`).
      const { prefix } = req.query;
      const data = typeof prefix === 'string' && prefix
        ? Object.fromEntries(Object.entries(profileData).filter(([key]) => key.startsWith(prefix)))
        : profileData;
      res.status(200).json({ success: true, data });
    } finally {
      sync.endOperation();
    }
  } catch (error) {
    // Profil supprimé : les télés abandonnent un envoi refusé (4xx), mais gardent et refont un envoi en panne (500).
    if (error instanceof SyncPolicyError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('Error getting profile data:', error);
    res.status(500).json({ error: 'Failed to get profile data' });
  }
});

// POST /migrate - Migrate existing user data to default profile
router.post('/migrate', async (req, res) => {
  try {
    const auth = await getAuthIfValid(req);
    if (!auth || !['oauth', 'bip39'].includes(auth.userType)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { userData } = req.body;
    const { readUserData, writeUserData, writeProfileData } = getSyncModule();

    const existingUserData = await readUserData(auth.userType, auth.userId);
    if (existingUserData.profiles && existingUserData.profiles.length > 0) {
      return res.status(400).json({ error: 'User already has profiles' });
    }

    let defaultName = 'Profil';
    let defaultAvatar = '/avatars/disney/disney_avatar_1.png';

    if (auth.userType === 'bip39' && existingUserData.auth) {
      try {
        const authData = JSON.parse(existingUserData.auth);
        if (authData.userProfile) {
          defaultName = authData.userProfile.username || 'Profil';
          defaultAvatar = authData.userProfile.avatar || defaultAvatar;
        }
      } catch (e) { console.log('Could not parse auth data for default profile'); }
    }

    const profileId = uuidv4();
    const defaultProfile = {
      id: profileId, name: defaultName, avatar: defaultAvatar,
      createdAt: new Date().toISOString(), isDefault: true
    };

    const { data: profileData } = sanitizeProfileData(userData);

    const profileSuccess = await writeProfileData(auth.userType, auth.userId, profileId, profileData);
    if (!profileSuccess) return res.status(500).json({ error: 'Failed to save profile data' });

    existingUserData.profiles = [defaultProfile];
    existingUserData.lastUpdated = Date.now();

    const userSuccess = await writeUserData(auth.userType, auth.userId, existingUserData);
    if (!userSuccess) return res.status(500).json({ error: 'Failed to save user data' });

    res.status(200).json({ success: true, profile: defaultProfile });
  } catch (error) {
    console.error('Error migrating profile:', error);
    res.status(500).json({ error: 'Failed to migrate profile' });
  }
});

module.exports = router;
