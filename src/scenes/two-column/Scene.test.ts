import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureMedia, svelteScene, type SceneInput } from '@presentation-hub/scene-kit';
import Scene from './Scene.svelte';

// 두 단 장면이 그림을 읽는 일. jsdom 은 그림을 풀지 않고 decode() 도 없으므로, 그림 요소의 decode() 를 시험이 끝낼 약속으로
// 건다. 브라우저는 디코딩이 끝나기 전에 그림의 주소가 바뀌면 앞 decode() 를 거절한다

const A = `media:${'a'.repeat(64)}`;
const B = `media:${'b'.repeat(64)}`;

type Decode = { src: string; resolve: () => void; reject: (cause: unknown) => void };
let decodes: Decode[] = [];
let target: HTMLElement;

/** 장면의 입력. 그림 칸만 바꾼다 */
const input = (image: string, mode: SceneInput['mode']): SceneInput => ({
	progress: 0,
	time: 0,
	props: { title: '제목', points: ['요점'], image, caption: '설명' },
	phase: 'active',
	mode,
	seed: 1,
	canvas: { width: 1280, height: 720 }
});

/** 그림 자리에 무엇이 있는지: 그림 요소의 수와 자리 표시의 수 */
const shown = (): { images: number; unread: number } => ({
	images: target.querySelectorAll('img').length,
	unread: target.querySelectorAll('[data-media-unread]').length
});

beforeEach(() => {
	configureMedia((ref) => `/media/${ref.slice('media:'.length)}`);
	decodes = [];
	Object.defineProperty(HTMLImageElement.prototype, 'decode', {
		configurable: true,
		value(this: HTMLImageElement): Promise<void> {
			return new Promise<void>((resolve, reject) => {
				decodes.push({ src: this.getAttribute('src') ?? '', resolve, reject });
			});
		}
	});
	target = document.createElement('div');
	document.body.append(target);
});

afterEach(() => {
	Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
	target.remove();
	flushSync();
});

describe('two-column 의 그림 읽기', () => {
	it('캡처에서 그림이 바뀌어 끊긴 앞 디코딩의 실패로는 준비가 실패하지 않는다', async () => {
		const scene = svelteScene(Scene)(target, input(A, 'capture'));
		const done = scene.update(input(B, 'capture'));
		expect(decodes.map((d) => d.src)).toEqual([`/media/${'a'.repeat(64)}`, `/media/${'b'.repeat(64)}`]);

		decodes[0]?.reject(new DOMException('주소가 바뀌었다', 'EncodingError'));
		decodes[1]?.resolve();
		await expect(scene.ready).resolves.toBeUndefined();
		await expect(done).resolves.toBeUndefined();
		expect(shown()).toEqual({ images: 1, unread: 0 });
		scene.destroy();
	});

	it('발표에서 읽지 못해 자리 표시를 그린 그림도, 캡처로 바뀌면 다시 읽고 읽지 못하면 준비가 실패한다', async () => {
		const scene = svelteScene(Scene)(target, input(A, 'present'));
		decodes[0]?.reject(new DOMException('읽지 못했다', 'EncodingError'));
		await expect(scene.ready).resolves.toBeUndefined();
		expect(shown()).toEqual({ images: 0, unread: 1 });

		const done = scene.update(input(A, 'capture'));
		expect(shown()).toEqual({ images: 1, unread: 0 });
		const caught = expect(done).rejects.toThrow('매체를 읽지 못했다');
		decodes[1]?.reject(new DOMException('읽지 못했다', 'EncodingError'));
		await caught;
		scene.destroy();
	});
});
