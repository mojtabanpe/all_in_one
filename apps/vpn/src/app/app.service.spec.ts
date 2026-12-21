import { vi } from 'vitest';

const { undiciFetch, FakeAgent, FakeProxyAgent } = vi.hoisted(() => {
  class FakeAgent {
    constructor(public options?: unknown) {}
  }
  class FakeProxyAgent {
    constructor(public uri?: string) {}
  }
  return { undiciFetch: vi.fn(), FakeAgent, FakeProxyAgent };
});

vi.mock('undici', () => ({
  fetch: (...args: unknown[]) => undiciFetch(...args),
  Agent: FakeAgent,
  ProxyAgent: FakeProxyAgent,
}));

import { AppService } from './app.service';

const okResponse = (obj: unknown = null) =>
  ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, obj }),
  }) as never;

function makeService() {
  process.env['VPN_SERVICE_TOKEN'] = 'test-token-with-24-plus-chars';
  process.env['VPN_PANEL_URL'] = 'https://panel.example:3398/';
  process.env['VPN_PANEL_TOKEN'] = 'panel-token-with-24-plus-chars';
  process.env['VPN_INBOUND_ID'] = '1';
  process.env['VPN_CLIENT_ENDPOINT'] = 'https://vpn.example/';
  process.env['HTTPS_PROXY'] = 'http://127.0.0.1:7890';
  return new AppService();
}

describe('AppService panel request fallback', () => {
  beforeEach(() => {
    undiciFetch.mockReset();
  });

  it('falls back to the direct path when the proxy fails with a network error', async () => {
    const service = makeService();
    undiciFetch
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(okResponse([]));

    const result = await (
      service as never as { request<T>(p: string): Promise<T> }
    ).request<string[]>('links/x');

    expect(result).toEqual([]);
    expect(undiciFetch).toHaveBeenCalledTimes(2);
    const [first, second] = undiciFetch.mock.calls;
    expect(first[1].dispatcher).toBeInstanceOf(FakeProxyAgent);
    expect(second[1].dispatcher).toBeInstanceOf(FakeAgent);
    expect(second[1].dispatcher).not.toBeInstanceOf(FakeProxyAgent);
  });

  it('gives each attempt its own abort signal so a hanging proxy cannot cancel the direct attempt', async () => {
    const service = makeService();
    undiciFetch
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(okResponse([]));

    await (
      service as never as { request(p: string): Promise<unknown> }
    ).request('links/x');

    const [first, second] = undiciFetch.mock.calls;
    expect(first[1].signal).toBeInstanceOf(AbortSignal);
    expect(second[1].signal).toBeInstanceOf(AbortSignal);
    expect(first[1].signal).not.toBe(second[1].signal);
  });

  it('does not retry when the panel answers with an HTTP error', async () => {
    const service = makeService();
    undiciFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as never);

    await expect(
      (service as never as { request(p: string): Promise<unknown> }).request(
        'get/x',
      ),
    ).rejects.toThrow('VPN panel HTTP failure');
    expect(undiciFetch).toHaveBeenCalledTimes(1);
  });

  it('does not retry when the panel rejects the payload', async () => {
    const service = makeService();
    undiciFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: false, msg: 'bad inbound' }),
    } as never);

    await expect(
      (service as never as { request(p: string): Promise<unknown> }).request(
        'add',
      ),
    ).rejects.toThrow('VPN panel rejected the request');
    expect(undiciFetch).toHaveBeenCalledTimes(1);
  });

  it('throws the last network error when every attempt fails', async () => {
    const service = makeService();
    undiciFetch
      .mockRejectedValueOnce(new TypeError('proxy down'))
      .mockRejectedValueOnce(new TypeError('direct down'));

    await expect(
      (service as never as { request(p: string): Promise<unknown> }).request(
        'get/x',
      ),
    ).rejects.toThrow('direct down');
    expect(undiciFetch).toHaveBeenCalledTimes(2);
  });
});
