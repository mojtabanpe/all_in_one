import type { MobileNavSection } from '@all-in-one/shared/schemas';
import type { AioNavItem } from '@all-in-one/ui';
import {
  lucideCalendarCheck,
  lucideGraduationCap,
  lucideHeartPulse,
  lucideLanguages,
  lucideSearch,
  lucideWallet,
} from '@ng-icons/lucide';

export const sectionIcons = {
  lucideCalendarCheck,
  lucideGraduationCap,
  lucideHeartPulse,
  lucideLanguages,
  lucideSearch,
  lucideWallet,
};

interface Section extends AioNavItem {
  readonly key: MobileNavSection;
  readonly description: string;
}

export const sections: readonly Section[] = [
  {
    key: 'planner',
    label: 'برنامه‌ریز',
    link: '/planner',
    icon: 'lucideCalendarCheck',
    description: 'کارها، عادت‌ها و تقویم',
  },
  {
    key: 'english',
    label: 'انگلیسی',
    link: '/english',
    icon: 'lucideLanguages',
    description: 'فلش‌کارت و تمرین',
  },
  {
    key: 'health',
    label: 'سلامت',
    link: '/health',
    icon: 'lucideHeartPulse',
    description: 'غذا و فعالیت',
  },
  {
    key: 'expenses',
    label: 'مخارج',
    link: '/expenses',
    icon: 'lucideWallet',
    description: 'ثبت و مرور هزینه‌ها',
  },
  {
    key: 'noche',
    label: 'نوچه',
    link: '/noche',
    icon: 'lucideSearch',
    description: 'جست‌وجوی خرید و سفر',
  },
  {
    key: 'learnkit',
    label: 'آموزش',
    link: '/learnkit',
    icon: 'lucideGraduationCap',
    description: 'دوره‌های تعاملی برنامه‌نویسی و هوش مصنوعی',
  },
];
