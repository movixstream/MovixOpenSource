// Deux sortes d'alertes dans un profil :
// - épisode : celles du site, un objet `{ "7_s2_e3": {…} }` ;
// - titre : celles de l'API OAuth, une liste `[{ id, type, title, addedAt }]`.
// L'API rangeait sa liste sous la clé du site : elle est encore lue là, puis
// déplacée à la première écriture.
const EPISODE_ALERTS_KEY = 'episodeReleaseAlerts';
const TITLE_ALERTS_KEY = 'title_release_alerts';

function parse(raw) {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
const objects = (value) => (value && typeof value === 'object' ? Object.values(value) : []).filter((it) => it && typeof it === 'object');

function readAlerts(profileData) {
  const site = parse(profileData[EPISODE_ALERTS_KEY]);
  const old = Array.isArray(site);
  const titles = new Map();
  for (const alert of [...objects(parse(profileData[TITLE_ALERTS_KEY])), ...(old ? objects(site) : [])]) {
    const key = `${alert.type}:${alert.id}`;
    if (!titles.has(key)) titles.set(key, alert);
  }
  return { episodes: old ? [] : objects(site), titles: [...titles.values()] };
}

function writeTitleAlerts(profileData, titles) {
  if (Array.isArray(parse(profileData[EPISODE_ALERTS_KEY]))) delete profileData[EPISODE_ALERTS_KEY];
  profileData[TITLE_ALERTS_KEY] = JSON.stringify(titles);
}

/** Libère la clé du site si l'API y avait laissé sa liste. */
function moveOldTitleAlerts(profileData) {
  if (Array.isArray(parse(profileData[EPISODE_ALERTS_KEY]))) writeTitleAlerts(profileData, readAlerts(profileData).titles);
}

module.exports = { EPISODE_ALERTS_KEY, moveOldTitleAlerts, readAlerts, writeTitleAlerts };
