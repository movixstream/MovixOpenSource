import { startServer } from './server';
import { setVerbose } from './util';

/** Service lancé sur un ordinateur, sans télé : `node dist/dev/service.js [port]`. */
setVerbose(process.argv.indexOf('--verbose') >= 0);
startServer(Number(process.argv[2]) || 8765, 'dev').then((i) => console.log(`service prêt : http://127.0.0.1:${i.port}/${i.token}`));
