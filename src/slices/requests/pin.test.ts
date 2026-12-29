import { markName } from './object.values.ts';
import type { MarkJson } from './request.wire.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { prepareDraft } from './pin-harness.svelte.ts';
import {
	adjust, atPin, dragPin, insertPin, pinPictureKey, pinBlock, pinIssue, pinLock, pinParts, pointInPin, positionOfPin, projection, stopOf, type PinView
} from './pin.client.ts';

const canvas = { w: 1280, h: 720 };
const segment = { id: 'opening', scene: 'chart', beats: [{ at: 0.25 }, { at: 0.7 }] };
const view: PinView = {
	deck: { id: 'demo', canvas, segments: [segment, { id: 'detail', scene: 'title', beats: [] }] },
	segment, target: { segment: segment.id, beat: 2 }, preview: null, savedTag: null,
	generation: { id: 'v1', sceneMetas: { scenes: [{ id: 'chart' }, { id: 'title' }, { id: 'image' }] } }
};
const region = { x: 788.25, y: 393, w: 252, h: 199.5 };
const target = { segment: segment.id, beat: 0.7, region };

describe('편집기의 요청 대상', () => {
	it('멈춤점 번호 대신 진행도를 쓰고 앞에 다른 멈춤점이 들어와도 같은 자리를 찾는다', () => {
		expect(stopOf(view)?.beat).toBe(0.7);
		expect(atPin(view, target)).toBe(true);
		expect(positionOfPin(view, target)).toEqual(view.target);
		const inserted = { ...segment, beats: [{ at: 0.2 }, ...segment.beats] };
		const next = { ...view, deck: { ...view.deck, segments: [inserted] }, segment: inserted };
		expect(positionOfPin(next, target)).toEqual({ segment: segment.id, beat: 3 });
		expect(atPin(next, target)).toBe(false);
	});

	it('도착과 정확한 진행도만 영역에 연결한다', () => {
		const current: PinView = { ...view, segment: { ...segment, range: [0.1, 1] } };
		expect(stopOf({ ...current, target: { segment: segment.id, beat: 0 } })).toEqual({
			segment: segment.id, at: 0.1, beat: undefined
		});
		expect(stopOf({ ...current, target: { segment: segment.id, progress: 0.7 } })?.beat).toBe(0.7);
		expect(stopOf({ ...current, target: { segment: segment.id, progress: 0.70001 } })).toBeNull();
		expect(stopOf({ ...current, target: { segment: segment.id, t: 0.7 } })).toBeNull();
	});

	it('구간·진행도·장면이 사라지면 이웃을 대신 고르지 않는다', () => {
		expect(positionOfPin(view, { segment: 'missing' })).toBeNull();
		expect(positionOfPin(view, { ...target, beat: 0.700001 })).toBeNull();
		expect(positionOfPin(view, { scene: 'title' })).toEqual({ segment: 'detail', beat: 0 });
		expect(positionOfPin(view, { scene: 'gone' })).toBeNull();
		expect(pinIssue(view, { scene: 'image' })).toBeNull();
		expect(positionOfPin(view, { scene: 'image' })).toBeNull();
	});

	it('고친 글과 캔버스 밖의 예전 표시에는 저장 오류를 내되 같은 구간과 멈춤점은 연다', () => {
		const chart = { ...segment, props: { title: '고친 제목' } };
		const current = { ...view, deck: { ...view.deck, segments: [chart] }, segment: chart };
		const object = { name: '글', from: '/title', data: { text: '아주 긴 제목' } };
		for (const selected of [{ ...target, region: { ...region, y: 721 } }, { ...target, object },
			{ segment: segment.id, beat: 0.7, marks: [{ n: 1, region, object }] }]) {
			expect(pinIssue(current, selected)).toBeTruthy();
			expect(positionOfPin(current, selected)).toEqual(view.target);
		}
	});

	it('핀은 구간의 이름과 그 안의 자리로 부르고, 이름을 모르면 id로 부른다. 물체를 골랐으면 영역 대신 그 이름을 적는다', () => {
		const name = (id: string) => id === 'opening' ? '1번 「첫 규칙」' : undefined;
		expect(pinParts(target, name)).toEqual(['1번 「첫 규칙」', '70%에서 멈춘 장면 · 영역']);
		expect(pinParts({ segment: 'opening' }, name)).toEqual(['1번 「첫 규칙」', '첫 장면']);
		expect(pinParts({ ...target, segment: 'gone' }, name)).toEqual(['gone', '70%에서 멈춘 장면 · 영역']);
		expect(pinParts({ ...target, object: { name: '막대', id: '2' } }, name)).toEqual(['1번 「첫 규칙」', '70%에서 멈춘 장면 · 막대 2']);
		expect(pinParts({ segment: 'opening', marks: [{ n: 1, region, object: { name: '막대', id: '2' } }, { n: 3, region }] }, name))
			.toEqual(['1번 「첫 규칙」', '첫 장면 · ① 막대 2 · ③ 영역']);
		expect(pinParts({ scene: 'title' }, name)).toEqual(['컴포넌트', 'title']);
	});
});

