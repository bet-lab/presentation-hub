import { describe, expect, it, vi } from 'vitest';
import { openRehearsalTime, rehearsalSegments, rehearsalTotals, type RehearsalPoint, type RehearsalScope } from './rehearsal-time.client.ts';
import { readRehearsal } from './rehearsal-time.wire.ts';

const scope = { deck: 'talk', workspace: null, baked: false, revision: 'v1' };
const points = [
	{ at: 0, segment: 0, segmentId: 'intro', beat: 0, progress: 0 },
	{ at: 1, segment: 1, segmentId: 'chart', beat: 0, progress: 0 },
	{ at: 2, segment: 1, segmentId: 'chart', beat: 1, progress: 0.6 },
	{ at: 3, segment: 2, segmentId: 'end', beat: 0, progress: 0 }
];

function store() {
	const data = new Map<string, string>();
	return {
		data,
		get length() { return data.size; },
		key: (i: number) => [...data.keys()][i] ?? null,
		setItem: (key: string, text: string) => { data.set(key, text); },
		getItem: (key: string) => data.get(key) ?? null,
		removeItem: (key: string) => { data.delete(key); }
	};
}

function required<T>(value: T | null): T {
	if (value === null) throw new Error('결과가 없다');
	return value;
}

function clock(win: Parameters<typeof openRehearsalTime>[0] = { localStorage: store() },
	source: RehearsalScope = scope, stops: RehearsalPoint[] = points) {
	let t = 0;
	const now = vi.fn(() => t);
	const time = required(openRehearsalTime(win, source, stops, now));
	return { ...time, now, tick: (ms: number) => { t += ms; } };
}

describe('발표 화면과 별도로 재는 연습 시간', () => {
	it('시작 전에는 재지 않는다. 박동, 중복 시작과 시각 역전에도 지난 구간은 한 번만 센다', () => {
		const c = clock();
		c.receive(points[0]);
		c.tick(500);
		expect(c.repeat(points[1])).toBeNull();
		expect(c.current()).toBeNull();
		expect(c.finish()).toBeNull();
		expect(c.now).not.toHaveBeenCalled();
		const id = c.start();
		for (let i = 0; i < 4; i++) {
			c.tick(0.75);
			c.receive(points[0]);
		}
		expect(c.start()).toBeNull();
		c.tick(-2);
		expect(c.current()?.stops[0].firstMs).toBe(3);
		c.tick(6);
		expect(c.finish()).toMatchObject({ id, stops: [{ firstMs: 7 }, { firstMs: 0 }, { firstMs: 0 }, { firstMs: 0 }] });
		expect(c.finish()).toBeNull();
		expect(c.history()).toHaveLength(1);
	});

	it('끊김, 직접 멈춤, 편집이 겹쳐도 차례대로 한 곳에만 더하고 재연결을 기다린다', () => {
		const c = clock();
		c.start();
		c.tick(10);
		c.receive(points[1]);
		c.tick(20);
		c.edit(true);
		c.tick(30);
		c.pause(true);
		c.tick(40);
		c.receive(null);
		c.tick(50);
		c.receive(points[2]);
		c.tick(60);
		c.pause(false);
		c.tick(70);
		c.edit(false);
		c.tick(80);
		c.receive({ ...points[2], segmentId: 'other' });
		c.tick(90);
		c.receive(points[2]);
		c.tick(100);
		const run = required(c.finish());
		expect(rehearsalTotals(run)).toEqual({
			elapsedMs: 550, disconnectedMs: 150, pausedMs: 100, editingMs: 100, firstMs: 200, retryMs: 0, repeatMs: 0
		});
		expect(run.stops.map((s) => s.firstMs)).toEqual([0, 20, 180, 0]);
	});

	it('같은 장의 두 장면을 따로 재며 되돌아간 뒤 기존 도달점까지는 재시도다', () => {
		const c = clock();
		c.start();
		for (const at of [0, 1, 2, 1, 2, 3]) {
			c.receive(points[at]);
			c.tick(100);
		}
		const run = required(c.finish());
		expect(run.stops.map((s) => [s.firstMs, s.retryMs])).toEqual([[100, 0], [100, 100], [100, 100], [100, 0]]);
		expect(rehearsalSegments(run)[1]).toMatchObject({ segmentId: 'chart', firstMs: 200, retryMs: 200 });
	});

	it('표시한 곳만 세 번 반복하면 본 발표는 0이고 각 범위의 시간만 남는다', () => {
		const c = clock();
		c.receive(points[3]);
		c.start();
		for (const ms of [10, 20, 30]) {
			expect(c.repeat(points[1])).toEqual({ first: 0, target: 1, last: 2 });
			for (const at of [0, 1, 2]) {
				c.receive(points[at]);
				c.receive(points[at]);
				c.tick(ms);
			}
		}
		c.edit(true);
		c.tick(50);
		c.edit(false);
		const run = required(c.finish());
		expect(run.repeats.map((r) => r.ms)).toEqual([30, 60, 90]);
		expect(run.stops.map((s) => s.repeatMs)).toEqual([60, 60, 60, 0]);
		expect(rehearsalTotals(run)).toMatchObject({ firstMs: 0, retryMs: 0, repeatMs: 180, elapsedMs: 230 });
		expect(c.history()).toEqual([run]);
	});

	it('시작점 회신 전에는 원래 자리를 재고, 범위 밖이나 직접 종료 뒤에는 정상 진행한다', () => {
		const c = clock();
		c.start();
		c.receive(points[0]);
		expect(c.repeat({ ...points[2], progress: 0.5 })).toBeNull();
		expect(c.repeat(points[3])).toEqual({ first: 2, target: 3, last: 3 });
		c.tick(10);
		c.receive(points[0]);
		expect(c.current()?.repeats).toEqual([]);
		c.receive(points[2]);
		c.tick(20);
		c.endRepeat();
		c.tick(30);
		expect(c.repeat(points[0])).toEqual({ first: 0, target: 0, last: 1 });
		c.receive(points[0]);
		c.tick(40);
		c.receive(points[3]);
		c.tick(50);
		const run = required(c.finish());
		expect(run.stops.map((s) => s.firstMs)).toEqual([10, 0, 30, 50]);
		expect(run.repeats.map((r) => r.ms)).toEqual([20, 40]);
	});

	it('한 장면뿐인 덱에서도 직접 요청한 횟수만 세고 끊긴 동안은 빼 둔다', () => {
		const c = clock(undefined, scope, points.slice(0, 1));
		c.receive(points[0]);
		c.start();
		expect(c.repeat(points[0])).toEqual({ first: 0, target: 0, last: 0 });
		c.receive(points[0]);
		c.tick(10);
		c.receive(null);
		c.tick(50);
		c.receive(points[0]);
		c.tick(10);
		expect(c.finish()?.repeats).toEqual([{ first: 0, target: 0, last: 0, ms: 20 }]);
	});
});

