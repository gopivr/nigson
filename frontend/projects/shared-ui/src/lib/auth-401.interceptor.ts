import { HttpInterceptorFn, HttpErrorResponse, HttpContextToken } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';

/** Public price reads, which the server refuses only when a stale session cookie was sent. */
const PRICE_READ = /^\/api\/v1\/catalogue\/skus\/[A-Fa-f0-9-]{36}\/price(?:\?|$)/;
const GUEST_RETRY = new HttpContextToken<boolean>(() => false);
let redirectingForExpiry = false;

/**
 * Auth 401 Interceptor
 *
 * Logs 401s without aggressively wiping active user sessions,
 * allowing UI services to gracefully handle missing optional endpoints.
 * A refused public price read is retried once: the server cleared the expired session
 * cookie with that refusal, so the retry is an ordinary guest read.
 */
export const auth401Interceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router, { optional: true });
  return next(req).pipe(
    catchError((err: any) => {
      if (err instanceof HttpErrorResponse && err.status === 401) {
        if (req.method === 'GET' && PRICE_READ.test(req.url) && !req.context.get(GUEST_RETRY)) {
          return next(req.clone({ context: req.context.set(GUEST_RETRY, true) }));
        }
        const isSessionProbe = req.url.split('?')[0] === '/bff/session';
        if (!isSessionProbe && router && !redirectingForExpiry) {
          redirectingForExpiry = true;
          const returnTo = router.url.startsWith('/auth/') ? '/account' : router.url;
          void router.navigate(['/auth/login'], { queryParams: { returnTo, reason: 'session-expired' } }).finally(() => {
            redirectingForExpiry = false;
          });
        }
        console.warn(`[AuthInterceptor] 401 from ${req.url}`);
      }
      return throwError(() => err);
    })
  );
};
