import { describe, expect, it, vi } from 'vitest';
import type { DeckJson, JsonValue } from './format.wire.ts';
import { cellList, cellName, cellText, createDraftStore, sortLeftovers, type DraftBrowser, type KeptDraft } from './kept-drafts.client.ts';
import { lookOf } from './takes.client.ts';

const DAY = 86_400_000;
const deck: DeckJson = {
	v: 1, id: 'example', title: '덱 이름', theme: 'default', canvas: { w: 1280, h: 720 },
	segments: [{
		id: 'a', scene: 'scene', sceneVersion: 1, seed: 0, notes: '슬라이드 노트', beats: [{ at: 0.3 }, { at: 1, notes: '둘째' }],
		props: { title: '제목', items: [{ text: '하나' }, { text: '둘' }], width: 3 }
	}]
};
const cell = (at: string, segment: string | null = 'a') => ({ segment, at, label: '설명' });

/** 탭들이 함께 쓰는 저장 공간과 잠금. 쥔 잠금은 함수를 끝낼 때까지 다음 차례에 넘어가지 않는다 */
function browser() {
	const map = new Map<string, string>();
	const lines = new Map<string, Promise<unknown>>();
	const storage = {
		get length() { return map.size; }, key: (index: number) => [...map.keys()][index] ?? null,
		getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn((key: string, value: string) => { map.set(key, value); }),
		removeItem: (key: string) => { map.delete(key); }
	};
	const request = (name: string, { signal }: { signal: AbortSignal }, run: () => unknown) => {
		const turn = (lines.get(name) ?? Promise.resolve()).then(() => {
			if (signal.aborted) return Promise.reject(new Error('그만두었다'));
			return run();
		});
		lines.set(name, turn.catch(() => undefined));
		return turn;
	};
	return { map, storage, locks: { request } };
}
const settle = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); };

async function open(shared: DraftBrowser | null, tab: string, time = 1000) {
	const timers: (() => void)[] = [];
	const publish = vi.fn<(left: KeptDraft[]) => void>();
	const store = createDraftStore({ deck: 'example', tab, browser: shared, publish, now: () => time, after: (run) => timers.push(run) });
	await settle();
	return { store, publish, timers, left: () => publish.mock.lastCall?.[0].map(({ text }) => text) ?? [], tick: () => { for (const run of timers.splice(0)) run(); } };
}

describe('칸에 지금 적힌 글', () => {
	it.each([
		['/title', 'a', '제목'], ['/items/1/text', 'a', '둘'], ['/items/2/text', 'a', null], ['/width', 'a', null], ['notes', 'a', '슬라이드 노트'], ['source', 'a', ''],
		['notes@1', 'a', '둘째'], ['notes@0.3', 'a', ''], ['notes@0.5', 'a', null], ['title', null, '덱 이름'], ['/title', 'b', null]
	])('%s (%s)', (at, segment, text) => {
		expect(cellText(deck, { at, segment })).toBe(text);
	});
	it('목록 안의 칸은 몇째 항목인지 적는다', () => {
		expect(cellName(cell('/items/1/text'))).toBe('항목 2 · 설명');
		expect(cellName(cell('/title'))).toBe('설명');
		expect(cellName(cell('notes@0.3'))).toBe('설명');
	});
});

