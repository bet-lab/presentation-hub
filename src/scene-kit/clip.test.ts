import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextFrame } from './frame.ts';
import { followClip } from './clip.ts';

// 장면 시각을 따라가는 영상이 탐색 끝에 오류를 만났을 때. jsdom 은 영상을 읽지도 탐색하지도 않으므로, 영상 요소의 상태(읽은
// 정도, 길이, 오류, 탐색 중인지)를 시험이 정하는 값으로 덮고 탐색을 걸면 그 자리를 시험에 알린다

type Seek = { to: number; fail: () => void; finish: () => void };

/** 첫 프레임을 이미 읽은 길이 4초의 영상 요소. 탐색을 걸 때마다 seeks 에 적는다 */
function stubVideo(seeks: Seek[]): HTMLVideoElement {
	const video = document.createElement('video');
	let error: MediaError | null = null;
	let seeking = false;
	let currentTime = 0;
	let paused = true;
	const define = (name: string, descriptor: PropertyDescriptor): void => {
		Object.defineProperty(video, name, { configurable: true, ...descriptor });
	};
	define('readyState', { get: () => HTMLMediaElement.HAVE_ENOUGH_DATA });
	define('duration', { get: () => 4 });
	define('error', { get: () => error });
	define('seeking', { get: () => seeking });
	define('paused', { get: () => paused });
	define('play', { value: () => ((paused = false), Promise.resolve()) });
	define('pause', { value: () => void (paused = true) });
	define('load', { value: () => {} });
	define('currentTime', {
		get: () => currentTime,
		set: (to: number) => {
			seeking = true;
			seeks.push({
				to,
				fail: () => {
					seeking = false;
					error = { code: 3, message: '디코딩 실패', MEDIA_ERR_ABORTED: 1, MEDIA_ERR_NETWORK: 2, MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4 };
					video.dispatchEvent(new Event('error'));
				},
				finish: () => {
					seeking = false;
					currentTime = to;
					video.dispatchEvent(new Event('seeked'));
				}
			});
		}
	});
	return video;
}

/** cond 가 참이 될 때까지 프레임을 넘긴다. 몇 프레임 안에 참이 되지 않으면 던진다 */
async function until(cond: () => boolean): Promise<void> {
	for (let i = 0; i < 60; i++) {
		if (cond()) return;
		await nextFrame();
	}
	throw new Error('기다린 일이 일어나지 않았다');
}

let seeks: Seek[] = [];
beforeEach(() => {
	seeks = [];
});
afterEach(() => {
	document.body.replaceChildren();
});

/** 첫 프레임을 기다리는 동안의 연결·해제 시점을 시험이 직접 정한다. */
function loadingVideo(): HTMLVideoElement {
	const video = stubVideo([]);
	video.preload = 'auto';
	Object.defineProperty(video, 'readyState', { value: HTMLMediaElement.HAVE_NOTHING });
	return video;
}

it('같은 영상을 여는 동안에만 다음 연결을 미루고, 내려간 요소에는 뒤늦게 주소를 붙이지 않는다', async () => {
	const videos = Array.from({ length: 3 }, loadingVideo);
	const [first, second, gone] = videos.map((video) => followClip(video, 'same.mp4'));
	expect(videos.map((video) => video.getAttribute('src'))).toEqual(['same.mp4', null, null]);
	expect(videos.map((video) => video.dataset.phQueuedSrc)).toEqual([undefined, 'same.mp4', 'same.mp4']);
	gone.stop();
	expect(videos[2].dataset.phQueuedSrc).toBeUndefined();
	first.stop();
	await first.read;
	expect(videos.map((video) => video.getAttribute('src'))).toEqual([null, 'same.mp4', null]);
	expect(videos[1].dataset.phQueuedSrc).toBeUndefined();
	Object.defineProperty(videos[1], 'error', { value: { code: 2 } });
	videos[1].dispatchEvent(new Event('error'));
	await expect(second.read).rejects.toThrow('영상을 읽지 못했다');
	await gone.read;
	second.stop();
});

