// Retour en arrière : remet dans « À voir » les titres que le premier
// rangement des profils en a sortis (copie gardée dans
// `watch_history_imports.watchlist_before`). Ce qui a été ajouté depuis reste.
// Arrêter d'abord l'API, sinon elle rangerait de nouveau les profils, puis
// lancer depuis API/Mainapi : node scripts/restoreWatchlists.js
require('dotenv').config();

const { initPool } = require('../mysqlPool');
const { readProfileImportData, withProfileSyncLock, writeProfileData } = require('../routes/sync');
const { restoreWatchlist } = require('../utils/historyRules');

async function main() {
  const pool = await initPool();
  const [rows] = await pool.query(
    'SELECT user_type, user_id, profile_id, watchlist_before FROM watch_history_imports WHERE watchlist_before IS NOT NULL',
  );
  let restored = 0;
  let failed = 0;
  for (const row of rows) {
    const owner = [row.user_type, row.user_id, row.profile_id];
    try {
      // mysql2 rend une colonne JSON déjà lue.
      const saved = typeof row.watchlist_before === 'string' ? JSON.parse(row.watchlist_before) : row.watchlist_before;
      await withProfileSyncLock(...owner, async () => {
        const data = { ...await readProfileImportData(...owner) };
        if (restoreWatchlist(data, saved) && !(await writeProfileData(...owner, data))) throw new Error('écriture du profil impossible');
      });
      await pool.execute(
        'UPDATE watch_history_imports SET watchlist_before = NULL WHERE user_type = ? AND user_id = ? AND profile_id = ?', owner,
      );
      restored++;
    } catch (error) {
      failed++;
      console.error(`Profil ${row.profile_id} non remis :`, error.message);
    }
  }
  console.log(`« À voir » remis pour ${restored} profils, ${failed} en échec.`);
  return failed === 0 ? 0 : 1;
}

main().then((code) => process.exit(code), (error) => { console.error(error); process.exit(1); });