describe('연습 뒤에 비교하는 구간', () => {
	const full = (source: RehearsalScope, stops: RehearsalPoint[], durations: number[]) => {
		const c = clock(undefined, source, stops);
		c.start(new Map([['intro', 20], ['missing', 70], ['end', -30]]));
		stops.forEach((s, i) => {
			c.receive(s);
			c.tick(durations[i]);
		});
		return required(c.finish());
	};

	it('목표가 있는 곳과 지난번에 비해 많이 달라진 곳을 앞에 놓는다. 순번이 바뀌어도 같은 구간만 견준다', () => {
		const before = full(scope, points, [10, 20, 30, 40]);
		const after = full({ ...scope, revision: 'v2' }, [
			{ ...points[0], segmentId: 'end' }, points[1], points[2], { ...points[3], segmentId: 'intro' }
		], [30, 20, 5, 15]);
		expect(after.goals).toEqual([{ segmentId: 'intro', ms: 20 }]);
		expect(rehearsalSegments(after, before)).toMatchObject([
			{ segmentId: 'intro', goalDeltaMs: -5, previousDeltaMs: 5 },
			{ segmentId: 'chart', goalMs: null, goalDeltaMs: null, previousDeltaMs: -25 },
			{ segmentId: 'end', goalMs: null, previousDeltaMs: -10 }
		]);
	});

	it('자리가 같아도 진행도, ID, 작업 공간이 다르거나 반복만 한 경우 이전 본 발표 시간을 붙이지 않는다', () => {
		const before = full(scope, points, [10, 20, 30, 40]);
		const after = full(scope, [
			points[0], points[1], { ...points[2], progress: 0.8 }, { ...points[3], segmentId: 'new' }
		], [0, 20, 30, 50]);
		expect(rehearsalSegments(after, before).every((s) => s.previousMs === null)).toBe(true);
		expect(rehearsalSegments(before, { ...before, id: after.id, workspace: 'try' }).every((s) => s.previousMs === null)).toBe(true);
		expect(rehearsalSegments(before, before).every((s) => s.previousMs === null)).toBe(true);
	});
});

