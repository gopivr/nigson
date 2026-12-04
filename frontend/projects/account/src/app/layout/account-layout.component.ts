import { WishlistService } from 'shared-ui';
import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, RouterOutlet, Router, RouterLinkActive } from '@angular/router';
import { AffiliateService, AccountService, OrderService, ShopService, SessionService } from 'shared-ui';
import {
  LucideUser, LucidePackage, LucideLogOut, LucideSettings,
  LucideHeart, LucideClipboardList, LucideMapPin, LucideHandshake
} from '@lucide/angular';

@Component({
  selector: 'app-account-layout',
  standalone: true,
  styles: [`
    :host .account-nav-link.account-nav-active,
    :host .account-nav-link.account-nav-active:hover,
    :host .account-nav-link.account-nav-active:focus-visible {
      background-color: #d71920 !important;
      color: #fff !important;
    }
    :host .account-nav-link.account-nav-active svg { color: currentColor !important; }
    :host .account-nav-link.account-nav-active > span {
      background-color: rgb(255 255 255 / 20%) !important;
      color: #fff !important;
    }
  `],
  imports: [
    CommonModule, RouterLink, RouterOutlet, RouterLinkActive,
    LucideUser, LucidePackage, LucideLogOut, LucideSettings,
    LucideHeart, LucideClipboardList, LucideMapPin, LucideHandshake
  ],
  template: `
    <div *ngIf="!shop.user() && !session.authenticated()" class="pt-12 pb-16 text-center text-muted-ink">
      Redirecting to sign in...
    </div>

    <section *ngIf="shop.user() || session.authenticated()" class="pt-6 pb-16 md:pt-8 bg-white min-h-screen">
      <div class="mx-auto max-w-7xl px-6">
        <!-- Header -->
        <div class="mb-6 flex items-center gap-5">
          <div
            class="grid h-16 w-16 place-items-center rounded-full text-white text-xl font-extrabold"
            [ngStyle]="{'background': avatarBg()}"
          >
            {{ initialsOf(shop.user()?.fullName || session.fullName()) }}
          </div>
          <div>
            <p class="text-[11px] font-semibold uppercase tracking-[0.25em] text-brand">Welcome back</p>
            <h1 class="text-3xl md:text-4xl font-extrabold tracking-[-0.02em] text-ink">{{ shop.user()?.fullName || session.fullName() || 'Customer' }}</h1>
            <p class="text-sm text-muted-ink">{{ shop.user()?.email || session.email() }}</p>
          </div>
        </div>

        <div class="grid items-start gap-8 lg:grid-cols-[260px_1fr]">
          <!-- Sidebar -->
          <aside class="account-sidebar h-fit rounded-2xl border border-hairline bg-white p-3 shadow-sm lg:sticky lg:top-24 lg:self-start">
            <nav class="flex flex-col space-y-1">
              <!-- Profile -->
              <a 
                routerLink="/account" 
                routerLinkActive="account-nav-active bg-brand text-white"
                [routerLinkActiveOptions]="{exact: true}"
                class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"
              >
                <svg lucideUser class="h-4 w-4"></svg> My Profile
              </a>
              <!-- Orders -->
              <a 
                routerLink="/account/orders" 
                routerLinkActive="account-nav-active bg-brand text-white"
                class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"
              >
                <svg lucidePackage class="h-4 w-4"></svg> My Orders
                <span *ngIf="orderSvc.totalElements()" class="ml-auto rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-bold text-brand">
                  {{ orderSvc.totalElements() }}
                </span>
              </a>
              <!-- Addresses (TASK-49) -->
              <a 
                routerLink="/account/addresses" 
                routerLinkActive="account-nav-active bg-brand text-white"
                class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"
              >
                <svg lucideMapPin class="h-4 w-4"></svg> Addresses
                <span *ngIf="accountSvc.addresses().length" class="ml-auto rounded-full bg-surface-alt px-2 py-0.5 text-[10px] font-bold text-muted-ink">
                  {{ accountSvc.addresses().length }}
                </span>
              </a>
              <!-- Wishlist -->
              <a 
                routerLink="/account/wishlist" 
                routerLinkActive="account-nav-active bg-brand text-white"
                class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"
              >
                <svg lucideHeart class="h-4 w-4"></svg> Wishlist
                <span *ngIf="wishlist.items().length" class="ml-auto rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-bold text-brand">
                  {{ wishlist.items().length }}
                </span>
              </a>
              <!-- Quote Requests -->
              <a 
                routerLink="/account/quotes" 
                routerLinkActive="account-nav-active bg-brand text-white"
                class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"
              >
                <svg lucideClipboardList class="h-4 w-4"></svg> Quote Requests
              </a>
              <a *ngIf="session.isBusinessPartner()" routerLink="/account/business" routerLinkActive="account-nav-active bg-brand text-white" class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"><svg lucideHandshake aria-hidden="true" class="h-4 w-4 shrink-0"></svg> Business account</a>
              <a *ngIf="affiliate.state()==='ACTIVE' || affiliate.state()==='SUSPENDED'" routerLink="/account/affiliate" routerLinkActive="account-nav-active bg-brand text-white" class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"><svg lucideHandshake aria-hidden="true" class="h-4 w-4 shrink-0"></svg> Affiliate</a>
              <!-- Settings -->
              <a 
                routerLink="/account/settings" 
                routerLinkActive="account-nav-active bg-brand text-white"
                class="account-nav-link inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold transition-colors text-ink"
              >
                <svg lucideSettings class="h-4 w-4"></svg> Settings
              </a>
              <!-- Admin Portal Shortcut -->
              <a 
                *ngIf="session.isStaff()"
                routerLink="/admin" 
                class="inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold transition-colors text-brand hover:bg-brand/10 border border-brand/30 my-1 shadow-sm"
              >
                <svg lucideSettings class="h-4 w-4"></svg> Staff Portal →
              </a>
              <!-- Divider + Logout -->
              <button
                (click)="logout()"
                class="mt-2 inline-flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink hover:bg-rose-50 hover:text-rose-600 border-t border-hairline transition-colors"
              >
                <svg lucideLogOut class="h-4 w-4"></svg> Logout
              </button>
            </nav>
          </aside>
          
          <!-- Main Content -->
          <div>
            <router-outlet></router-outlet>
          </div>
        </div>
      </div>
    </section>
  `
})
export class AccountLayoutComponent implements OnInit {
  readonly affiliate = inject(AffiliateService);
  readonly wishlist = inject(WishlistService);
  shop = inject(ShopService);
  session = inject(SessionService);
  accountSvc = inject(AccountService);
  orderSvc = inject(OrderService);
  router = inject(Router);