describe('요청을 보낼 수 없는 까닭', () => {
	const list = { writable: true, held: false, loading: false, error: null };
	const save = { writable: true, readOnly: false, error: null, conflict: null, hold: null, label: '저장됨' };
	const hold = '허브 밖에서 파일이 바뀌어 저장을 잠시 멈췄습니다.';
	const read = (change: object = {}, deck: object = {}, offline = false, draft: string | null = null) => {
		const saving = { ...save, ...deck };
		return pinBlock(pinLock({ ...list, ...change }, saving), saving, offline, draft);
	};

	it('막히지 않았거나 첫 목록을 읽는 중이면 까닭이 없다', () => {
		expect(read()).toBeNull();
		expect(read({}, { label: '저장 중' })).toBeNull();
		// 구간을 다른 덱으로 옮기는 동안에는 쓸 수 없지만 읽기 전용은 아니다.
		expect(read({}, { label: '저장 중', writable: false })).toBeNull();
		expect(pinLock(undefined, save)).toBeNull();
		expect(pinLock({ ...list, loading: true, writable: false }, save)).toBeNull();
	});

	it('파일 편집자에게 맡긴 덱에는 새 요청만 허용하고 잠금과 저장 문제는 계속 확인한다', () => {
		const files = { writable: false, canCreate: true };
		const deck = { writable: false, readOnly: true };
		expect(read(files, deck)).toBeNull();
		expect(read({ ...files, held: true }, deck)?.waits).toBe(true);
		expect(read(files, { ...deck, hold })?.waits).toBe(true);
		expect(read(files, { ...deck, error: '저장 오류' })).toEqual({ message: '저장 오류', waits: false });
		expect(read(files, { ...deck, conflict: 1 })?.waits).toBe(false);
		expect(read(files, deck, true)?.waits).toBe(false);
	});

	it.each([
		['서버가 답하지 못한 목록', { writable: false, held: true, error: '읽지 못함' }, {}, '읽지 못함'],
		['외부 변경으로 잠긴 목록', { writable: false, held: true }, {}, '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.'],
		['잠겨서 쌓인 덱 편집', {}, { writable: false, readOnly: true, hold, error: hold, label: '저장 못 함' }, '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.']
	])('스스로 다시 확인하는 까닭이면 기다린다: %s', (_, change, deck, message) => {
		expect(read(change, deck)).toEqual({ message, waits: true });
	});

	const stuck: [string, Parameters<typeof read>, string][] = [
		['연결 끊김', [{ writable: false, held: true }, {}, true], '연결을 확인한 뒤 다시 시도해 주세요.'],
		['거절된 목록', [{ writable: false, error: '권한 없음' }], '권한 없음'],
		['읽기 전용인 덱', [{}, { writable: false, readOnly: true }], '읽기 전용이라 요청을 남길 수 없습니다.'],
		['읽기 전용', [{ writable: false }], '읽기 전용이라 요청을 남길 수 없습니다.'],
		['덱 저장 실패', [{ writable: false, held: true }, { error: '거절됨', label: '저장 못 함' }], '거절됨'],
		['잠긴 동안의 덱 저장 실패', [{}, { writable: false, readOnly: true, hold, error: '거절됨', label: '저장 못 함' }], '거절됨'],
		['바깥 판과 충돌', [{}, { conflict: 1, label: '저장 못 함' }], '다른 곳에서 바뀐 내용을 먼저 확인해 주세요.'],
		['충돌한 판을 읽는 중', [{}, { label: '저장 못 함' }], '다른 곳에서 바뀐 내용을 먼저 확인해 주세요.'],
		['사라진 대상', [{ writable: false, held: true }, {}, false, '없는 구간'], '없는 구간']
	];
	it.each(stuck)('사람이 풀어야 하는 까닭이면 취소한다: %s', (_, input, message) => {
		expect(read(...input)).toEqual({ message, waits: false });
	});
});

