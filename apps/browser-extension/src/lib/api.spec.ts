import { ApiError, PoshtetgarmApiClient } from './api';

describe('PoshtetgarmApiClient', () => {
  it('exchanges cookie session cleanly and returns null on 401', async () => {
    const unauthClient = new PoshtetgarmApiClient(
      'https://poshtetgarm.ir',
      async () => new Response(null, { status: 401 }),
    );
    await expect(unauthClient.exchangeSession()).resolves.toBeNull();

    const authClient = new PoshtetgarmApiClient(
      'https://poshtetgarm.ir',
      async (input, init) => {
        expect(input).toBe('https://poshtetgarm.ir/api/extension/session');
        expect(init?.credentials).toBe('include');
        return new Response(
          JSON.stringify({
            user: { id: 'u1', name: 'سارا', email: null, phone: null },
            token: 'tok-123',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    );
    const session = await authClient.exchangeSession();
    expect(session?.token).toBe('tok-123');
  });

  it('sends Bearer token with credentials omit and surfaces server errors', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const client = new PoshtetgarmApiClient(
      'https://poshtetgarm.ir',
      async (input, init) => {
        calls.push({ url: String(input), init });
        return new Response(
          JSON.stringify({ message: 'نیاز به اشتراک فعال' }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        );
      },
    );

    await expect(
      client.sendAssistantChat('tok-123', [{ role: 'user', content: 'سلام' }]),
    ).rejects.toMatchObject({ status: 402, message: 'نیاز به اشتراک فعال' });

    expect(calls[0].url).toBe('https://poshtetgarm.ir/api/assistant/chat');
    expect(calls[0].init?.credentials).toBe('omit');
    expect(
      (calls[0].init?.headers as Record<string, string>)['Authorization'],
    ).toBe('Bearer tok-123');
    expect(ApiError).toBeDefined();
  });

  it('sends PATCH with wontDo:true when marking a task as wont-do', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const client = new PoshtetgarmApiClient(
      'https://poshtetgarm.ir',
      async (input, init) => {
        calls.push({ url: String(input), init });
        return new Response(
          JSON.stringify({
            id: 't1',
            title: 'کار آزمایشی',
            date: '2026-12-08',
            time: null,
            priority: 'NONE',
            done: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    );

    await client.setTaskWontDo('tok-123', 't1', true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://poshtetgarm.ir/api/planner/tasks/t1');
    expect(calls[0].init?.method).toBe('PATCH');
    expect(calls[0].init?.credentials).toBe('omit');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ wontDo: true });
  });
});
