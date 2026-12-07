import { apiErrorInterceptor } from 'shared-ui';
import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
  APP_INITIALIZER,
} from '@angular/core';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { routes } from './app.routes';
import {
  csrfInterceptor,
  idempotencyInterceptor,
  ifMatchInterceptor,
  auth401Interceptor,
  CartService,
  SessionService,
  AccountService,
  CatalogService,
} from 'shared-ui';
import { of, forkJoin, catchError, map, tap } from 'rxjs';

/**
 * Shell app.config.ts (TASK-01, TASK-05, TASK-07)
 *
 * The initializer waits only for the BFF session (CSRF token, roles, userId), which the
 * SessionService constructor has already requested, so guards and the header see the real
 * identity on first render. Market, cart and profile load in the background: blocking the
 * first paint on them cost two extra serial round trips.
 */
function initApp(session: SessionService, cart: CartService, account: AccountService, catalog: CatalogService) {
  return () => {
    catalog.validateMarket().subscribe();
    return session.loadSession().pipe(
      tap(() => { if (session.authenticated()) forkJoin([cart.loadCart(), account.loadProfile()]).subscribe({ error: () => {} }); }),
      map(() => undefined),
      catchError(() => of(undefined))
    );
  };
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withInMemoryScrolling({ scrollPositionRestoration: 'top', anchorScrolling: 'enabled' })),
    provideHttpClient(
      withInterceptors([apiErrorInterceptor, csrfInterceptor, idempotencyInterceptor, ifMatchInterceptor, auth401Interceptor])
    ),
    {
      provide: APP_INITIALIZER,
      useFactory: initApp,
      deps: [SessionService, CartService, AccountService, CatalogService],
      multi: true,
    },
  ],
};
