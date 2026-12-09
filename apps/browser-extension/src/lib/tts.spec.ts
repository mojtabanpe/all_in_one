import { ApiError } from './api';
import { ExtensionTtsController, type TtsAudioLike } from './tts';

class FakeAudio implements TtsAudioLike {
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  paused = false;
  playCalls = 0;

  constructor(
    public readonly url: string,
    private readonly shouldReject = false,
  ) {}

  async play(): Promise<void> {
    this.playCalls++;
    if (this.shouldReject) {
      throw new Error('Autoplay blocked');
    }
  }

  pause(): void {
    this.paused = true;
  }
}

describe('ExtensionTtsController', () => {
  it('plays audio, toggles off on second click, and revokes ObjectURLs', async () => {
    const createdAudio: FakeAudio[] = [];
    const revoked: string[] = [];
    let urlSeq = 0;
    const onChange = vi.fn();

    const tts = new ExtensionTtsController({
      createObjectURL: () => `blob:poshtetgarm-${++urlSeq}`,
      revokeObjectURL: (u) => revoked.push(u),
      createAudio: (u) => {
        const a = new FakeAudio(u);
        createdAudio.push(a);
        return a;
      },
      onChange,
    });

    await tts.toggle(
      'card:c1',
      'perseverance',
      async () => new Blob(['audio'], { type: 'audio/mpeg' }),
    );

    expect(tts.snapshot).toEqual({
      status: 'playing',
      activeKey: 'card:c1',
      error: null,
    });
    expect(createdAudio).toHaveLength(1);
    expect(createdAudio[0].playCalls).toBe(1);

    // Clicking the same key while playing stops playback and revokes ObjectURL
    await tts.toggle(
      'card:c1',
      'perseverance',
      async () => new Blob(['audio'], { type: 'audio/mpeg' }),
    );
    expect(createdAudio[0].paused).toBe(true);
    expect(revoked).toEqual(['blob:poshtetgarm-1']);
    expect(tts.snapshot).toEqual({
      status: 'idle',
      activeKey: null,
      error: null,
    });
  });

  it('stops previous clip and revokes its ObjectURL when switching clips or finishing', async () => {
    const createdAudio: FakeAudio[] = [];
    const revoked: string[] = [];
    let urlSeq = 0;

    const tts = new ExtensionTtsController({
      createObjectURL: () => `blob:poshtetgarm-${++urlSeq}`,
      revokeObjectURL: (u) => revoked.push(u),
      createAudio: (u) => {
        const a = new FakeAudio(u);
        createdAudio.push(a);
        return a;
      },
    });

    await tts.toggle(
      'card:c1',
      'first',
      async () => new Blob(['a'], { type: 'audio/mpeg' }),
    );
    await tts.toggle(
      'example:c1:0',
      'second',
      async () => new Blob(['b'], { type: 'audio/mpeg' }),
    );

    expect(createdAudio).toHaveLength(2);
    expect(createdAudio[0].paused).toBe(true);
    expect(revoked).toEqual(['blob:poshtetgarm-1']);
    expect(tts.snapshot.activeKey).toBe('example:c1:0');

    // Finishing the second clip revokes its URL and returns to idle
    createdAudio[1].onended?.();
    expect(revoked).toEqual(['blob:poshtetgarm-1', 'blob:poshtetgarm-2']);
    expect(tts.snapshot.status).toBe('idle');
  });

  it('ignores stale fetch when stopped while loading', async () => {
    const createdAudio: FakeAudio[] = [];
    let resolveBlob!: (b: Blob) => void;
    const pendingBlob = new Promise<Blob>((r) => {
      resolveBlob = r;
    });

    const tts = new ExtensionTtsController({
      createObjectURL: () => 'blob:stale',
      revokeObjectURL: () => undefined,
      createAudio: (u) => {
        const a = new FakeAudio(u);
        createdAudio.push(a);
        return a;
      },
    });

    const playPromise = tts.toggle('card:c1', 'hello', () => pendingBlob);
    expect(tts.snapshot.status).toBe('loading');

    tts.stop();
    expect(tts.snapshot.status).toBe('idle');

    resolveBlob(new Blob(['late'], { type: 'audio/mpeg' }));
    await playPromise;

    expect(createdAudio).toHaveLength(0);
    expect(tts.snapshot.status).toBe('idle');
  });

  it('surfaces Persian error on API quota/network failure and invokes onUnauthorized on 401', async () => {
    const onUnauthorized = vi.fn();
    const tts = new ExtensionTtsController({ onUnauthorized });

    await tts.toggle('card:c1', 'hello', async () => {
      throw new ApiError(429, 'سهمیهٔ روزانهٔ پخش تلفظ امروز تمام شده است.');
    });
    expect(tts.snapshot).toEqual({
      status: 'idle',
      activeKey: null,
      error: 'سهمیهٔ روزانهٔ پخش تلفظ امروز تمام شده است.',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();

    await tts.toggle('card:c1', 'hello', async () => {
      throw new ApiError(401, 'Unauthorized');
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(tts.snapshot.error).toBeNull();
  });

  it('recovers cleanly when audio.play() rejects', async () => {
    const revoked: string[] = [];
    const tts = new ExtensionTtsController({
      createObjectURL: () => 'blob:err-1',
      revokeObjectURL: (u) => revoked.push(u),
      createAudio: (u) => new FakeAudio(u, true),
    });

    await tts.toggle(
      'card:c1',
      'hello',
      async () => new Blob(['x'], { type: 'audio/mpeg' }),
    );
    expect(revoked).toEqual(['blob:err-1']);
    expect(tts.snapshot).toEqual({
      status: 'idle',
      activeKey: null,
      error: 'امکان پخش تلفظ وجود ندارد.',
    });
  });

  it('recovers cleanly when createObjectURL throws and allows subsequent playback', async () => {
    const revoked: string[] = [];
    const createdAudio: FakeAudio[] = [];
    const onChange = vi.fn();
    let shouldFailUrl = true;

    const tts = new ExtensionTtsController({
      createObjectURL: () => {
        if (shouldFailUrl) {
          throw new Error('ObjectURL creation failed');
        }
        return 'blob:recovered-url';
      },
      revokeObjectURL: (u) => revoked.push(u),
      createAudio: (u) => {
        const a = new FakeAudio(u);
        createdAudio.push(a);
        return a;
      },
      onChange,
    });

    await expect(
      tts.toggle(
        'card:c1',
        'hello',
        async () => new Blob(['x'], { type: 'audio/mpeg' }),
      ),
    ).resolves.toBeUndefined();

    expect(revoked).toEqual([]);
    expect(createdAudio).toHaveLength(0);
    expect(tts.snapshot).toEqual({
      status: 'idle',
      activeKey: null,
      error: 'امکان پخش تلفظ وجود ندارد.',
    });
    expect(onChange).toHaveBeenCalledTimes(2);

    // Subsequent toggle after error recovers and plays normally
    shouldFailUrl = false;
    await tts.toggle(
      'card:c1',
      'hello',
      async () => new Blob(['x'], { type: 'audio/mpeg' }),
    );
    expect(tts.snapshot).toEqual({
      status: 'playing',
      activeKey: 'card:c1',
      error: null,
    });
    expect(createdAudio).toHaveLength(1);
    expect(createdAudio[0].playCalls).toBe(1);
  });

  it('revokes ObjectURL and recovers cleanly when createAudio throws, then allows retry', async () => {
    const revoked: string[] = [];
    const createdAudio: FakeAudio[] = [];
    const onChange = vi.fn();
    let urlSeq = 0;
    let shouldFailAudio = true;

    const tts = new ExtensionTtsController({
      createObjectURL: () => `blob:audio-err-${++urlSeq}`,
      revokeObjectURL: (u) => revoked.push(u),
      createAudio: (u) => {
        if (shouldFailAudio) {
          throw new Error('Audio constructor failed');
        }
        const a = new FakeAudio(u);
        createdAudio.push(a);
        return a;
      },
      onChange,
    });

    await expect(
      tts.toggle(
        'card:c1',
        'hello',
        async () => new Blob(['x'], { type: 'audio/mpeg' }),
      ),
    ).resolves.toBeUndefined();

    expect(revoked).toEqual(['blob:audio-err-1']);
    expect(createdAudio).toHaveLength(0);
    expect(tts.snapshot).toEqual({
      status: 'idle',
      activeKey: null,
      error: 'امکان پخش تلفظ وجود ندارد.',
    });
    expect(onChange).toHaveBeenCalledTimes(2);

    // Repeated toggle after createAudio error works and clears error
    shouldFailAudio = false;
    await tts.toggle(
      'card:c1',
      'hello',
      async () => new Blob(['x'], { type: 'audio/mpeg' }),
    );
    expect(tts.snapshot).toEqual({
      status: 'playing',
      activeKey: 'card:c1',
      error: null,
    });
    expect(createdAudio).toHaveLength(1);
    expect(createdAudio[0].url).toBe('blob:audio-err-2');
    expect(createdAudio[0].playCalls).toBe(1);

    // Stopping revokes the second ObjectURL as well
    tts.stop();
    expect(revoked).toEqual(['blob:audio-err-1', 'blob:audio-err-2']);
  });
});