  ngOnInit() {
    this.affiliate.load().subscribe({error:()=>{}});
    const destination=this.session.consumeLoginReturn();
    if(destination && destination!==this.router.url){ this.router.navigateByUrl(destination); return; }
    if (!this.shop.user() && this.session.authenticated()) {
      this.shop.user.set({
        id: this.session.userId() || 'user',
        fullName: this.session.fullName() || 'Nigson Customer',
        email: this.session.email() || '',
        roles: this.session.roles() || ['CUSTOMER'],
        createdAt: new Date().toISOString()
      });
    }

    if (!this.shop.user() && !this.session.authenticated()) {
      this.router.navigate(['/auth/login'], { queryParams: { redirect: '/account' } });
    } else {
      this.accountSvc.loadAddresses().subscribe();
    }
  }

  logout() {
    this.shop.signOut().subscribe(() => this.router.navigate(['/']));
  }

  initialsOf(name?: string | null): string {
    const n = name || this.session.fullName();
    if (!n) return 'U';
    return n.split(' ').map(s => s[0]).join('').substring(0, 2).toUpperCase();
  }

  avatarBg(): string {
    const name = this.shop.user()?.fullName || this.session.fullName() || '';
    const colors = ['#10B981', '#2563EB', '#7C3AED', '#DB2777', '#D97706'];
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return colors[h % colors.length];
  }
}