describe('남은 글을 지금 덱과 견주기', () => {
	const draft = (at: string, text: string, time = 10 * DAY, segment: string | null = 'a'): KeptDraft =>
		({ v: 1, key: at + text, segment, at, label: '설명', name: '1번', text, origin: '', time });
	it.each([
		['지금 값과 다르면 이어서 쓸 수 있다', draft('/title', '쓰던 제목'), 'open'],
		['구간이 지워졌으면 복사만 한다', draft('/title', '쓰던 제목', 10 * DAY, 'b'), 'gone'],
		['칸이 없어졌으면 복사만 한다', draft('/items/5/text', '쓰던 글'), 'gone'],
		['7일은 이어서 쓴다', draft('/title', '쓰던 제목', 3 * DAY), 'open'],
		['7일이 지나면 복사만 한다', draft('/title', '쓰던 제목', 3 * DAY - 1), 'old'],
		['오래된 데다 구간도 없으면 없어진 것을 알린다', draft('/title', '쓰던 제목', 0, 'b'), 'gone']
	])('%s', (_, one, state) => {
		expect(sortLeftovers([one], deck, 10 * DAY)).toEqual({ rows: [{ draft: one, state }], settled: [] });
	});
	it.each<[string, JsonValue, string, JsonValue, string]>([
		['목록이 그대로다', [{ t: 'ㄱ' }, { t: 'ㄴ' }], '/items/1/t', [{ t: 'ㄱ' }, { t: 'ㄴ' }], 'open'],
		['다른 항목을 고쳤다', [{ t: 'ㄱ' }, { t: 'ㄴ' }], '/items/1/t', [{ t: 'ㄷ' }, { t: 'ㄴ' }], 'open'],
		['뒤에 더했다', [{ t: 'ㄱ' }, { t: 'ㄴ' }], '/items/1/t', [{ t: 'ㄱ' }, { t: 'ㄴ' }, { t: 'ㄷ' }], 'open'],
		['쓰던 칸만 고쳤다', [{ t: 'ㄱ' }, { t: 'ㄴ' }], '/items/1/t', [{ t: 'ㄱ' }, { t: 'ㄷ' }], 'open'],
		['앞에 더해 밀렸다', [{ t: 'ㄱ' }, { t: 'ㄴ' }], '/items/1/t', [{ t: 'ㄷ' }, { t: 'ㄱ' }, { t: 'ㄴ' }], 'moved'],
		['앞의 것을 지워 당겨졌다', [{ t: 'ㄱ' }, { t: 'ㄴ' }, { t: 'ㄷ' }], '/items/1/t', [{ t: 'ㄴ' }, { t: 'ㄷ' }], 'moved'],
		['밀렸지만 그 칸의 값은 같다', [{ t: '', k: 'ㄱ' }, { t: '', k: 'ㄴ' }], '/items/1/t', [{ t: '', k: 'ㄷ' }, { t: '', k: 'ㄱ' }, { t: '', k: 'ㄴ' }], 'moved'],
		['그 항목과 다른 항목을 함께 고쳤다', [{ t: 'ㄱ' }, { t: 'ㄴ' }], '/items/1/t', [{ t: 'ㄷ' }, { t: 'ㄹ' }], 'moved'],
		['안쪽 목록의 그 칸만 고쳤다', [['ㄱ', 'ㄴ'], ['ㄷ']], '/items/0/1', [['ㄱ', 'ㅁ'], ['ㄷ']], 'open'],
		['안쪽 목록에서 밀렸다', [['ㄱ', 'ㄴ'], ['ㄷ']], '/items/0/1', [['ㅁ', 'ㄱ', 'ㄴ'], ['ㄷ']], 'moved'],
		['항목이 없어졌다', [{ t: 'ㄱ' }, { t: 'ㄴ' }], '/items/1/t', [{ t: 'ㄱ' }], 'gone']
	])('목록 안의 칸: %s', (_, before, at, after, state) => {
		const holding = (items: JsonValue) => ({ ...deck, segments: [{ ...deck.segments[0], props: { items } }] });
		const one = { ...draft(at, '쓰던 글'), list: cellList(holding(before), { segment: 'a', at }) };
		expect(sortLeftovers([one], holding(after), 10 * DAY).rows).toEqual([{ draft: one, state }]);
	});
	describe('버전이 둘인 구간', () => {
		const [segment] = deck.segments;
		/** 구간이 쓰는 버전의 제목과 남겨 둔 버전의 제목 */
		const holding = (use: string, title: string, other: string, kept: string): DeckJson => ({
			...deck, segments: [{
				...segment, props: { ...segment.props, title },
				takes: [{ id: use, name: use, use: true }, { ...lookOf(segment), id: other, name: other, props: { ...segment.props, title: kept } }]
			}]
		});
		const one = { ...draft('/title', '쓰던 제목'), take: 'big' };
		it.each<[string, DeckJson, string]>([
			['쓰던 버전을 지금도 쓴다', holding('big', '제목', 'a', '제목'), 'open'],
			['다른 버전으로 바꿨으면 값이 같아도 거기에 넣지 않는다', holding('a', '제목', 'big', '제목'), 'unused'],
			['쓰던 버전을 지웠으면 복사만 한다', holding('a', '제목', 'other', '제목'), 'gone'],
			['버전 목록이 없어졌으면 복사만 한다', deck, 'gone']
		])('%s', (_, now, state) => {
			expect(sortLeftovers([one], now, 10 * DAY)).toEqual({ rows: [{ draft: one, state }], settled: [] });
		});
		it('그 버전에 적힌 글만 이미 적힌 것으로 본다', () => {
			expect(sortLeftovers([one], holding('a', '쓰던 제목', 'big', '제목'), 10 * DAY).settled).toEqual([]);
			expect(sortLeftovers([one], holding('a', '제목', 'big', '쓰던 제목'), 10 * DAY).settled).toEqual([one]);
		});
		it('목록이 없는 구간은 구간의 id가 버전의 id다', () => {
			const plain = { ...draft('/title', '쓰던 제목'), take: 'a' };
			expect(sortLeftovers([plain], deck, 10 * DAY).rows).toEqual([{ draft: plain, state: 'open' }]);
		});
		it('두 버전의 같은 칸에 쓰던 글이 서로 덮지 않는다', async () => {
			const shared = browser();
			const first = await open(shared, 'one');
			first.store.keep({ ...cell('/title'), take: 'a' }, '1번', { text: '가', origin: '' });
			first.store.keep({ ...cell('/title'), take: 'big' }, '1번', { text: '나', origin: '' });
			first.tick();
			first.store.dispose();
			const second = await open(shared, 'two');
			expect(second.left().toSorted()).toEqual(['가', '나']);
		});
	});
	it('이미 덱에 적힌 글은 알리지 않고 지우게 한다', () => {
		const one = draft('/title', '제목');
		expect(sortLeftovers([one], deck, 10 * DAY)).toEqual({ rows: [], settled: [one] });
	});
});

