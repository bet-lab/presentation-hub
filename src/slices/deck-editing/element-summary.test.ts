// 덧씌운 값을 적는 글과, 같은 장면의 다른 구간에 퍼뜨리는 편집.
import { describe, expect, it, vi } from 'vitest';
import { applyEdit } from './edit.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import { changedCount, commitSpread, elementLine, elementPoint, itemName, lackOf, spreadEdit, twinsOf, valueTexts } from './element-summary.client.ts';
import type { PickedJson } from './element-tool.wire.ts';
import type { AdjustJson } from './format.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import { segmentReference } from './segment-reference.client.ts';

const text = { kind: 'text', label: '제목', description: null } as const;
const meta: SceneMetaJson = {
	id: 'steps', version: 1, name: '장면', kind: 'slide', beats: [], beatDur: 200, variantOf: null, continuable: false, anchors: [],
	fields: { title: text, points: { kind: 'list', description: null, item: { ...text, label: '요점' } }, image: { kind: 'media', label: '그림', description: null, pixels: true } }
};
const letters = { family: 'body', size: 56, weight: 400, align: 'left' } as const;
const picked: PickedJson = {
	place: { at: '/points/0', text: '가' }, list: { at: '/points', shown: 1 }, own: 0, all: null, name: '목록 항목', text: '가', top: false,
	box: { x: 0, y: 0, w: 1, h: 1 }, unit: 1, shift: null, lines: { x: [], y: [] }, letters: { now: { ...letters, size: 40 }, without: letters, scene: letters },
	width: { now: 300, without: 548 }, aligns: true, warn: []
};

function open(adjust?: AdjustJson[]): EditorView {
	const row = (id: string, over: object = {}) => ({
		id, scene: 'steps', sceneVersion: 1, seed: 1, beats: [], props: { title: '제목 ' + id, points: ['가', '나'], image: 'media:' + '1'.repeat(64) }, ...over
	});
	const segments = [row('z'), row('a', { part: 'p', ...(adjust && { adjust }) }), row('b', { part: 'p', ...(adjust && { adjust }) }), row('c'), row('d', { sceneVersion: 2 }), row('e')];
	return {
		deck: { v: 1, id: 'demo', title: '덱', theme: 'default', canvas: { w: 1280, h: 720 }, segments }, segment: segments[1] ?? null, chosen: ['a'],
		target: { segment: 'a', beat: 0 }, generation: { id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [meta] } }, previews: {},
		writable: true, peek: null, readOnly: false, warnings: [], revision: 1, acts: 1, library: 1, savedTag: null, preview: {
			pending: false, error: null, result: {
				type: 'preview-drawn', generation: '1'.repeat(16), document: '2'.repeat(32), seq: 1, load: 1, segment: 'a', at: 0, progress: 0, time: 0, transition: null,
				warnings: [], layout: { batch: 1, s: 1, ox: 0, oy: 0, width: 1280, height: 720, dpr: 1 }
			}
		}
	};
}

