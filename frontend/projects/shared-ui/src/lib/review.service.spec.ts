import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ReviewService } from './review.service';
import { SessionService } from './session.service';

describe('ReviewService', () => {
  it('loads the BFF session and submits a review with cookie and CSRF proof', async () => {
    const http = { post: vi.fn(() => of({ id: 'review-1' })) };
    const session = {
      csrfToken: vi.fn(() => null),
      authenticated: vi.fn(() => true),
      loadSession: vi.fn(() => of({ authenticated: true, csrfToken: 'csrf-proof' }))
    };
    const injector = Injector.create({ providers: [
      { provide: HttpClient, useValue: http },
      { provide: SessionService, useValue: session }
    ] });
    const service = runInInjectionContext(injector, () => new ReviewService());

    await firstValueFrom(service.submitReview({
      kind: 'PRODUCT', productId: 'product-1', orderLineId: 'line-1', rating: 5, body: 'Excellent'
    }));

    expect(session.loadSession).toHaveBeenCalledOnce();
    const options = http.post.mock.calls[0][2];
    expect(http.post.mock.calls[0][0]).toBe('/api/v1/me/reviews');
    expect(options.withCredentials).toBe(true);
    expect(options.headers['X-CSRF-TOKEN']).toBe('csrf-proof');
    expect(options.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
