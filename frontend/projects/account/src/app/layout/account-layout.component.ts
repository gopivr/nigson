import { WishlistService } from 'shared-ui';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { NavigationEnd, RouterLink, RouterOutlet, Router, RouterLinkActive } from '@angular/router';
import { filter } from 'rxjs';
import { AffiliateService, AccountService, OrderService, ShopService, SessionService } from 'shared-ui';
import {
  LucideUser, LucidePackage, LucideLogOut, LucideSettings,
  LucideHeart, LucideClipboardList, LucideMapPin, LucideHandshake, LucideChevronDown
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
    LucideHeart, LucideClipboardList, LucideMapPin, LucideHandshake, LucideChevronDown
  ],
  template: `
    <div *ngIf="!shop.user() && !session.authenticated()" class="pt-12 pb-16 text-center text-muted-ink">
      Redirecting to sign in...
    </div>

    <section *ngIf="shop.user() || session.authenticated()" class="min-h-screen overflow-x-clip bg-white pt-6 pb-16 md:pt-8">
      <div class="mx-auto w-full max-w-7xl px-4 sm:px-6">
        <!-- Header -->
        <div class="mb-6 flex items-center gap-3.5 sm:gap-5">
          <div
            class="grid h-12 w-12 shrink-0 place-items-center rounded-full text-base font-extrabold text-white sm:h-16 sm:w-16 sm:text-xl"
            [ngStyle]="{'background': avatarBg()}"
          >
            {{ initialsOf(shop.user()?.fullName || session.fullName()) }}
          </div>
          <div class="min-w-0 flex-1">
            <p class="text-[11px] font-semibold uppercase tracking-[0.25em] text-brand">Welcome back</p>
            <h1 class="break-words text-2xl font-extrabold tracking-[-0.02em] text-ink sm:text-3xl md:text-4xl">{{ shop.user()?.fullName || session.fullName() || 'Customer' }}</h1>
            <p class="break-all text-sm text-muted-ink">{{ shop.user()?.email || session.email() }}</p>
          </div>
        </div>

        <div class="grid grid-cols-1 items-start gap-5 sm:gap-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-8">
          <!-- Sidebar / Mobile Collapsible Account Menu -->
          <aside class="account-sidebar h-fit w-full min-w-0 max-w-full rounded-2xl border border-hairline bg-white p-2.5 shadow-sm lg:sticky lg:top-24 lg:self-start lg:p-3">
            <!-- Mobile Menu Toggle -->
            <button
              type="button"
              (click)="mobileMenuOpen.set(!mobileMenuOpen())"
              [attr.aria-expanded]="mobileMenuOpen()"
              aria-controls="account-nav-panel"
              class="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl bg-surface-alt/70 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-alt lg:hidden"
            >
              <span class="flex min-w-0 items-center gap-2.5">
                <ng-container [ngSwitch]="currentSection().icon">
                  <svg *ngSwitchCase="'user'" lucideUser class="h-4 w-4 shrink-0 text-brand"></svg>
                  <svg *ngSwitchCase="'package'" lucidePackage class="h-4 w-4 shrink-0 text-brand"></svg>
                  <svg *ngSwitchCase="'mapPin'" lucideMapPin class="h-4 w-4 shrink-0 text-brand"></svg>
                  <svg *ngSwitchCase="'heart'" lucideHeart class="h-4 w-4 shrink-0 text-brand"></svg>
                  <svg *ngSwitchCase="'clipboardList'" lucideClipboardList class="h-4 w-4 shrink-0 text-brand"></svg>
                  <svg *ngSwitchCase="'handshake'" lucideHandshake class="h-4 w-4 shrink-0 text-brand"></svg>
                  <svg *ngSwitchCase="'settings'" lucideSettings class="h-4 w-4 shrink-0 text-brand"></svg>
                </ng-container>
                <span class="truncate text-sm font-bold text-ink">{{ currentSection().label }}</span>
                <span *ngIf="currentSection().badge" class="shrink-0 rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-bold text-brand">
                  {{ currentSection().badge }}
                </span>
              </span>
              <span class="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-muted-ink">
                <span>{{ mobileMenuOpen() ? 'Close' : 'Menu' }}</span>
                <svg lucideChevronDown class="h-4 w-4 transition-transform duration-200" [class.rotate-180]="mobileMenuOpen()"></svg>
              </span>
            </button>

            <nav
              id="account-nav-panel"
              aria-label="Account navigation"
              class="flex-col space-y-1"
              [ngClass]="mobileMenuOpen() ? 'mt-2.5 flex border-t border-hairline pt-2.5 lg:mt-0 lg:border-t-0 lg:pt-0' : 'hidden lg:flex'"
            >
              <!-- Profile -->
              <a 
                routerLink="/account" 
                routerLinkActive="account-nav-active bg-brand text-white"
                [routerLinkActiveOptions]="{exact: true}"
                (click)="mobileMenuOpen.set(false)"
                class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"
              >
                <svg lucideUser class="h-4 w-4 shrink-0"></svg> My Profile
              </a>
              <!-- Orders -->
              <a 
                routerLink="/account/orders" 
                routerLinkActive="account-nav-active bg-brand text-white"
                (click)="mobileMenuOpen.set(false)"
                class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"
              >
                <svg lucidePackage class="h-4 w-4 shrink-0"></svg> My Orders
                <span *ngIf="orderSvc.totalElements()" class="ml-auto rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-bold text-brand">
                  {{ orderSvc.totalElements() }}
                </span>
              </a>
              <!-- Addresses (TASK-49) -->
              <a 
                routerLink="/account/addresses" 
                routerLinkActive="account-nav-active bg-brand text-white"
                (click)="mobileMenuOpen.set(false)"
                class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"
              >
                <svg lucideMapPin class="h-4 w-4 shrink-0"></svg> Addresses
                <span *ngIf="accountSvc.addresses().length" class="ml-auto rounded-full bg-surface-alt px-2 py-0.5 text-[10px] font-bold text-muted-ink">
                  {{ accountSvc.addresses().length }}
                </span>
              </a>
              <!-- Wishlist -->
              <a 
                routerLink="/account/wishlist" 
                routerLinkActive="account-nav-active bg-brand text-white"
                (click)="mobileMenuOpen.set(false)"
                class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"
              >
                <svg lucideHeart class="h-4 w-4 shrink-0"></svg> Wishlist
                <span *ngIf="wishlist.items().length" class="ml-auto rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-bold text-brand">
                  {{ wishlist.items().length }}
                </span>
              </a>
              <!-- Quote Requests -->
              <a 
                routerLink="/account/quotes" 
                routerLinkActive="account-nav-active bg-brand text-white"
                (click)="mobileMenuOpen.set(false)"
                class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"
              >
                <svg lucideClipboardList class="h-4 w-4 shrink-0"></svg> Quote Requests
              </a>
              <a *ngIf="session.isBusinessPartner()" routerLink="/account/business" routerLinkActive="account-nav-active bg-brand text-white" (click)="mobileMenuOpen.set(false)" class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"><svg lucideHandshake aria-hidden="true" class="h-4 w-4 shrink-0"></svg> Business account</a>
              <a *ngIf="affiliate.state()==='ACTIVE' || affiliate.state()==='SUSPENDED'" routerLink="/account/affiliate" routerLinkActive="account-nav-active bg-brand text-white" (click)="mobileMenuOpen.set(false)" class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"><svg lucideHandshake aria-hidden="true" class="h-4 w-4 shrink-0"></svg> Affiliate</a>
              <!-- Settings -->
              <a 
                routerLink="/account/settings" 
                routerLinkActive="account-nav-active bg-brand text-white"
                (click)="mobileMenuOpen.set(false)"
                class="account-nav-link inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-alt"
              >
                <svg lucideSettings class="h-4 w-4 shrink-0"></svg> Settings
              </a>
              <!-- Admin Portal Shortcut -->
              <a 
                *ngIf="session.isStaff()"
                routerLink="/admin" 
                (click)="mobileMenuOpen.set(false)"
                class="my-1 inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl border border-brand/30 px-4 py-3 text-sm font-bold text-brand shadow-sm transition-colors hover:bg-brand/10"
              >
                <svg lucideSettings class="h-4 w-4 shrink-0"></svg> Staff Portal →
              </a>
              <!-- Divider + Logout -->
              <button
                type="button"
                (click)="mobileMenuOpen.set(false); logout()"
                class="mt-2 inline-flex min-h-[44px] w-full items-center gap-3 rounded-xl border-t border-hairline px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-rose-50 hover:text-rose-600"
              >
                <svg lucideLogOut class="h-4 w-4 shrink-0"></svg> Logout
              </button>
            </nav>
          </aside>
          
          <!-- Main Content -->
          <div class="w-full min-w-0">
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
  private destroyRef = inject(DestroyRef);
  shop = inject(ShopService);
  session = inject(SessionService);
  accountSvc = inject(AccountService);
  orderSvc = inject(OrderService);
  router = inject(Router);
  mobileMenuOpen = signal(false);
  currentPath = signal(this.router.url);

  readonly currentSection = computed(() => {
    const path = this.currentPath().split('?')[0].split('#')[0];
    if (path.startsWith('/account/orders')) return { label: 'My Orders', icon: 'package', badge: this.orderSvc.totalElements() };
    if (path.startsWith('/account/addresses')) return { label: 'Addresses', icon: 'mapPin', badge: this.accountSvc.addresses().length };
    if (path.startsWith('/account/wishlist')) return { label: 'Wishlist', icon: 'heart', badge: this.wishlist.items().length };
    if (path.startsWith('/account/quotes')) return { label: 'Quote Requests', icon: 'clipboardList', badge: 0 };
    if (path.startsWith('/account/business')) return { label: 'Business account', icon: 'handshake', badge: 0 };
    if (path.startsWith('/account/affiliate')) return { label: 'Affiliate', icon: 'handshake', badge: 0 };
    if (path.startsWith('/account/settings')) return { label: 'Settings', icon: 'settings', badge: 0 };
    return { label: 'My Profile', icon: 'user', badge: 0 };
  });

  ngOnInit() {
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe((event) => {
      this.currentPath.set(event.urlAfterRedirects || event.url);
      this.mobileMenuOpen.set(false);
    });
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