it('첫 영상과 대기 중인 영상을 내려도 남은 두 요소의 첫 읽기가 겹치지 않는다', async () => {
	const videos = Array.from({ length: 4 }, loadingVideo);
	const [first, next, gone, last] = videos.map((video) => followClip(video, 'shared.mp4'));
	const sources = () => videos.map((video) => video.getAttribute('src'));
	gone.stop();
	await gone.read;
	expect(sources()).toEqual(['shared.mp4', null, null, null]);
	first.stop();
	await first.read;
	expect(sources()).toEqual([null, 'shared.mp4', null, null]);
	videos[1].dispatchEvent(new Event('loadeddata'));
	await until(() => videos[3].hasAttribute('src'));
	expect(sources()).toEqual([null, 'shared.mp4', null, 'shared.mp4']);
	videos[3].dispatchEvent(new Event('loadeddata'));
	await Promise.all([next.read, last.read]);
	next.stop();
	last.stop();
});

describe('followClip 의 follow', () => {
	it('멈춘 자리로 탐색해 그 프레임을 보이면 끝난다', async () => {
		const clip = followClip(stubVideo(seeks), '/media/clip.webm');
		await clip.read;
		const done = clip.follow(1, false);
		await until(() => seeks.length === 1);
		expect(seeks[0]?.to).toBe(1);
		seeks[0]?.finish();
		await expect(done).resolves.toBeUndefined();
		clip.stop();
	});

	it('첫 프레임을 읽은 뒤 탐색이 오류로 끝나면 거절된다', async () => {
		const clip = followClip(stubVideo(seeks), '/media/clip.webm');
		await clip.read;
		const done = clip.follow(1, false);
		const caught = expect(done).rejects.toThrow('영상을 읽지 못했다');
		await until(() => seeks.length === 1);
		seeks[0]?.fail();
		await caught;
		clip.stop();
	});

	it('첫 프레임을 읽은 뒤 이미 오류가 난 영상은 다시 탐색하거나 보이지 않는다', async () => {
		const video = stubVideo(seeks);
		const clip = followClip(video, '/media/clip.webm');
		await clip.read;
		const show = vi.fn();
		Object.defineProperty(video, 'error', { value: { code: 3 } });
		await expect(clip.follow(2, true, show)).rejects.toThrow('영상을 읽지 못했다');
		expect(seeks).toEqual([]);
		expect(show).not.toHaveBeenCalled();
		clip.stop();
	});

	it('재생 시각을 맞추다가 탐색 자체가 거절되어도 준비 약속으로 실패를 알린다', async () => {
		const video = stubVideo(seeks);
		const clip = followClip(video, '/media/clip.webm');
		await clip.read;
		await clip.follow(0, false);
		Object.defineProperty(video, 'currentTime', {
			get: () => 0,
			set: () => { throw new DOMException('탐색 불가', 'InvalidStateError'); }
		});
		await expect(clip.follow(0.4, true)).rejects.toThrow('탐색 불가');
		expect(video.paused).toBe(true);
		clip.stop();
	});

	it('탐색 중에 장면이 영상을 놓으면 오류 상태여도 거절하지 않고 끝난다', async () => {
		const clip = followClip(stubVideo(seeks), '/media/clip.webm');
		await clip.read;
		const done = clip.follow(1, false);
		await until(() => seeks.length === 1);
		clip.stop();
		seeks[0]?.fail();
		await expect(done).resolves.toBeUndefined();
	});
});

// 영상이 멈춘 자리로 탐색하고 그 자리의 프레임이 화면에 나오기를 기다리는 차례를 본다. 영상 요소는 시험이 쥔 가짜다:
// 탐색은 시험이 seeked 를 보낼 때 끝나고, 프레임 콜백은 시험이 프레임을 낼 때(그 프레임의 영상 시각과 함께) 불린다.
// 화면 프레임(rAF)도 시험이 돌린다.