describe('값을 적는 글', () => {
	it('바꾼 값만 적고, 처음 값을 알면 덧붙인다', () => {
		expect(valueTexts({ at: '/title', font: 'sans', weight: 700, size: 40, align: 'center', move: [12, 0], width: 480, cols: [2, 1], swap: true }, String, { size: 56 }))
			.toEqual(['글꼴 본문 글꼴', '굵기 700', '글자 크기 40px(원래 56px)', '정렬 가운데', '가로 이동 12px', '폭 480px', '단 비율 2:1', '좌우 바꿈']);
		expect(valueTexts(undefined, String)).toEqual([]);
		// 칸 전체를 옮겨 둔 목록에서 그 글만 제자리에 둔 값이다
		expect(valueTexts({ at: '/points/0', move: [0, 0] }, String)).toEqual(['가로 이동 0px']);
	});

	it('참조는 지금 구간 아래에 요소의 이름과 자리, 바꾼 값을 한 줄로 더한다', () => {
		const line = elementLine(picked, { at: '/points/0', text: '가', size: 40, move: [12, 0] }, { at: '/points', weight: 700 });
		expect(line).toBe('  요소 「가」 · 목록 항목 · /points/0 · 굵기 700, 글자 크기 40px(원래 56px), 가로 이동 12px');
		expect(elementLine({ ...picked, text: '', name: '그림', place: { at: '/image' } }, undefined, undefined)).toBe('  요소 그림 · /image');
		const lines = segmentReference(open(), 'http://hub/edit', line).split('\n');
		expect(lines.slice(2)).toEqual(['  http://hub/edit?segment=a&beat=0', line, '']);
	});

	it('목록에서는 적어 둔 글, 칸의 지금 글, 칸의 이름, 태그의 이름 차례로 부른다', () => {
		const view = open();
		expect(([
			{ at: '/points/1', text: '옛 글' }, { at: '/title' }, { at: '/points' }, { at: '/image' }, { at: '1/2', tag: 'img' }, { at: '1/2', tag: 'div' }, { at: '1/2', tag: 'div', cols: [1, 2] }
		] satisfies AdjustJson[]).map((item) => itemName(view, item))).toEqual(['옛 글', '제목 a', '요점 칸의 글 모두', '그림', '그림', '그룹', '두 단']);
	});

	it('지금 그림에 없는 값과 테마에 없는 글꼴을 가려 적는다. 퍼뜨린 자식 차례의 값은 세지 않는다', () => {
		const view = { ...open([{ at: '/points/0', size: 40 }, { at: '1/2', tag: 'div', size: 40 }, { at: '/title', font: 'gone' }]), missing: [
			{ segment: 'a', item: 0, font: null }, { segment: 'a', item: 1, font: null }, { segment: 'a', item: 2, font: 'gone' }, { segment: 'z', item: 0, font: null }
		] };
		expect([0, 1, 2, 3].map((index) => lackOf(view, index))).toEqual(['이 장면에 없음', '', '이 테마에 없는 글꼴', '']);
		expect(lackOf({ ...view, preview: { pending: true, result: null, error: null } }, 0)).toBe('');
	});

	it('어느 글의 값인지 잃은 값은 그림이 없어도 그렇다고 적는다', () => {
		const view = open([{ at: '1/2', text: '가', tag: 'p', of: 0, size: 40 }]);
		const missing = [{ segment: 'a', item: 0, font: null }];
		const lost = '어느 글의 값인지 알 수 없음';
		expect([lackOf(view, 0), lackOf({ ...view, missing }, 0), lackOf({ ...view, preview: { pending: true, result: null, error: null } }, 0)]).toEqual([lost, lost, lost]);
	});
});

