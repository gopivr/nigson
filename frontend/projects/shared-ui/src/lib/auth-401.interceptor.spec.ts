import '@angular/compiler';
import { HttpErrorResponse, HttpRequest, HttpResponse } from '@angular/common/http';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, it, expect, vi } from 'vitest';
import { auth401Interceptor } from './auth-401.interceptor';

const PRICE = '/api/v1/catalogue/skus/01a22b65-6e8c-751d-96ef-3feac3f3f4f4/price?market=NG&quantity=1&preview=true';
const refused = () => throwError(() => new HttpErrorResponse({ status: 401, url: PRICE }));

describe('auth401Interceptor', () => {
  it('retries a refused public price read once as a guest', async () => {
    const next = vi.fn().mockReturnValueOnce(refused()).mockReturnValueOnce(of(new HttpResponse({ status: 200, body: { unitAmount: '10.00' } })));
    const res: any = await firstValueFrom(auth401Interceptor(new HttpRequest('GET', PRICE), next));
    expect(res.status).toBe(200);
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('gives up after the single retry', async () => {
    const next = vi.fn().mockImplementation(refused);
    await expect(firstValueFrom(auth401Interceptor(new HttpRequest('GET', PRICE), next))).rejects.toMatchObject({ status: 401 });
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('never retries other 401s', async () => {
    const next = vi.fn().mockImplementation(() => throwError(() => new HttpErrorResponse({ status: 401 })));
    await expect(firstValueFrom(auth401Interceptor(new HttpRequest('GET', '/api/v1/me/orders'), next))).rejects.toMatchObject({ status: 401 });
    expect(next).toHaveBeenCalledTimes(1);
  });
});
