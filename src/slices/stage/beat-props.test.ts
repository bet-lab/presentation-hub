/** 장면에 닿은 값으로 판 옮기기, 구간별 정지 자리와 단독 미리보기의 차이를 본다. */
import { describe, expect, it } from 'vitest';
import { seededRandom } from '@presentation-hub/scene-kit/core';
import { drawProps } from './draw-props.wire.ts';
import { abs, deckMessage, fakeScene, flush, GEN, key, loadMessage, PLAN, start } from './deck-player-harness.client.ts';

const chunk = abs(`${GEN}/scenes/a.js`);
const props = { title: '글', boxes: [{ role: 'label', appear: 0 }, { role: 'label', appear: 1 }] };
const declaration = {
	id: 'a', version: 2, name: '글', kind: 'slide', beats: [0.17, 0.83, 1],
	props: {
		title: { kind: 'text', label: '제목' },
		boxes: { kind: 'list', item: {
			kind: 'variant', label: '상자', tag: 'role',
			cases: { label: { appear: { kind: 'beat', label: '등장' } } }
		} }
	},
	migrate: () => props
};

describe('그릴 때 푸는 멈춤점 번호', () => {
	it('도착만 있는 구간부터 간격이 다른 구간까지 모든 번호를 실제 진행도에 대응시킨다', () => {
		const random = seededRandom(9382);
		for (let count = 0; count < 32; count++) {
			const stops = Array.from({ length: count + 1 }, () => random()).sort((a, b) => a - b);
			const input = { title: '글', boxes: stops.map((_, appear) => ({ role: 'label', appear })) };
			const original = structuredClone(input);
			expect(drawProps(declaration, input, () => stops)).toEqual({
				props: { title: '글', boxes: stops.map((appear) => ({ role: 'label', appear })) }
			});
			expect(input).toEqual(original);
			expect(drawProps(declaration, input, () => stops.slice(0, -1))).toHaveProperty('error');
		}
	});

	it('판을 옮긴 뒤 각 구간의 도착과 첫 멈춤점을 써서 한 번만 풀고 원본과 일곱 입력을 지킨다', async () => {
		const mounts: unknown[] = [];
		const updates: unknown[] = [];
		const timeline = structuredClone(PLAN);
		const first = timeline.segments[0];
		const second = timeline.segments[1];
		if (!first || !second) throw new Error('두 구간이 필요하다');
		first.range = [0, 0.31];
		second.range = [0.31, 1];
		second.scene = 'a';
		second.sceneVersion = 2;
		second.props = props;
		timeline.stops = [0, 0.31, 0.31, 0.88].map((progress, i) => ({
			segment: i < 2 ? 0 : 1, progress, at: i, dur: 0, ease: 'linear', autoAfter: null, pageFrame: null
		}));
		const original = structuredClone(timeline);
		const h = start({ expandDeck: () => timeline, chunks: { [chunk]: { ...fakeScene('a', mounts, updates), scene: declaration } } });
		h.send(deckMessage(1));
		await flush();
		expect(mounts).toMatchObject([
			{ input: { props: { boxes: [{ appear: 0 }, { appear: 0.31 }] } } },
			{ input: { props: { boxes: [{ appear: 0.31 }, { appear: 0.88 }] } } }
		]);
		h.send(key('End'));
		await flush();
		expect(updates).toContainEqual({ label: 'a', input: {
			progress: 0.88, time: 3, props: { title: '글', boxes: [{ role: 'label', appear: 0.31 }, { role: 'label', appear: 0.88 }] },
			phase: 'active', mode: 'edit', seed: second.seed, canvas: { width: 1280, height: 800 }
		} });
		expect(timeline).toEqual(original);
	});

	it('켜기/끄기 칸은 등장 번호 곁에서도 갈래 안에서도 그대로 그려지고, 다른 값은 칸 경로와 함께 거절한다', () => {
		const scene = {
			...declaration,
			props: {
				shown: { kind: 'boolean', label: '보이기' },
				boxes: { kind: 'list', item: {
					kind: 'variant', label: '상자', tag: 'role',
					cases: { label: { appear: { kind: 'beat', label: '등장' }, bold: { kind: 'boolean', label: '굵게' } } }
				} }
			}
		};
		const input = { shown: false, boxes: [{ role: 'label', appear: 1, bold: true }] };
		expect(drawProps(scene, input, () => [0, 0.5])).toEqual({
			props: { shown: false, boxes: [{ role: 'label', appear: 0.5, bold: true }] }
		});
		const wrong = drawProps(scene, { shown: 'true', boxes: [{ role: 'label', appear: 0, bold: 0 }] }, () => [0]);
		expect(wrong).toEqual({ error: 'props.shown 의 값이 칸 선언과 맞지 않는다; props.boxes[0].bold 의 값이 칸 선언과 맞지 않는다' });
	});

	it('load 는 기본 멈춤점을 쓰며 없는 번호는 항목 경로와 함께 거절한다', async () => {
		const mounts: unknown[] = [];
		const h = start({ chunks: { [chunk]: { ...fakeScene('a', mounts), scene: declaration } } });
		const load = loadMessage(1, 'a');
		h.send({ ...load, input: { ...load.input, props } });
		await flush();
		expect(mounts).toMatchObject([{ input: { props: { boxes: [{ appear: 0 }, { appear: 0.17 }] } } }]);
		h.send({ ...load, seq: 2, input: { ...load.input, props: { ...props, boxes: [{ role: 'label', appear: 4 }] } } });
		await flush();
		expect(h.replies.at(-1)).toMatchObject({ type: 'failed', message: expect.stringContaining('boxes[0].appear') });
		expect(mounts).toHaveLength(1);
	});
});
