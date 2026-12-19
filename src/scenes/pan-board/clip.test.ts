import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followClip } from './clip.ts';

// 영상이 멈춘 자리로 탐색하고 그 자리의 프레임이 화면에 나오기를 기다리는 차례를 본다. 영상 요소는 시험이 쥔 가짜다:
// 탐색은 시험이 seeked 를 보낼 때 끝나고, 프레임 콜백은 시험이 프레임을 낼 때(그 프레임의 영상 시각과 함께) 불린다.
// 화면 프레임(rAF)도 시험이 돌린다.

let frames = new Map<number, FrameRequestCallback>();
let nextId = 1;

beforeEach(() => {
	frames = new Map();
	nextId = 1;
	vi.useFakeTimers();
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
		const id = nextId;
		nextId += 1;
		frames.set(id, callback);
		return id;
	});
	vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
		frames.delete(id);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** 화면 프레임 n 개를 지난다 */
async function passFrames(n: number): Promise<void> {
	for (let i = 0; i < n; i++) {
		const pending = [...frames.values()];
		frames.clear();
		for (const callback of pending) callback(0);
		await vi.advanceTimersByTimeAsync(0);
	}
}

/** 길이 duration 초인 가짜 영상. log 에 멈춤·재생·탐색·프레임 콜백을 건 차례를 적는다 */
function fakeVideo(duration: number) {
	const video = document.createElement('video');
	const log: string[] = [];
	const callbacks = new Map<number, VideoFrameRequestCallback>();
	let time = 0;
	let seeking = false;
	let paused = true;
	let id = 0;
	Object.defineProperties(video, {
		readyState: { get: () => HTMLMediaElement.HAVE_ENOUGH_DATA },
		duration: { get: () => duration },
		error: { get: () => null },
		seeking: { get: () => seeking },
		paused: { get: () => paused },
		currentTime: {
			get: () => time,
			set: (t: number) => {
				time = t;
				seeking = true;
				log.push(`seek ${t}`);
			}
		},
		play: {
			value: () => {
				paused = false;
				log.push('play');
				return Promise.resolve();
			}
		},
		pause: {
			value: () => {
				paused = true;
				log.push('pause');
			}
		},
		load: { value: () => {} },
		requestVideoFrameCallback: {
			value: (callback: VideoFrameRequestCallback): number => {
				id += 1;
				callbacks.set(id, callback);
				log.push('frame-callback');
				return id;
			}
		},
		cancelVideoFrameCallback: {
			value: (handle: number): void => {
				callbacks.delete(handle);
			}
		}
	});
	return {
		video,
		log,
		/** 영상 시각 mediaTime 의 프레임이 화면에 나온다 */
		present(mediaTime: number): void {
			const pending = [...callbacks.values()];
			callbacks.clear();
			for (const callback of pending) {
				callback(0, { mediaTime, presentationTime: 0, expectedDisplayTime: 0, width: 1, height: 1, presentedFrames: 1 });
			}
		},
		/** 건 탐색이 끝난다 */
		finishSeek(): void {
			seeking = false;
			video.dispatchEvent(new Event('seeked'));
		}
	};
}

/** 약속이 끝났는지 적어 둔다 */
const watch = (promise: Promise<void>): { done: boolean } => {
	const seen = { done: false };
	void promise.then(() => {
		seen.done = true;
	});
	return seen;
};

/** 건너뛴 자리(시각 time 하나)를 받고, 멈춘 자리로 보아 탐색을 걸 때까지 간다 */
async function jumped(time: number) {
	const fake = fakeVideo(4);
	const clip = followClip(fake.video, 'clip.mp4');
	const followed = watch(clip.follow(time, false));
	await passFrames(4);
	return { fake, followed };
}

describe('멈춘 자리로 탐색한다', () => {
	it('프레임 콜백은 탐색을 건 뒤에 건다', async () => {
		const { fake } = await jumped(2);
		expect(fake.log.slice(-3)).toEqual(['pause', 'seek 2', 'frame-callback']);
	});

	it('탐색 앞의 프레임이 나온 콜백은 버린다. 탐색이 끝나고 그 자리의 프레임이 나와야 끝난다', async () => {
		const { fake, followed } = await jumped(2);
		// 재생하다 세운 영상이 탐색 앞의 프레임을 낸다
		fake.present(0.7);
		fake.finishSeek();
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(false);
		expect(fake.log.at(-1)).toBe('frame-callback');
		fake.present(2);
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(true);
	});

	it('그 자리의 프레임이 탐색이 끝나기 전에 나왔으면 탐색이 끝날 때 끝난다', async () => {
		const { fake, followed } = await jumped(2);
		fake.present(1.98);
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(false);
		fake.finishSeek();
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(true);
	});

	it('영상 길이로 접은 끝 가까운 자리에서 0 초 가까운 앞 프레임은 그 자리의 프레임으로 받지 않는다', async () => {
		const { fake, followed } = await jumped(7.99);
		expect(fake.log.filter((entry) => entry.startsWith('seek')).map((entry) => Number(entry.slice(5)).toFixed(2))).toEqual(['3.99']);
		fake.finishSeek();
		fake.present(0.02);
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(false);
		fake.present(3.96);
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(true);
	});

	it('그 자리의 프레임을 알리는 콜백이 오지 않으면 탐색이 끝난 뒤 몇 프레임을 기다려 끝낸다', async () => {
		const { fake, followed } = await jumped(2);
		fake.present(0.7);
		fake.finishSeek();
		await passFrames(3);
		expect(followed.done).toBe(false);
		await passFrames(1);
		expect(followed.done).toBe(true);
	});
});
