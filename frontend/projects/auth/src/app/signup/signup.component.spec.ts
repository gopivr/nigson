import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, it, expect, vi } from 'vitest';
import { SignupComponent } from './signup.component';

describe('SignupComponent password visibility toggle', () => {
  it('initializes password visibility signals to false', () => {
    const component: any = Object.create(SignupComponent.prototype);
    component.showPassword = signal(false);
    component.showConfirmPassword = signal(false);

    expect(component.showPassword()).toBe(false);
    expect(component.showConfirmPassword()).toBe(false);
  });

  it('toggles password visibility and prevents default event', () => {
    const component: any = Object.create(SignupComponent.prototype);
    component.showPassword = signal(false);
    const event = { preventDefault: vi.fn() } as unknown as MouseEvent;

    component.togglePassword(event);
    expect(component.showPassword()).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();

    component.togglePassword(event);
    expect(component.showPassword()).toBe(false);
  });

  it('toggles confirm password visibility independently', () => {
    const component: any = Object.create(SignupComponent.prototype);
    component.showPassword = signal(false);
    component.showConfirmPassword = signal(false);
    const event = { preventDefault: vi.fn() } as unknown as MouseEvent;

    component.toggleConfirmPassword(event);
    expect(component.showConfirmPassword()).toBe(true);
    expect(component.showPassword()).toBe(false);
    expect(event.preventDefault).toHaveBeenCalled();

    component.toggleConfirmPassword();
    expect(component.showConfirmPassword()).toBe(false);
  });
});

describe('SignupComponent registration fallback', () => {
  function submitWith(status: number) {
    const component: any = Object.create(SignupComponent.prototype);
    Object.assign(component, {
      error: signal<string | null>(null), submitting: signal(false), complete: signal(false),
      firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', password: 'Secret-pass-1', confirmPassword: 'Secret-pass-1',
      http: { post: () => ({ subscribe: (handlers: any) => handlers.error({ status }) }) }
    });
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { origin: 'https://stage.nigson.com', protocol: 'https:', hostname: 'stage.nigson.com', port: '', assign } });
    component.submit({ valid: true });
    vi.unstubAllGlobals();
    return { component, assign };
  }

  it('sends the visitor to the identity sign-up form when the registration API is not enabled', () => {
    const { component, assign } = submitWith(404);
    expect(assign).toHaveBeenCalledTimes(1);
    const target = new URL(assign.mock.calls[0][0]);
    expect(target.pathname).toBe('/bff/login');
    expect(target.searchParams.get('action')).toBe('register');
    expect(component.password).toBe('');
    expect(component.error()).toBeNull();
  });

  it('keeps showing errors for other failures', () => {
    const { component, assign } = submitWith(400);
    expect(assign).not.toHaveBeenCalled();
    expect(component.error()).toContain('Check the information');
  });
});
