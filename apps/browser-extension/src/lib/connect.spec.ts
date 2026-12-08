import {
  CONNECT_MESSAGE_TYPE,
  CONNECT_STATE_TTL_MS,
  generateConnectState,
  handleConnectCodeMessage,
  isConnectCodeMessage,
} from './connect';

describe('extension connect handoff', () => {
  it('generates URL-safe 32-character state nonces', () => {
    const a = generateConnectState();
    const b = generateConnectState();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(b).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a).not.toBe(b);
  });

  it('exchanges a valid single-use connect code and saves the bearer token', async () => {
    let cleared = false;
    let savedToken: string | null = null;
    const state = 'valid_state_nonce_1234567890abcd';
    const msg = {
      type: CONNECT_MESSAGE_TYPE,
      code: 'single_use_connect_code_abcdef123456',
      state,
    };
    expect(isConnectCodeMessage(msg)).toBe(true);

    const res = await handleConnectCodeMessage(msg, {
      api: {
        exchangeConnectCode: async (code, st) => {
          expect(code).toBe(msg.code);
          expect(st).toBe(state);
          return {
            user: { id: 'u1', name: 'علی', email: null, phone: '09120000000' },
            token: 'ext-bearer-jwt',
          };
        },
      },
      readPending: async () => ({ state, createdAt: 1000 }),
      clearPending: async () => {
        cleared = true;
      },
      saveToken: async (token) => {
        savedToken = token;
      },
      nowMs: () => 5000,
    });

    expect(res).toEqual({ ok: true });
    expect(cleared).toBe(true);
    expect(savedToken).toBe('ext-bearer-jwt');
  });

  it('rejects mismatched or expired state without calling exchange', async () => {
    let exchangeCalled = false;
    const resMismatch = await handleConnectCodeMessage(
      {
        type: CONNECT_MESSAGE_TYPE,
        code: 'single_use_connect_code_abcdef123456',
        state: 'attacker_state_nonce_1234567890',
      },
      {
        api: {
          exchangeConnectCode: async () => {
            exchangeCalled = true;
            throw new Error('should not be called');
          },
        },
        readPending: async () => ({
          state: 'expected_state_nonce_1234567890',
          createdAt: 1000,
        }),
        clearPending: async () => undefined,
        saveToken: async () => undefined,
        nowMs: () => 2000,
      },
    );
    expect(resMismatch.ok).toBe(false);
    expect(exchangeCalled).toBe(false);

    const resExpired = await handleConnectCodeMessage(
      {
        type: CONNECT_MESSAGE_TYPE,
        code: 'single_use_connect_code_abcdef123456',
        state: 'expected_state_nonce_1234567890',
      },
      {
        api: {
          exchangeConnectCode: async () => {
            exchangeCalled = true;
            throw new Error('should not be called');
          },
        },
        readPending: async () => ({
          state: 'expected_state_nonce_1234567890',
          createdAt: 1000,
        }),
        clearPending: async () => undefined,
        saveToken: async () => undefined,
        nowMs: () => 1000 + CONNECT_STATE_TTL_MS + 1,
      },
    );
    expect(resExpired.ok).toBe(false);
    expect(exchangeCalled).toBe(false);
  });
});
