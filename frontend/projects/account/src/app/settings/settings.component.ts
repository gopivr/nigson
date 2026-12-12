import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ShopService, SessionService, AccountService } from 'shared-ui';
import { LucideLogOut, LucideUserX, LucideShieldCheck, LucideLock } from '@lucide/angular';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, LucideLogOut, LucideUserX, LucideShieldCheck, LucideLock],
  template: `
    <div class="w-full min-w-0 space-y-6" *ngIf="user()">
      <div class="rounded-2xl border border-hairline bg-white p-4 sm:p-6 md:p-8">
        <h3 class="text-sm font-extrabold uppercase tracking-widest">Security</h3>
        <div class="mt-5 rounded-2xl border border-hairline bg-surface-alt p-4">
          <p class="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink/60 sm:tracking-[0.18em]">
            <svg lucideShieldCheck class="h-3.5 w-3.5 shrink-0 text-brand"></svg>
            <span>Password managed by Nigson Identity</span>
          </p>
          <p class="mt-2 text-sm text-ink/70">Nigson never stores your password. Change it on Nigson Identity, then you will return here automatically.</p>
          <button (click)="changePassword()" class="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-full bg-brand px-5 py-2.5 text-xs font-semibold text-white hover:bg-brand-deep">
            <svg lucideLock class="h-3.5 w-3.5"></svg> Change password
          </button>
        </div>
      </div>

      <div class="rounded-2xl border border-hairline bg-white p-4 sm:p-6 md:p-8">
        <h3 class="text-sm font-extrabold uppercase tracking-widest">Privacy</h3>
        <div class="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
          <button (click)="logout()" [disabled]="loggingOut()" class="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-ink px-5 py-3 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-white disabled:opacity-70">
            <svg lucideLogOut class="h-4 w-4 shrink-0"></svg>{{ loggingOut() ? 'Signing out...' : 'Sign out' }}
          </button>
          <button (click)="deactivateAccount()" [disabled]="deactivating()" class="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-brand px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-brand-deep disabled:opacity-60">
            <svg lucideUserX class="h-4 w-4 shrink-0"></svg>{{ deactivating() ? 'Deactivating...' : 'Deactivate account' }}
          </button>
        </div>
      </div>
    </div>
  `
})
export class SettingsComponent {
  private shop = inject(ShopService);
  private session = inject(SessionService);
  private account = inject(AccountService);
  user = this.shop.user;
  loggingOut = signal(false);
  deactivating = signal(false);

  logout() { this.loggingOut.set(true); this.shop.signOut().subscribe(() => { window.location.href = '/'; }); }
  changePassword() { this.session.changePassword('/account/settings'); }
  deactivateAccount() {
    if (!confirm('Deactivate your Nigson account? You will be signed out and will not be able to use the account until it is restored by support.')) return;
    this.deactivating.set(true);
    this.account.deactivateAccount().subscribe({
      next: () => this.shop.signOut().subscribe(() => { window.location.href = '/'; }),
      error: () => this.deactivating.set(false)
    });
  }
}
