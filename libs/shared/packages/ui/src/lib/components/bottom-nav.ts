import { AioTranslate } from '../locale';
import { Component, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { AioIcon } from './icon';

export interface AioNavItem {
  label: string;
  /** ng-icons name, e.g. `lucideHouse`; register it with `provideIcons`. */
  icon: string;
  link: string;
  /** Match the route exactly (use for the home item). */
  exact?: boolean;
}

/**
 * Floating bottom navigation for phones (directive 6).
 * Approved custom component (2026-10-29): built from spartan `hlmBtn` links in
 * a glass container; hidden from `md` up, where `aio-app-shell` shows the
 * spartan sidebar instead.
 */
@Component({
  selector: 'aio-bottom-nav',
  imports: [AioIcon, HlmButton, RouterLink, RouterLinkActive, AioTranslate],
  template: `
    <!-- Fade under the floating nav: content scrolling below it (and behind
         iOS Safari's translucent toolbar) is hidden instead of showing through. -->
    <div class="aio-bottom-scrim md:hidden" aria-hidden="true"></div>
    <div
      class="fixed bottom-[var(--bottom-nav-offset)] z-40 mx-auto flex max-w-md items-stretch gap-2 md:contents"
      [class]="compact() ? 'inset-x-2 sm:inset-x-3' : 'inset-x-3'"
      [class.aio-compact-dock]="compact()"
    >
      <nav
        [attr.aria-label]="label() | aioTranslate"
        class="aio-bottom-navigation glass flex min-w-0 flex-1 items-stretch rounded-[1.375rem] md:hidden"
        [class]="compact() ? 'p-1' : 'gap-1 p-1.5'"
      >
        @for (item of items(); track item.link) {
          <a
            hlmBtn
            variant="ghost"
            [routerLink]="item.link"
            [queryParams]="navigationQueryParams()"
            routerLinkActive
            #rla="routerLinkActive"
            [routerLinkActiveOptions]="{ exact: item.exact ?? false }"
            [attr.aria-current]="rla.isActive ? 'page' : null"
            [attr.data-active]="rla.isActive"
            class="text-muted-foreground data-[active=true]:bg-accent data-[active=true]:text-accent-foreground h-auto min-h-12 min-w-0 flex-1 flex-col gap-0.5 rounded-xl py-1.5 text-[0.6875rem] font-medium"
            [class]="
              compact()
                ? 'px-0.5 max-[359px]:px-0 max-[359px]:text-[0.625rem]'
                : 'px-1'
            "
          >
            <aio-icon [name]="item.icon" />
            <span class="max-w-full truncate">{{
              item.label | aioTranslate
            }}</span>
          </a>
        }
      </nav>
      <ng-content />
    </div>
  `,
})
export class AioBottomNav {
  readonly items = input.required<readonly AioNavItem[]>();
  readonly label = input('ناوبری اصلی');
  readonly compact = input(false);
  readonly navigationQueryParams = input<Readonly<Record<string, string>>>();
}