describe('같은 장면에 적용', () => {
	it('이어진 구간과 판이 다른 구간을 빼고 적고, 값이 달라진 구간을 센다', () => {
		const item = { at: '/points/0', text: '가', size: 40 };
		const view = open([item]);
		expect(twinsOf(view)).toEqual(['z', 'c', 'e']);
		const op = spreadEdit(view, picked, false, { own: item, all: undefined });
		const result = op && applyEdit(view.deck, op, { scenes: [meta] });
		if (!result?.ok) throw new Error(JSON.stringify(result));
		expect(result.deck.segments.map(({ adjust }) => adjust?.[0]?.size)).toEqual([40, 40, 40, 40, undefined, 40]);
		expect(changedCount(view.deck, result.deck)).toBe(3);
	});

	it('「이 글만」이면 고른 글의 값만 적고, 값이 없으면 지운다', () => {
		const all = { at: '/points', weight: 700 };
		expect(spreadEdit(open(), picked, false, { own: undefined, all })).toHaveProperty('items', [{ place: picked.place, values: null }]);
		expect(spreadEdit(open(), picked, false, { own: { ...picked.place, size: 40 }, all })).toHaveProperty('items', [{ place: picked.place, values: { size: 40 } }]);
	});

	it('「이 칸의 글 모두」면 칸의 값과 고른 글의 값 가운데 있는 것을 모두 적고, 둘 다 없을 때만 지운다', () => {
		const own: AdjustJson = { ...picked.place, move: [3, 4], width: 200 };
		const all: AdjustJson = { at: '/points', weight: 700 };
		const [one, every] = [{ place: picked.place, values: { move: [3, 4], width: 200 } }, { place: { at: '/points' }, values: { weight: 700 } }];
		const spread = (own?: AdjustJson, all?: AdjustJson) => spreadEdit(open(), picked, true, { own, all });
		expect(spread(own, all)).toHaveProperty('items', [every, one]);
		expect(spread(own)).toHaveProperty('items', [one]);
		expect(spread(undefined, all)).toHaveProperty('items', [every]);
		expect(spread()).toHaveProperty('items', [{ ...every, values: null }, { ...one, values: null }]);
	});

	it('바뀐 구간의 수를 내고, 하지 못했으면 덱 검사의 까닭을, 바뀐 것이 없을 때만 이미 같다고 적는다', () => {
		const run = (adjust: AdjustJson[], other?: AdjustJson[]) => {
			let view = open(adjust);
			view = { ...view, deck: { ...view.deck, segments: view.deck.segments.map((row) => (row.id === 'c' && other ? { ...row, adjust: other } : row)) } };
			const notify = vi.fn();
			const actions: EditorActions = {
				current: () => view, notify, cancel: vi.fn(), preview: vi.fn(() => true), select: vi.fn(), choose: vi.fn(), draft: () => vi.fn(), lost: vi.fn(),
				saved: async () => true, presentCopy: vi.fn(), withCommit: (run) => run(), freshId: () => 'x', media: vi.fn(),
				transfer: vi.fn(), stands: vi.fn(), takeBack: vi.fn(), forget: vi.fn(), unsent: vi.fn(),
				commit(op) {
					const result = applyEdit(view.deck, op, { scenes: [meta] });
					if (!result.ok) notify(result.errors);
					if (!result.ok || changedCount(view.deck, result.deck) === 0) return false;
					view = { ...view, deck: result.deck };
					return true;
				}
			};
			const op = spreadEdit(view, picked, false, { own: adjust[0] });
			if (!op) throw new Error('편집이 없다');
			return { first: commitSpread({ view, actions }, op), second: commitSpread({ view, actions }, op), notify };
		};
		const item = { at: '/points/0', text: '가', size: 40 };
		expect(run([item])).toMatchObject({ first: 3, second: '모양이 같은 다른 슬라이드는 이미 이 값과 같습니다.' });
		const full = run([item], Array.from({ length: 100 }, (_, n) => ({ at: `1/${n + 1}`, tag: 'p', size: 20 })));
		expect(full.first).toContain('100개까지');
		// 까닭은 속성 칸이 적는다. 알림으로 한 번 더 내지 않는다
		expect(full.notify).not.toHaveBeenCalled();
	});
});

describe('요소에서 바로 가리킨 요청', () => {
	it('줄인 장면의 실제 둘레를 덱 좌표로 바꾸고 원본의 같은 글을 찾는 칸을 남긴다', () => {
		const view = open();
		if (!view.segment) throw new Error('구간이 필요합니다.');
		view.segment.canvas = { w: 1280, h: 800 };
		const box = { x: 100, y: 40, w: 200, h: 60 };
		expect(elementPoint(view, { ...picked, box })).toEqual({
			region: { x: 154, y: 36, w: 180, h: 54 }, object: { name: '목록 항목', data: { text: '가' }, from: '/points/0' }
		});
	});

	it('무대 밖까지 차지한 요소는 보이는 만큼 잘라 적고 DOM 순서를 원본 위치로 쓰지 않는다', () => {
		const view = open();
		const element = { ...picked, place: { at: '1/2' }, box: { x: -12, y: 690, w: 1300, h: 44 } };
		expect(elementPoint(view, element)).toEqual({
			region: { x: 0, y: 690, w: 1280, h: 30 }, object: { name: '목록 항목', data: { text: '가' } }
		});
		expect(elementPoint(view, { ...element, box: { ...element.box, y: 722 } })).toBeNull();
	});

	it('긴 글은 무대와 같은 길이로 요약해 서버에서 원본이 바뀌었다고 판단하지 않게 한다', () => {
		const view = open();
		if (!view.segment) throw new Error('고른 슬라이드가 없습니다.');
		const title = '긴\u200b    글\n' + '가'.repeat(300);
		const segment = { ...view.segment, props: { title } };
		const found = elementPoint({ ...view, segment }, { ...picked, name: '글', place: { at: '/title' } });
		expect(found?.object.data?.text).toBe('긴 글 ' + '가'.repeat(196) + '…');
	});
});
