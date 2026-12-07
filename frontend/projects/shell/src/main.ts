import { initFederation } from '@angular-architects/native-federation';
import { rememberLazyRemotes, splitManifest } from './app/remotes';

async function bootstrap() {
  const maxRetries = 5;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const manifest = await fetch('federation.manifest.json', { cache: 'no-cache' }).then(r => {
        if (!r.ok) throw new Error('federation manifest ' + r.status);
        return r.json() as Promise<Record<string, string>>;
      });
      const { eager, lazy } = splitManifest(manifest);
      rememberLazyRemotes(lazy);
      await initFederation(eager, {
        hostRemoteEntry: { url: './remoteEntry.json' },
      });
      await import('./bootstrap');
      return;
    } catch (err) {
      if (attempt < maxRetries) {
        console.warn(`[Shell] Remote micro-frontends still initializing (attempt ${attempt}/${maxRetries}). Retrying in 2s...`);
        await new Promise(r => setTimeout(r, 2000));
      } else {
        console.warn('[Shell] Could not initialize all remote micro-frontends; booting with local fallbacks.');
        await import('./bootstrap');
        return;
      }
    }
  }
}

bootstrap();
