import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import {
  AioTranslate,
  AioAppShell,
  AioButton,
  AioIcon,
  type AioNavItem,
  provideIcons,
} from '@all-in-one/ui';
import { AuthStore } from '@all-in-one/web/shared';
import {
  lucideLayoutDashboard,
  lucideLibrary,
  lucideLogOut,
  lucideUserRound,
  lucidePalette,
  lucideReceipt,
  lucideShieldCheck,
  lucideUsers,
  lucideSparkles,
  lucideWallet,
  lucidePlay,
} from '@ng-icons/lucide';

@Component({
  selector: 'admin-layout',
  imports: [
    RouterLink,
    AioAppShell,
    AioButton,
    AioIcon,
    RouterOutlet,
    AioTranslate,
  ],
  providers: [
    provideIcons({
      lucideLayoutDashboard,
      lucideLibrary,
      lucideLogOut,
      lucideUserRound,
      lucidePalette,
      lucideReceipt,
      lucideShieldCheck,
      lucideUsers,
      lucideSparkles,
      lucideWallet,
      lucidePlay,
    }),
  ],
  template: `
    <aio-app-shell appName="Poshtetgarm" [navItems]="nav">
      <a
        aioShellActions
        aioBtn
        variant="ghost"
        size="icon"
        class="size-11"
        routerLink="/account"
        [attr.aria-label]="'حساب کاربری' | aioTranslate"
      >
        <aio-icon name="lucideUserRound" size="sm" />
      </a>
      <button
        aioShellActions
        aioBtn
        variant="ghost"
        class="h-11"
        (click)="logout()"
      >
        <aio-icon name="lucideLogOut" size="sm" />
        {{ 'خروج' | aioTranslate }}
      </button>
      <router-outlet />
    </aio-app-shell>
  `,
})
export class Layout {
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  protected readonly nav: readonly AioNavItem[] = [
    { label: 'داشبورد', icon: 'lucideLayoutDashboard', link: '/', exact: true },
    { label: 'کاربران', icon: 'lucideUsers', link: '/users' },
    { label: 'مدیریت مخارج', icon: 'lucideWallet', link: '/expenses' },
    { label: 'محتوا', icon: 'lucideLibrary', link: '/content' },
    { label: 'اشتراک', icon: 'lucideReceipt', link: '/billing' },
    { label: 'هوش مصنوعی', icon: 'lucideSparkles', link: '/ai' },
    { label: 'طراحی', icon: 'lucidePalette', link: '/design' },
    { label: 'درایو صوت و ویدیو', icon: 'lucidePlay', link: '/notebooks' },
  ];

  protected async logout() {
    await this.auth.logout();
    await this.router.navigate(['/login']);
  }
}
