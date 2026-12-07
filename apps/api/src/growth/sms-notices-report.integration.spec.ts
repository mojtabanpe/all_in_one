import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@all-in-one/api/db';
import { GrowthService } from './growth.service';

describe.skipIf(process.env['GROWTH_DB_INTEGRATION'] !== '1')(
  'SMS notice PostgreSQL report',
  () => {
    let prisma: PrismaService;
    let service: GrowthService;
    const ids: string[] = [];
    // A fixed future "now" keeps these rows apart from any real data.
    const now = new Date('2031-05-20T10:00:00Z');
    const HOUR = 3_600_000;
    const at = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * HOUR);
    beforeAll(() => {
      const url = process.env['DATABASE_URL'];
      if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
        throw new Error('An explicit local database is required');
      prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
      service = new GrowthService(prisma);
    });
    afterAll(async () => {
      if (prisma) {
        await prisma.user.deleteMany({ where: { id: { in: ids } } });
        await prisma.$disconnect();
      }
    });
    let phones = 0;
    const account = async (
      extra: { role?: 'CUSTOMER' | 'ADMIN'; signupSource?: string } = {},
    ) => {
      const user = await prisma.user.create({
        data: {
          role: extra.role ?? 'CUSTOMER',
          signupSource: extra.signupSource ?? null,
          phone: `+9890000${String(++phones).padStart(5, '0')}`,
          phoneVerifiedAt: at(24 * 3),
          createdAt: at(24 * 3),
        },
      });
      ids.push(user.id);
      return user.id;
    };
    const notice = (
      userId: string,
      kind: string,
      hoursAgo: number,
      extra: {
        providerMessageId?: string | null;
        deliveryStatus?: string | null;
      } = {},
    ) =>
      prisma.smsNotice.create({
        data: {
          userId,
          kind,
          createdAt: at(hoursAgo),
          ...extra,
        },
      });
    const review = (userId: string, hoursAgo: number) =>
      prisma.englishReviewDay.create({
        data: {
          userId,
          date: at(hoursAgo),
          reviews: 1,
          firstReviewAt: at(hoursAgo),
          lastReviewAt: at(hoursAgo),
        },
      });

    it('counts accepted sends, delivery statuses, judged returns and excludes test accounts', async () => {
      // Returned 10 hours after its SMS (sent 72 hours ago), confirmed delivered.
      const back = await account();
      await notice(back, 'ACCOUNT_READY', 72, {
        providerMessageId: '1001',
        deliveryStatus: 'DELIVERED',
      });
      await review(back, 62);
      // Reviewed 10 hours after the SMS, but the day's last review fell after the 48-hour window: a return (legacy untracked).
      const spanned = await account();
      await notice(spanned, 'ACCOUNT_READY', 70);
      await prisma.englishReviewDay.create({
        data: {
          userId: spanned,
          date: at(60),
          reviews: 2,
          firstReviewAt: at(60),
          lastReviewAt: at(20),
        },
      });
      // Acted only before the SMS: not a return; delivery failed.
      const before = await account();
      await notice(before, 'ACCOUNT_READY', 60, {
        providerMessageId: '1002',
        deliveryStatus: 'FAILED',
      });
      await review(before, 70);
      // Acted 50 hours after: outside the 48-hour window; delivery unknown.
      const late = await account();
      await notice(late, 'FIRST_STEP', 60, {
        providerMessageId: '1003',
        deliveryStatus: 'UNKNOWN',
      });
      await review(late, 10);
      // Too recent to judge; delivery pending.
      const fresh = await account();
      await notice(fresh, 'FIRST_STEP', 5, {
        providerMessageId: '1004',
        deliveryStatus: 'PENDING',
      });
      // Out of the 30-day window.
      const old = await account();
      await notice(old, 'TRIAL_ENDING', 24 * 31);
      // Test accounts never count.
      await notice(await account({ role: 'ADMIN' }), 'ACCOUNT_READY', 30);
      await notice(await account({ signupSource: 'qa' }), 'ACCOUNT_READY', 30);

      const report = await service.smsNotices(now);
      expect(report.days).toBe(30);
      expect(report.returnHours).toBe(48);
      expect(report.rows).toEqual([
        {
          kind: 'ACCOUNT_READY',
          sent: 3,
          delivered: 1,
          failed: 1,
          pending: 0,
          untracked: 1,
          mature: 3,
          returned: 2,
          lastSentAt: at(60).toISOString(),
        },
        {
          kind: 'FIRST_STEP',
          sent: 2,
          delivered: 0,
          failed: 0,
          pending: 2,
          untracked: 0,
          mature: 1,
          returned: 0,
          lastSentAt: at(5).toISOString(),
        },
      ]);
      expect(report.totals).toEqual({
        sent: 5,
        delivered: 1,
        failed: 1,
        pending: 2,
        untracked: 1,
        mature: 4,
        returned: 2,
        lastSentAt: at(5).toISOString(),
      });
      // Six customers with a verified phone and no push device signed up 3 days ago (the QA source is left out).
      expect(report.reachableNow).toBe(6);
    });
  },
);