let frames = new Map<number, FrameRequestCallback>();
let nextId = 1;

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
	let issued = 0;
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
				issued = performance.now();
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
			configurable: true,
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
		/** 영상 시각 mediaTime 의 프레임이 화면에 나온다. late 면 마지막 탐색을 걸기 전에 넘긴 프레임을 이제야 알린다 */
		present(mediaTime: number, late = false): void {
			const presentationTime = late ? issued - 1 : performance.now();
			const pending = [...callbacks.values()];
			callbacks.clear();
			for (const callback of pending) {
				callback(0, { mediaTime, presentationTime, expectedDisplayTime: 0, width: 1, height: 1, presentedFrames: 1 });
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

	it('프레임 콜백은 탐색을 건 뒤에 건다', async () => {
		const { fake } = await jumped(2);
		expect(fake.log.slice(-3)).toEqual(['pause', 'seek 2', 'frame-callback']);
	});

	it('등장할 때는 흐르는 입력도 첫 탐색 한 번을 함께 기다린 뒤 마지막 입력만 영상을 보인다', async () => {
		const fake = fakeVideo(4);
		const clip = followClip(fake.video, 'clip.mp4');
		const show = vi.fn();
		const first = clip.follow(0, false);
		const requests = [clip.follow(4.125, true, () => show('처음'))];
		await passFrames(1);
		for (const at of [4.14, 4.16, 4.18]) {
			requests.push(clip.follow(at, true, () => show(at)));
			await passFrames(1);
		}
		expect(fake.log.filter((item) => item.startsWith('seek'))).toEqual(['seek 0.125']);
		expect(fake.log).not.toContain('play');
		fake.present(0, true);
		fake.finishSeek();
		await vi.advanceTimersByTimeAsync(0);
		expect(show).not.toHaveBeenCalled();
		fake.present(0.125);
		await vi.advanceTimersByTimeAsync(0);
		expect(show).toHaveBeenCalledExactlyOnceWith(4.18);
		expect(fake.video.paused).toBe(false);
		clip.stop();
		await passFrames(2);
		await Promise.all([first, ...requests]);
	});

	it('등장을 취소하면 늦은 프레임은 버리고, 재진입 때 프레임 콜백이 없어도 한 번 보인다', async () => {
		const fake = fakeVideo(4);
		const clip = followClip(fake.video, 'clip.mp4');
		const show = vi.fn();
		const first = clip.follow(2, true, () => show('취소'));
		await passFrames(1);
		const hidden = clip.follow(0, false);
		const again = clip.follow(3, false, () => show('다시'));
		await passFrames(1);
		fake.present(2, true);
		fake.finishSeek();
		await passFrames(59);
		expect(show).not.toHaveBeenCalled();
		await passFrames(1);
		await Promise.all([first, hidden, again]);
		expect(show).toHaveBeenCalledExactlyOnceWith('다시');
		expect(fake.video.paused).toBe(true);
		clip.stop();
	});

	it('이동을 바꾸면 앞 탐색은 끝내고 새 자리의 프레임만 기다린다', async () => {
		const fake = fakeVideo(4);
		const clip = followClip(fake.video, 'clip.mp4');
		const first = watch(clip.follow(2, false));
		await passFrames(4);
		const last = watch(clip.follow(1, false));
		await passFrames(4);
		expect(first.done).toBe(true);
		fake.finishSeek();
		fake.present(2, true);
		await vi.advanceTimersByTimeAsync(0);
		expect(last.done).toBe(false);
		fake.present(1);
		await vi.advanceTimersByTimeAsync(0);
		expect(last.done).toBe(true);
		clip.stop();
	});

	it('탐색 앞의 프레임이 나온 콜백은 버린다. 탐색이 끝나고 그 자리의 프레임이 나와야 끝난다', async () => {
		const { fake, followed } = await jumped(2);
		// 재생하다 세운 영상이 탐색 앞의 프레임을 낸다
		fake.present(0.7, true);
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

	it('탐색이 끝난 뒤 화면이 여러 번 바뀌어도 그 자리의 프레임이 나올 때까지 기다린다', async () => {
		const { fake, followed } = await jumped(2);
		fake.finishSeek();
		await passFrames(30);
		expect(followed.done).toBe(false);
		fake.present(2);
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(true);
	});

	it('탐색을 걸기 전에 넘긴 프레임은 탐색이 끝난 뒤에 알려도 세지 않는다', async () => {
		const { fake, followed } = await jumped(2);
		fake.finishSeek();
		fake.present(0, true);
		await passFrames(10);
		expect(followed.done).toBe(false);
		fake.present(2);
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(true);
	});

	it('같은 시각의 뒤 입력은 다시 탐색하지 않고 아직 나오지 않은 프레임을 이어서 기다린다', async () => {
		const fake = fakeVideo(4);
		const clip = followClip(fake.video, 'clip.mp4');
		const first = watch(clip.follow(2, false));
		await passFrames(4);
		fake.finishSeek();
		const again = watch(clip.follow(2, true));
		await passFrames(20);
		expect(first.done).toBe(true);
		expect(again.done).toBe(false);
		expect(fake.log.filter((entry) => entry.startsWith('seek'))).toEqual(['seek 2']);
		fake.present(2);
		await vi.advanceTimersByTimeAsync(0);
		expect(again.done).toBe(true);
		clip.stop();
	});

	it('연이어 탐색할 때 첫 탐색보다 앞선 프레임을 늦게 알려도 세지 않는다', async () => {
		const fake = fakeVideo(4);
		const clip = followClip(fake.video, 'clip.mp4');
		const first = clip.follow(2, false);
		await passFrames(4);
		const last = watch(clip.follow(3, false));
		await passFrames(4);
		fake.present(0, true);
		fake.finishSeek();
		await passFrames(10);
		expect(last.done).toBe(false);
		fake.present(3);
		await vi.advanceTimersByTimeAsync(0);
		expect(last.done).toBe(true);
		clip.stop();
		await first;
	});

	it('프레임을 기다리는 사이 다른 곳에서 영상의 시각을 옮겼으면 같은 시각의 뒤 입력이 다시 탐색한다', async () => {
		const fake = fakeVideo(4);
		const clip = followClip(fake.video, 'clip.mp4');
		const first = clip.follow(2, false);
		await passFrames(4);
		fake.finishSeek();
		fake.video.currentTime = 3;
		const again = watch(clip.follow(2, true));
		await passFrames(4);
		expect(fake.log.filter((entry) => entry.startsWith('seek'))).toEqual(['seek 2', 'seek 3', 'seek 2']);
		fake.present(3, true);
		fake.finishSeek();
		await vi.advanceTimersByTimeAsync(0);
		expect(again.done).toBe(false);
		fake.present(2);
		await vi.advanceTimersByTimeAsync(0);
		expect(again.done).toBe(true);
		clip.stop();
		await first;
	});

	it('프레임 사이가 넓어 탐색 앞과 같은 프레임이 다시 나와도 몇 프레임을 더 지나 끝낸다', async () => {
		const { fake, followed } = await jumped(0.2);
		fake.present(0);
		fake.finishSeek();
		await passFrames(3);
		expect(followed.done).toBe(false);
		await passFrames(1);
		expect(followed.done).toBe(true);
	});

	it('기다리는 사이 문서가 숨으면 프레임의 알림을 한도까지 기다리지 않는다', async () => {
		const { fake, followed } = await jumped(2);
		fake.finishSeek();
		await passFrames(10);
		const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(16 * 3);
		expect(followed.done).toBe(false);
		await vi.advanceTimersByTimeAsync(16);
		expect(followed.done).toBe(true);
		visibility.mockRestore();
	});

	it.each([['탐색이 끝나기 전', true], ['탐색이 끝난 뒤', false]])(
		'프레임 사이가 넓어 다른 시각의 프레임만 %s에 나오면 몇 프레임을 더 지나 끝낸다', async (_when, before) => {
			const { fake, followed } = await jumped(2);
			if (before) fake.present(1.5);
			fake.finishSeek();
			if (!before) fake.present(1.5);
			await passFrames(3);
			expect(followed.done).toBe(false);
			await passFrames(1);
			expect(followed.done).toBe(true);
		}
	);

	it('프레임의 알림이 끝내 오지 않으면 정해 둔 화면 프레임 수에서 끝낸다', async () => {
		const { fake, followed } = await jumped(2);
		fake.finishSeek();
		await passFrames(59);
		expect(followed.done).toBe(false);
		await passFrames(1);
		expect(followed.done).toBe(true);
	});

	it('프레임을 알리지 않는 브라우저에서는 탐색이 끝난 뒤 몇 프레임을 지나 끝낸다', async () => {
		const fake = fakeVideo(4);
		Object.defineProperty(fake.video, 'requestVideoFrameCallback', { value: undefined });
		const clip = followClip(fake.video, 'clip.mp4');
		const followed = watch(clip.follow(2, false));
		await passFrames(4);
		fake.finishSeek();
		await passFrames(3);
		expect(followed.done).toBe(false);
		await passFrames(1);
		expect(followed.done).toBe(true);
		clip.stop();
	});

	it.each([['영상을 놓으면', false], ['시각이 흐르기 시작하면', true]])('프레임을 기다리는 사이 %s 기다림을 바로 끝낸다', async (_when, flows) => {
		const fake = fakeVideo(4);
		const clip = followClip(fake.video, 'clip.mp4');
		const followed = watch(clip.follow(2, false));
		await passFrames(4);
		fake.finishSeek();
		if (flows) void clip.follow(2.1, true);
		else clip.stop();
		await vi.advanceTimersByTimeAsync(0);
		expect(followed.done).toBe(true);
		expect(fake.video.paused).toBe(!flows);
		clip.stop();
	});
});