describe('허브 덮개의 핀 좌표', () => {
	it.each([720, 800])('1280×%i에서 홀수 너비, 여백, 잘림, 스크롤과 확대를 왕복한다', (h) => {
		const size = { ...canvas, h };
		const layout = { s: 0.375, ox: 1.25, oy: -0.5, width: 483, height: h * 0.375 - 1, batch: 1, dpr: 3 };
		const bounds = { left: 51.75, top: -88.125, width: 1206.5, height: layout.height * 2.5 };
		const box = projection(layout, region);
		const point = pointInPin(size, layout, bounds, {
			x: bounds.left + bounds.width * box.x / 100, y: bounds.top + bounds.height * box.y / 100
		}, true);
		expect(point?.x).toBeCloseTo(region.x, 10);
		expect(point?.y).toBeCloseTo(region.y, 10);
		expect(pointInPin(size, layout, bounds, { x: bounds.left, y: 50 }, true)).toBeNull();
		expect(pointInPin(size, layout, bounds, { x: 9999, y: 9999 }, false)).toEqual({ x: 1280, y: h });
	});

	it('소수 크기의 핀도 오른쪽 아래 모서리까지 옮겨 저장할 수 있다', () => {
		const moved = adjust(canvas, { ...region, w: 101.1, h: 202.9 }, 1280, 720, false);
		expect(pinIssue(view, { ...target, region: moved })).toBeNull();
		expect(moved.x + moved.w).toBe(canvas.w);
		expect(moved.y + moved.h).toBe(canvas.h);
	});

	it('반대로 끈 소수 영역과 모서리를 유지하고 폭이나 높이가 없는 끌기는 확정하지 않는다', () => {
		const start = { x: 1040.25, y: 592.5 };
		expect(dragPin(canvas, region, 'draw', start, region)).toEqual(region);
		expect(dragPin(canvas, region, 'draw', start, { ...start, y: 5 })).toBeNull();
		expect(adjust(canvas, region, 1000, 1000, true)).toEqual({ ...region, w: 491.75, h: 327 });
		expect(adjust(canvas, region, -999, 999, false)).toEqual({ ...region, x: 0, y: 520.5 });
		expect(adjust(canvas, region, -999, -999, true)).toEqual({ ...region, w: 1, h: 1 });
	});
});

describe('한 요청에서 여러 곳을 가리키는 글', () => {
	const point = { region, object: { name: '점', data: { 계열: '규칙 30', 범주: '20세대', 값: '52.7' }, from: '/values/0/1' } };
	const marks = [{ n: 1, ...point }];
	const draft = { text: '①와 여기', marks };

	it('커서에 번호를 넣고 같은 물체를 다시 누르면 같은 번호만 한 번 더 쓴다', () => {
		expect(insertPin(draft, { region }, 3, 5)).toEqual({
			text: '①와 ②', marks: [...marks, { region, n: 2 }], caret: 4, n: 2
		});
		expect(insertPin(draft, point, 3, 5)).toEqual({ text: '①와 ①', marks, caret: 4, n: 1 });
	});

	it('번호를 직접 지운 자리에는 표시를 남기지 않고 새로 고른 영역을 넣는다', () => {
		expect(insertPin({ ...draft, text: '다시' }, { region }, 2, 2))
			.toEqual({ text: '다시①', marks: [{ n: 1, region }], caret: 3, n: 1 });
	});

	it('다시 고르면 그 번호가 들어간 모든 곳의 대상만 바뀐다', () => {
		expect(insertPin({ ...draft, text: '①와 ①' }, { region }, 3, 4, 1))
			.toEqual({ text: '①와 ①', marks: [{ n: 1, region }], caret: 4, n: 1 });
	});

	it('여러 번 붙이고 지워도 글과 표시의 번호는 일치하고 저장 순서와 스무 개 한도를 지킨다', () => {
		let seed = 2145;
		let current: { text: string; marks: MarkJson[] } = draft;
		for (let i = 0; i < 300; i++) {
			seed = (seed * 16807) % 2147483647;
			const start = seed % (current.text.length + 1);
			const end = seed % 3 === 0 ? Math.min(start + 1, current.text.length) : start;
			const next = insertPin(current, { region }, start, end);
			if (!next) {
				expect(current.marks).toHaveLength(20);
				current = { ...current, text: current.text.replaceAll('⑤', '') };
				continue;
			}
			const labels = next.marks.map(({ n }) => markName(n));
			expect(labels).toEqual([...new Set(next.text.match(/[①-⑳]/gu))].sort());
			expect(labels.length).toBeLessThanOrEqual(20);
			current = next;
		}
	});

	it('다른 구간은 바뀌어도 되지만 고른 장면이나 진행도가 달라진 뒤에는 보내지 않는다', () => {
		const key = pinPictureKey(view);
		const changed = { ...segment, props: { title: '바뀐 제목' } };
		expect(pinPictureKey({ ...view, deck: { ...view.deck, segments: [segment, changed] } })).toBe(key);
		expect(pinPictureKey({ ...view, segment: changed })).not.toBe(key);
		expect(pinPictureKey({ ...view, target: { segment: segment.id, beat: 1 } })).not.toBe(key);
	});
});

