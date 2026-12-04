import type { PrismaService } from '@all-in-one/api/db';
import { CardsService } from './cards.service';
import type { DecksService } from './decks.service';

describe('CardsService.list', () => {
  it('lists due cards across all decks when deckId is omitted', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const decks = { get: vi.fn() } as unknown as DecksService;
    const prisma = {
      englishCard: { findMany },
    } as unknown as PrismaService;
    const service = new CardsService(prisma, decks);

    await service.list('user-1', undefined, true);

    expect(decks.get).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          suspended: false,
          dueAt: { lte: expect.any(Date) },
        }),
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      }),
    );
    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where['deckId']).toBeUndefined();
  });

  it('checks deck ownership and scopes to deckId when provided', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const decks = {
      get: vi.fn().mockResolvedValue({ id: 'deck-1' }),
    } as unknown as DecksService;
    const prisma = {
      englishCard: { findMany },
    } as unknown as PrismaService;
    const service = new CardsService(prisma, decks);

    await service.list('user-1', 'deck-1', true);

    expect(decks.get).toHaveBeenCalledWith('user-1', 'deck-1');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          deckId: 'deck-1',
          suspended: false,
          dueAt: { lte: expect.any(Date) },
        }),
      }),
    );
  });
});
