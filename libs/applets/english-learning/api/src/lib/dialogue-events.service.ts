import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@all-in-one/api/db';
import {
  DIALOGUE_LIBRARY,
  type DialogueEventInput,
  type DialogueUsage,
  libraryDialogue,
} from '@all-in-one/applets/english-learning/contracts';
import {
  GROWTH_QA_SOURCES,
  isReservedTestEmail,
} from '@all-in-one/shared/schemas';

const DAY_MS = 86_400_000;

/** Opens and finishes of the ready shadowing dialogues, and the admin report on them. */
@Injectable()
export class DialogueEventsService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    userId: string,
    slug: string,
    input: DialogueEventInput,
  ): Promise<void> {
    if (!libraryDialogue(slug)) throw new NotFoundException();
    await this.prisma.englishDialogueEvent.create({
      data: {
        userId,
        slug,
        kind: input.kind,
        score: input.kind === 'FINISH' ? (input.score ?? null) : null,
      },
    });
  }

  /** One row per library dialogue, staff and test accounts excluded, most opened first. */
  async usage(now = new Date()): Promise<DialogueUsage[]> {
    const counted = {
      user: { role: 'CUSTOMER' as const },
      userId: { notIn: await this.testAccountIds() },
    };
    const [byKind, users, recent] = await Promise.all([
      this.prisma.englishDialogueEvent.groupBy({
        by: ['slug', 'kind'],
        where: counted,
        _count: { _all: true },
        _avg: { score: true },
      }),
      this.prisma.englishDialogueEvent.groupBy({
        by: ['slug', 'userId'],
        where: { ...counted, kind: 'OPEN' },
      }),
      this.prisma.englishDialogueEvent.groupBy({
        by: ['slug'],
        where: {
          ...counted,
          kind: 'OPEN',
          createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
        },
        _count: { _all: true },
      }),
    ]);
    const rows = DIALOGUE_LIBRARY.map((x): DialogueUsage => {
      const open = byKind.find((r) => r.slug === x.slug && r.kind === 'OPEN');
      const finish = byKind.find(
        (r) => r.slug === x.slug && r.kind === 'FINISH',
      );
      const avg = finish?._avg.score;
      return {
        slug: x.slug,
        level: x.level,
        title: x.title,
        opens: open?._count._all ?? 0,
        users: users.filter((u) => u.slug === x.slug).length,
        finishes: finish?._count._all ?? 0,
        avgScore: avg == null ? null : Math.round(avg),
        opens7d: recent.find((r) => r.slug === x.slug)?._count._all ?? 0,
      };
    });
    return rows.sort(
      (a, b) => b.opens - a.opens || a.slug.localeCompare(b.slug),
    );
  }

  /**
   * Customers with dialogue events that the growth reports treat as test accounts (QA signup source
   * or reserved test email). Prisma filters have no regex, so the shared rule runs here.
   */
  private async testAccountIds(): Promise<string[]> {
    const qaSources: readonly string[] = GROWTH_QA_SOURCES;
    const customers = await this.prisma.user.findMany({
      where: { role: 'CUSTOMER', englishDialogueEvents: { some: {} } },
      select: { id: true, email: true, signupSource: true },
    });
    return customers
      .filter(
        (u) =>
          isReservedTestEmail(u.email) ||
          qaSources.includes(u.signupSource?.toLowerCase() ?? ''),
      )
      .map((u) => u.id);
  }
}
