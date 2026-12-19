import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nextFrame } from '@presentation-hub/scene-kit';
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