describe('편집기에서 작성 중인 글과 선택', () => {
	const first = { region, object: { name: '글', from: '/title', data: { text: '제목' } } };
	const second = { region: { ...region, x: 40 } };

	function open() {
		vi.stubGlobal('matchMedia', () => ({ matches: true }));
		onTestFinished(() => { vi.unstubAllGlobals(); });
		const screen = prepareDraft(view);
		screen.draft.beginPointing(first);
		return screen;
	}

	it('좁은 터치 화면에서 두 곳을 고르는 동안은 그림을 유지하고 작성 초점이 올 때만 폼을 보인다', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(hover: none)' }));
		const { draft, tick } = prepareDraft(view);
		const form = document.createElement('form');
		form.dataset.editorStacked = '';
		const reveal = vi.fn();
		form.scrollIntoView = reveal;
		const field = document.createElement('textarea');
		form.append(field);
		document.body.append(form);
		onTestFinished(() => { form.remove(); vi.unstubAllGlobals(); });
		draft.field = field;
		field.onfocus = draft.revealWriting;
		draft.beginPointing();
		draft.addPoint(first);
		draft.addPoint(second);
		await tick();
		expect(document.activeElement).not.toBe(field);
		expect(reveal).not.toHaveBeenCalled();
		draft.focusField();
		await tick();
		await tick();
		expect(document.activeElement).toBe(field);
		expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }));
		draft.composing = true;
		draft.revealWriting();
		await tick();
		draft.composing = false;
		field.blur();
		field.focus();
		field.blur();
		await tick();
		delete form.dataset.editorStacked;
		field.focus();
		await tick();
		expect(reveal).toHaveBeenCalledTimes(1);
	});

	it('고른 요소를 ①에 넣고 한글 조합, 전송 중, 응답이 불분명할 때는 선택을 바꾸지 않는다', async () => {
		const { draft, tick } = open();
		expect(draft.text).toBe('①');
		expect(draft.target).toEqual({ segment: segment.id, beat: 0.7, marks: [{ ...first, n: 1 }] });
		draft.composing = true;
		draft.addPoint(second);
		draft.composing = false;
		draft.sending = 'posting';
		draft.addPoint(second);
		draft.cancel();
		draft.sending = null;
		draft.uncertain = true;
		draft.addPoint(second);
		expect(draft.text).toBe('①');
		draft.uncertain = false;
		draft.addPoint(second);
		expect(draft.text).toBe('①②');
		await tick();
	});

	it('교체를 취소하면 선택·글이 남고 다시 고를 때 그 번호만 바꾼다', async () => {
		const { draft, tick } = open();
		draft.addPoint(second);
		draft.updateText('①과 ②를 비교하고 ①을 줄여 주세요.');
		draft.replace(1);
		expect(draft.visible).toHaveLength(1);
		expect(draft.issue).toContain('①');
		draft.cancel();
		expect(draft.visible).toHaveLength(2);
		expect(draft.dialog).toBe(false);
		draft.replace(1);
		draft.addPoint({ region });
		expect(draft.text).toBe('①과 ②를 비교하고 ①을 줄여 주세요.');
		expect(draft.marks).toEqual([{ n: 1, region }, { n: 2, ...second }]);
		draft.removePoints([1]);
		expect(draft.text).toBe('과 ②를 비교하고 을 줄여 주세요.');
		expect(draft.marks).toEqual([{ n: 2, ...second }]);
		await tick();
	});

	it('그림이 바뀐 후에는 전송과 추가를 막고 표시를 지우면 글을 유지한 채 다시 고르게 한다', async () => {
		const { draft, tick, change } = open();
		draft.updateText('여기①');
		change({ ...view, generation: { ...view.generation, id: 'v2' } });
		expect(draft.issue).toContain('그림이 바뀌었습니다');
		draft.addPoint(second);
		expect(draft.text).toBe('여기①');
		draft.removePoints([1]);
		expect(draft.target).toEqual({ segment: segment.id, beat: 0.7 });
		expect(draft.issue).toBeNull();
		draft.addPoint(second);
		expect(draft.text).toBe('여기①');
		expect(draft.marks).toEqual([{ ...second, n: 1 }]);
		await tick();
	});

	it('기존 영역을 다시 조정하다 취소하면 영역과 물체를 모두 돌리고 버리기 전까지 글을 남긴다', async () => {
		const { draft, tick } = prepareDraft(view, target);
		draft.beginArea();
		expect(draft.region).toEqual(region);
		draft.pick(first);
		draft.updateText('넓혀 주세요.');
		draft.adjustArea();
		draft.change(second.region);
		draft.cancel();
		expect(draft.target).toEqual({ ...target, object: first.object });
		draft.cancel();
		expect(draft.dialog).toBe(true);
		expect(draft.text).toBe('넓혀 주세요.');
		draft.clear();
		expect(draft.active).toBe(false);
		expect(draft.text).toBe('');
		await tick();
	});
});
