/** Annulation d'un travail : `AbortController` n'existe pas dans le Node 8 de webOS 5. */
export class Cancel {
  cancelled = false;
  private listeners: Array<() => void> = [];

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    const list = this.listeners;
    this.listeners = [];
    for (const fn of list) fn();
  }

  /** Appelle [fn] à l'annulation (tout de suite si elle a déjà eu lieu) ; rend de quoi se désabonner. */
  on(fn: () => void): () => void {
    if (this.cancelled) {
      fn();
      return () => {};
    }
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }
}

export function errorMessage(e: unknown): string {
  return String((e && (e as Error).message) || e);
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
let verbose = false;
export function setVerbose(v: boolean): void {
  verbose = v;
}
export function log(level: LogLevel, tag: string, message: string): void {
  if (level === 'debug' && !verbose) return;
  const line = `[${tag}] ${message}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Hôte d'une URL absolue, en minuscules, sans point final ; `null` si illisible. */
export function hostnameOf(url: string): string | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url.trim());
  if (!m) return null;
  const hostPort = m[1].slice(m[1].lastIndexOf('@') + 1);
  if (hostPort.startsWith('[')) {
    const end = hostPort.indexOf(']');
    return end < 0 ? null : hostPort.slice(0, end + 1).toLowerCase();
  }
  const host = hostPort.split(':')[0];
  return host ? host.toLowerCase().replace(/\.+$/, '') : null;
}

export type Headers = { [name: string]: string };

export function getHeader(h: Headers, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const k of Object.keys(h)) if (k.toLowerCase() === wanted) return h[k];
  return undefined;
}

export function removeHeader(h: Headers, name: string): void {
  const wanted = name.toLowerCase();
  for (const k of Object.keys(h)) if (k.toLowerCase() === wanted) delete h[k];
}

/** Pose [name] avec sa casse, en retirant une éventuelle autre casse du même nom. */
export function setHeader(h: Headers, name: string, value: string): void {
  removeHeader(h, name);
  h[name] = value;
}