describe('쓰던 글을 브라우저에 적어 두기', () => {
	const name = '1번 「제목」';
	it('몇 초에 한 번 마지막 글만 적고, 확정하면 곧바로 지운다', async () => {
		const shared = browser();
		const { store, timers, tick } = await open(shared, 'one');
		store.keep(cell('/title'), name, { text: '가', origin: '제목' });
		store.keep(cell('/title'), name, { text: '가나', origin: '제목' });
		expect([timers.length, shared.map.size]).toEqual([1, 0]);
		tick();
		expect([...shared.map.values()].map((value) => JSON.parse(value))).toEqual([
			{ v: 1, segment: 'a', at: '/title', label: '설명', name, text: '가나', origin: '제목', time: 1000 }
		]);
		store.keep(cell('/title'), name, null);
		expect(shared.map.size).toBe(0);
		// 모으는 동안 확정했으면 적지 않는다
		store.keep(cell('/title'), name, { text: '다', origin: '제목' });
		store.keep(cell('/title'), name, null);
		tick();
		expect(shared.map.size).toBe(0);
	});

	it('확정한 글은 저장될 때까지 두었다가 지운다. 그 전에 탭이 닫히면 남은 글이 된다', async () => {
		const shared = browser();
		const { store, tick } = await open(shared, 'one');
		store.keep(cell('/title'), name, { text: '가', origin: '제목' });
		tick();
		store.keep(cell('notes'), name, { text: '나', origin: '슬라이드 노트' });
		// 둘째 글은 모으는 동안 확정했다
		store.keep(cell('/title'), name, null, '가');
		store.keep(cell('notes'), name, null, '나');
		expect(shared.map.size).toBe(1);
		store.dispose();
		const two = await open(shared, 'two');
		expect(two.left().toSorted()).toEqual(['가', '나']);
	});

	it('확정한 글이 저장되면 지우고, 버렸거나 그 뒤에 다시 쓰는 글은 저장과 관계없다', async () => {
		const shared = browser();
		const { store, tick } = await open(shared, 'one');
		const texts = () => [...shared.map.values()].map((value) => JSON.parse(value).text);
		for (const at of ['/title', 'notes', 'source']) store.keep(cell(at), name, { text: at, origin: '' });
		tick();
		store.keep(cell('/title'), name, null, '/title');
		store.keep(cell('notes'), name, null, 'notes');
		// 칸의 글이 쓰던 것과 다르면 확정한 것이 아니라 버린 것이다
		store.keep(cell('source'), name, null, '바깥에서 바뀐 글');
		expect(texts()).toEqual(['/title', 'notes']);
		store.keep(cell('notes'), name, { text: '다시 쓰는 글', origin: 'notes' });
		store.saved();
		expect(texts()).toEqual(['notes']);
		tick();
		store.saved();
		expect(texts()).toEqual(['다시 쓰는 글']);
	});

	it('칸을 비운 것은 적어 두지 않는다', async () => {
		const shared = browser();
		const { store, tick } = await open(shared, 'one');
		store.keep(cell('/title'), name, { text: '가', origin: '제목' });
		tick();
		store.keep(cell('/title'), name, { text: '', origin: '제목' });
		tick();
		expect(shared.map.size).toBe(0);
	});

	it('탭이 닫힌 뒤에만 남은 글이 된다. 함께 연 다른 탭에서 쓰는 중인 글은 보이지 않는다', async () => {
		const shared = browser();
		const one = await open(shared, 'one');
		one.store.keep(cell('/title'), name, { text: '가', origin: '제목' });
		one.tick();
		const two = await open(shared, 'two');
		expect([one.left(), two.left()]).toEqual([[], []]);
		one.store.dispose();
		await settle();
		expect(two.left()).toEqual(['가']);
		// 버리면 저장 공간에서도 없어지고, 되돌리면 다시 보인다
		const [draft] = two.publish.mock.lastCall?.[0] ?? [];
		two.store.drop(draft);
		expect([two.left(), shared.map.size]).toEqual([[], 0]);
		two.store.restore(draft);
		expect(two.left()).toEqual(['가']);
	});

	it('닫을 때 아직 적지 않은 글을 마저 적는다. 두 탭이 같은 칸에 쓰던 글은 둘 다 남는다', async () => {
		const shared = browser();
		const one = await open(shared, 'one', 1);
		const two = await open(shared, 'two', 2);
		one.store.keep(cell('notes'), name, { text: '첫 탭', origin: '' });
		two.store.keep(cell('notes'), name, { text: '둘째 탭', origin: '' });
		one.store.dispose();
		two.store.dispose();
		const three = await open(shared, 'three', 3);
		expect(three.left()).toEqual(['둘째 탭', '첫 탭']);
	});

	it('다른 덱과 다른 작업 공간의 글, 읽을 수 없는 값은 보이지 않는다', async () => {
		const shared = browser();
		const value = JSON.stringify({ v: 1, segment: 'a', at: '/title', label: '제목', name, text: '가', origin: '', time: 1 });
		shared.map.set('deck-draft:/example/old/a//title', value);
		shared.map.set('deck-draft:/another/old/a//title', value);
		shared.map.set('deck-draft:lab/example/old/a//title', value);
		shared.map.set('deck-draft:/example/older/a//title', '{');
		shared.map.set('deck-draft:/example/newer/a//title', '{"v":2}');
		shared.map.set('deck-draft:/example/broken/a//title', value.replace('"time":1', '"time":1e20'));
		const { left } = await open(shared, 'one');
		expect(left()).toEqual(['가']);
	});

	it('다른 탭이 지우거나 적으면 다시 읽고, 다른 자리의 변경은 읽지 않는다', async () => {
		const shared = browser();
		const { store, publish } = await open(shared, 'one');
		publish.mockClear();
		store.changed('theme');
		expect(publish).not.toHaveBeenCalled();
		store.changed('deck-draft:/example/two/a//title');
		store.changed(null);
		expect(publish).toHaveBeenCalledTimes(2);
	});

	it('저장 공간이 가득 차거나 없어도 던지지 않는다', async () => {
		const shared = browser();
		shared.storage.setItem.mockImplementation(() => { throw new DOMException('가득 찼다', 'QuotaExceededError'); });
		for (const place of [shared, null]) {
			const { store, tick, left } = await open(place, 'one');
			store.keep(cell('/title'), name, { text: '가', origin: '제목' });
			tick();
			store.keep(cell('/title'), name, null);
			store.dispose();
			expect(left()).toEqual([]);
		}
	});
});
