import { loadRemoteModule } from '@angular-architects/native-federation';

/**
 * Remotes a shopper needs on most first visits are registered during initFederation; the rest
 * (sign-in, account, staff) are registered on first use so their remoteEntry.json and shared
 * metadata are not fetched before the storefront can paint.
 */
export const EAGER_REMOTES = ['marketing', 'shop'];
const LAZY_KEY = '__nigsonLazyRemotes';

export function splitManifest(manifest: Record<string, string>): { eager: Record<string, string>; lazy: Record<string, string> } {
  const eager: Record<string, string> = {};
  const lazy: Record<string, string> = {};
  for (const [name, url] of Object.entries(manifest)) (EAGER_REMOTES.includes(name) ? eager : lazy)[name] = url;
  return { eager, lazy };
}

export function rememberLazyRemotes(lazy: Record<string, string>): void {
  (globalThis as Record<string, unknown>)[LAZY_KEY] = lazy;
}

export function loadRemote<T = any>(remoteName: string, exposedModule: string): Promise<T> {
  const lazy = ((globalThis as Record<string, unknown>)[LAZY_KEY] ?? {}) as Record<string, string>;
  const remoteEntry = lazy[remoteName];
  return remoteEntry
    ? loadRemoteModule<T>({ remoteEntry, remoteName, exposedModule })
    : loadRemoteModule<T>(remoteName, exposedModule);
}