describe('끝낸 연습만 이 브라우저에 보관', () => {
	it('한 창에서 세 번 시작하고 끝내면 각 회차를 한 번씩만 남기고 멈춤과 진행 위치의 집계를 새로 시작한다', () => {
		const c = clock();
		const wall = vi.spyOn(Date, 'now');
		try {
			for (const ms of [30, 20, 10]) {
				wall.mockReturnValue(1000 - ms);
				c.receive(points[0]);
				c.start();
				c.tick(ms);
				c.receive(points[1]);
				c.tick(ms);
				c.pause(true);
				c.tick(5);
				c.finish();
				expect(c.finish()).toBeNull();
			}
			const rows = c.history();
			expect(new Set(rows.map((r) => r.id)).size).toBe(3);
			expect(rows.map(rehearsalTotals)).toMatchObject([20, 40, 60].map((firstMs) => ({ firstMs, pausedMs: 5, retryMs: 0 })));
		} finally {
			wall.mockRestore();
		}
	});

	it('실제 브라우저 저장 경계에서 두 창의 추가와 삭제는 서로의 회차를 덮지 않는다', () => {
		const a = clock(window);
		const b = clock(window, { ...scope, revision: 'v2' });
		a.start();
		expect(a.history()).toEqual([]);
		const first = required(a.finish());
		expect(a.temporary(first.id)).toBe(false);
		expect(b.history()).toEqual([first]);
		for (const variant of [{ workspace: 'try' }, { deck: 'other' }, { baked: true }]) {
			expect(clock(window, { ...scope, ...variant }).history()).toEqual([]);
		}
		b.start();
		b.receive(points[2]);
		b.tick(10);
		b.now.mockClear();
		const old = b.history()[0];
		old.stops[2].firstMs = 999;
		expect(b.history()[0]).toEqual(first);
		expect(a.remove(first.id)).toBe(true);
		expect(b.history()).toEqual([]);
		expect(b.now).not.toHaveBeenCalled();
		b.tick(20);
		const second = required(b.finish());
		expect(second.stops[2].firstMs).toBe(30);
		expect(a.history()).toEqual([second]);
		expect(b.remove(second.id)).toBe(true);
		expect(b.finish()).toBeNull();
		expect(a.history()).toEqual([]);
	});

	it('저장소를 열지 못하거나 쓰기 한도가 차도 이 창에서만 보고 지운다', () => {
		const fail = (): never => { throw new DOMException('막힘'); };
		for (const win of [{ get localStorage(): never { return fail(); } }, { localStorage: { ...store(), setItem: fail } }]) {
			const c = clock(win);
			c.start();
			const done = required(c.finish());
			expect(c.temporary(done.id)).toBe(true);
			done.editingMs = 900;
			c.history()[0].editingMs = 500;
			expect(c.history()[0].editingMs).toBe(0);
			expect(clock(win).history()).toEqual([]);
			expect(c.remove(done.id)).toBe(true);
			expect(c.history()).toEqual([]);
		}
	});

	it('저장소가 삭제를 거부하면 삭제 성공으로 알리지 않는다', () => {
		const localStorage = store();
		const c = clock({ localStorage });
		c.start();
		const done = required(c.finish());
		localStorage.removeItem = () => {};
		expect(c.remove(done.id)).toBe(false);
		expect(c.history()).toEqual([done]);
	});

	it('지정한 값만 저장하고 손상된 회차, 다른 덱을 가리키는 키, 모르는 필드를 거절한다', () => {
		const localStorage = store();
		const source = { ...scope, token: 'private' };
		const c = clock({ localStorage }, source, points.map((p) => ({ ...p, notes: 'private' })));
		c.receive(points[0]);
		c.start();
		c.tick(10);
		const done = required(c.finish());
		const [[key, text]] = localStorage.data;
		expect(key + text).not.toContain('private');
		expect(readRehearsal(text)).toEqual(done);
		expect(readRehearsal('{')).toBeNull();
		for (const change of [
			{ session: 'private' }, { editingMs: -1 }, { pausedMs: 0.1 }, { id: 'bad' },
			{ goals: [{ segmentId: 'other', ms: 1 }] },
			{ repeats: [{ first: 0, last: 2, target: 0, ms: 0 }] },
			{ repeats: [{ first: 0, last: 1, target: 0, ms: 1 }] },
			{ stops: [] },
			...[{ at: 1 }, { beat: 2 }, { progress: 2 }, { notes: '' }, { repeatMs: 10 }].map((bad) =>
				({ stops: [{ ...done.stops[0], ...bad }, ...done.stops.slice(1)] }))
		]) expect(readRehearsal(JSON.stringify({ ...done, ...change }))).toBeNull();
		localStorage.data.set(key, JSON.stringify({ ...done, deck: 'other' }));
		localStorage.data.set(key + '0', text);
		expect(c.history()).toEqual([]);
		expect(c.remove(done.id)).toBe(false);
	});
});
