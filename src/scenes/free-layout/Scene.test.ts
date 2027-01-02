/** 도착과 되감기에서 상자의 표시 순서, 매체 교체와 읽기 실패를 확인한다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureMedia, seededRandom, svelteScene, type SceneInput } from '@presentation-hub/scene-kit';
import Scene from './Scene.svelte';
import type { Props } from './scene.ts';

const area = { group: 0, x: 5, y: 7, width: 80, height: 30, rotation: 20, appear: 0 };
const picture = { ...area, kind: 'image', src: `media:${'a'.repeat(64)}`, alt: '나비', fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 } as const;
const nextPicture = { ...picture, src: `media:${'b'.repeat(64)}`, alt: '잠자리' };
const target = document.createElement('div');

/** 무대가 등장 번호를 진행도로 바꾼 뒤 장면이 받는 값이다. */
const input = (boxes: Props['boxes'], mode: SceneInput['mode'] = 'capture'): SceneInput<Props> => ({
	progress: 0, time: 0, props: { boxes }, phase: 'active', mode, seed: 1, canvas: { width: 1280, height: 720 }
});

beforeEach(() => {
	configureMedia((ref) => '/media/' + ref.slice(6));
	document.body.append(target);
});
afterEach(() => {
	Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
	target.remove();
});

