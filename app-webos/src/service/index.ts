import { idleMs, startServer } from './server';
import { errorMessage, log, setVerbose } from './util';

/**
 * Service JS de webOS. L'interface appelle `start` sur le bus, reçoit le port
 * et le jeton du serveur local, puis ne parle plus qu'à lui.
 */
declare const __SERVICE_ID__: string;
declare const __DEBUG__: boolean;

// `webos-service` n'existe que sur la télé.
const Service = require('webos-service');
const service = new Service(__SERVICE_ID__);
setVerbose(__DEBUG__);

process.on('uncaughtException', (e) => log('error', 'service', String((e && e.stack) || e)));
process.on('unhandledRejection', (e) => log('error', 'service', errorMessage(e)));

// webOS arrête un service quelques secondes après son dernier appel. Une
// activité le garde en vie tant que l'interface donne signe de vie.
const IDLE_MS = 3 * 60000;
let activity: any = null;

function keepAlive(): void {
  if (activity) return;
  activity = {};
  service.activityManager.create('movix', (a: any) => {
    activity = a;
  });
  const timer = setInterval(() => {
    if (idleMs() < IDLE_MS) return;
    clearInterval(timer);
    const done = activity;
    activity = null;
    service.activityManager.complete(done, () => {});
  }, 30000);
}

service.register('start', (message: any) => {
  keepAlive();
  startServer().then(
    (info) => message.respond({ returnValue: true, port: info.port, token: info.token }),
    (e) => message.respond({ returnValue: false, errorText: errorMessage(e) }),
  );
});