describe('자유 배치', () => {
	it('같은 시각의 마지막 입력도 캔버스를 기다리고, 숨겼다가 다시 보이면 새 캔버스에만 한 번 그린다', async () => {
		// jsdom에는 영상 디코더와 캔버스가 없다. 첫 프레임이 준비된 뒤에는 같은 시각에서 등장만 바꾼다.
		vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
		vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
		const scene = input([{ ...area, kind: 'video', src: picture.src, alt: picture.alt, appear: 0.5 }]);
		const mounted = svelteScene(Scene)(target, scene);
		const drawings: HTMLCanvasElement[] = [];
		const inputs: (void | Promise<void>)[] = [];
		try {
			const video = target.querySelector('video');
			if (!video) throw new Error('영상을 찾지 못했다');
			Object.defineProperties(video, {
				error: { value: null }, duration: { value: 4 }, readyState: { value: HTMLMediaElement.HAVE_CURRENT_DATA },
				videoWidth: { value: 320 }, videoHeight: { value: 180 }
			});
			video.dispatchEvent(new Event('loadeddata'));
			await mounted.ready;
			const random = seededRandom(73);
			for (const progress of [0.8, 0.9, 0, ...Array.from({ length: 12 }, () => 0.5 + random() / 2)]) {
				inputs.push(mounted.update({ ...scene, progress }));
				const canvas = target.querySelector('canvas');
				if (canvas && !Object.hasOwn(canvas, 'getContext')) {
					Object.defineProperty(canvas, 'getContext', { value: () => ({ drawImage: () => drawings.push(canvas) }) });
				}
			}
			const last = target.querySelector('canvas');
			expect(last).not.toBeNull();
			await inputs.at(-1);
			expect(drawings).toHaveLength(1);
			expect(drawings[0]).toBe(last);
			await Promise.all(inputs);
			expect(drawings).toHaveLength(1);
		} finally {
			mounted.destroy();
			vi.restoreAllMocks();
		}
	});

	it('무대가 붙인 편집 표시는 활성 편집 그림에서만 나타나며 단독 장면 속성으로 켜지지 않는다', async () => {
		const scene = input([{ ...area, kind: 'shape', shape: 'rect', fill: '--color-accent', stroke: '--color-border' }], 'edit');
		const layoutTool = { pick: 0, serial: 5, scale: 0.6, grid: true };
		const plain = { ...scene.props, layoutTool };
		const editing = { ...scene.props, [Symbol.for('presentation-hub.free-layout-tool')]: layoutTool };
		const mounted = svelteScene(Scene)(target, { ...scene, props: plain });
		const controls = () => target.querySelectorAll('[data-layout-serial], [data-layout-grid], [data-layout-handle]');
		try {
			expect(controls()).toHaveLength(0);
			await mounted.update({ ...scene, props: editing });
			expect(target.querySelectorAll('[data-layout-serial="5"]')).toHaveLength(2);
			expect(target.querySelectorAll('[data-layout-handle]')).toHaveLength(4);
			expect(target.querySelector('[data-layout-grid]')).toBeTruthy();
			for (const mode of ['present', 'capture'] as const) {
				await mounted.update({ ...scene, props: editing, mode });
				expect(controls()).toHaveLength(0);
			}
			await mounted.update(scene);
			expect(controls()).toHaveLength(0);
		} finally {
			mounted.destroy();
		}
	});

	it('같은 진행도에서는 시각과 지난 순서에 관계없이 같은 상자가 같은 차례로 나타난다', async () => {
		const text = { ...area, kind: 'text', font: '--font-heading', color: '--color-text-primary', text: '<b>제목</b>' } as const;
		const scene = input([
			text,
			{ ...area, kind: 'shape', shape: 'ellipse', fill: '--color-accent', stroke: '--color-border', appear: 0.83 },
			{ ...text, text: '먼저 온 글', font: '--font-mono', appear: 0.17 },
			{ ...text, text: '끝', font: '--font-sans', appear: 1 }
		]);
		const mounted = svelteScene(Scene)(target, scene);
		try {
			expect(target.querySelector('h1')?.textContent).toBe(text.text);
			const visits = [
				[0, ['text']], [0.169, ['text']], [0.17, ['text', 'text']], [0.829, ['text', 'text']],
				[0.83, ['text', 'shape', 'text']], [0.999, ['text', 'shape', 'text']], [1, ['text', 'shape', 'text', 'text']]
			] as const;
			const random = seededRandom(23);
			for (const [progress, expected] of [...visits, ...visits.toReversed(), ...Array.from({ length: 24 }, () => visits[Math.floor(random() * visits.length)] ?? visits[0])]) {
				await mounted.update({ ...scene, progress, time: random() * 60 });
				const boxes = [...target.querySelectorAll<HTMLElement>('[data-box]:not([hidden])')];
				expect(boxes.map((el) => el.dataset.kind), String(progress)).toEqual(expected);
				expect(boxes[0]?.style.transform).toBe('rotate(20deg)');
			}
		} finally {
			mounted.destroy();
		}
	});

	it.each([
		['여럿을 고르기 전의 무대', { pick: 0, grid: false, scale: 0.5, serial: 3 }, ['0'], 4],
		['고른 것이 없는 옛 무대', { pick: null, grid: true, scale: 0.5, serial: 3 }, [], 0],
		['지금 무대', { picks: [1, 0], grid: false, handles: false, area: null, guides: [], scale: 0.5, serial: 3 }, ['1', '0'], 0]
	])('%s가 보낸 도구를 그린다', async (_, tool, selected, handles) => {
		const shape = { ...area, kind: 'shape', shape: 'rect', fill: '--color-accent', stroke: '--color-border' } as const;
		const scene = input([shape, shape], 'edit');
		const mounted = svelteScene(Scene)(target, scene);
		try {
			await mounted.update({ ...scene, props: { ...scene.props, [Symbol.for('presentation-hub.free-layout-tool')]: tool } });
			expect([...target.querySelectorAll<HTMLElement>('[data-layout-selection]')].map((node) => node.dataset.layoutSelection)).toEqual(selected);
			expect(target.querySelectorAll('[data-layout-handle]')).toHaveLength(handles);
			expect(target.querySelectorAll('[data-layout-guide], [data-layout-area]')).toHaveLength(0);
			for (const index of selected) expect(target.querySelector<HTMLElement>(`[data-box="${index}"]`)?.dataset.layoutSerial).toBe('3');
		} finally {
			mounted.destroy();
		}
	});

	it('바뀐 그림의 이전 실패는 버리고 뒤 그림의 해독까지 기다린다', async () => {
		const first = Promise.withResolvers<void>();
		const second = Promise.withResolvers<void>();
		Object.defineProperty(HTMLImageElement.prototype, 'decode', {
			configurable: true,
			value(this: HTMLImageElement) {
				return this.alt === picture.alt ? first.promise : second.promise;
			}
		});
		const mounted = svelteScene(Scene)(target, input([picture]));
		try {
			const update = mounted.update(input([nextPicture]));
			first.reject(new Error('앞 그림 취소'));
			await expect(mounted.ready).resolves.toBeUndefined();
			second.resolve();
			await expect(update).resolves.toBeUndefined();
			expect(target.querySelector('img')?.getAttribute('src')).toBe('/media/' + 'b'.repeat(64));
			expect(target.querySelector('img')?.alt).toBe(nextPicture.alt);
		} finally {
			mounted.destroy();
		}
	});

	it('발표에서는 실패한 그림 한 칸만 같은 설명으로 대체하고 캡처로 바꾸면 실패한다', async () => {
		Object.defineProperty(HTMLImageElement.prototype, 'decode', {
			configurable: true,
			value(this: HTMLImageElement) {
				return this.alt === picture.alt ? Promise.reject(new Error('읽기 실패')) : Promise.resolve();
			}
		});
		const mounted = svelteScene(Scene)(target, input([picture, nextPicture], 'present'));
		try {
			await mounted.ready;
			expect(target.querySelector('[data-media-unread]')?.getAttribute('aria-label')).toBe(picture.alt);
			expect(target.querySelector('img')?.alt).toBe(nextPicture.alt);
			await expect(mounted.update(input([picture, nextPicture]))).rejects.toThrow('매체를 읽지 못했다');
		} finally {
			mounted.destroy();
		}
	});
});
