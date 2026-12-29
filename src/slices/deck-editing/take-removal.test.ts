/** 고른 버전을 삭제하면 달라지는 것의 셈을 본다. 덱을 실제로 고치는 규칙은 takes.test.ts가 본다. */
import { describe, expect, it, vi } from 'vitest';
import type { DeckJson, SegmentJson, TakeJson } from './format.wire.ts';
import type { PreviewGenerationJson } from './preview.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { numbers, pairNames, planRemoval, removeAll } from './take-removal.client.ts';

const take = (id: string, more: Partial<Extract<TakeJson, { use?: never }>> = {}): TakeJson =>
	({ id, name: '이름 ' + id, scene: 'title', sceneVersion: 1, seed: 1, props: {}, beats: [], ...more });
const row = (id: string, used: string, pair: string | undefined, ...others: TakeJson[]): SegmentJson => ({
	id, scene: 'title', sceneVersion: 1, seed: 1, props: {}, beats: [], takes: [{ id: used, name: '이름 ' + used, use: true, ...(pair !== undefined && { pair }) }, ...others]
});
const deck = (...segments: SegmentJson[]): DeckJson =>
	({ v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const generation: PreviewGenerationJson = {
	id: 'g', player: '', scenes: { title: { js: '', css: [] } }, themes: {}, sceneMetas: { scenes: [{
		id: 'title', name: '제목', kind: 'slide', version: 1, fields: { title: { kind: 'text', label: '제목', description: null } },
		anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null
	}] }
};
const at = (...rows: [string, string][]) => rows.map(([segment, take]) => ({ segment, take }));
const plan = (segments: SegmentJson[], gone: [string, string][], next: [string, string][] = []) =>
	planRemoval({ deck: deck(...segments), generation }, { gone: at(...gone), next: at(...next) });

const three = row('a', 'a1', undefined, take('a2'), take('a3'));
const two = row('b', 'b1', undefined, take('b2'));

describe('삭제하려고 골라 둔 버전', () => {
	it('쓰지 않는 버전만 고르면 바뀌는 것이 없고, 하나만 남는 슬라이드를 센다', () => {
		const done = plan([three, two], [['a', 'a2'], ['b', 'b2']]);
		expect(done).toMatchObject({ gone: at(['a', 'a2'], ['b', 'b2']), next: [], alone: 1 });
		expect(done.rows.get('a')).toEqual({ gone: ['a2'], next: null, open: false, left: ['a1', 'a3'], with: [], split: [] });
	});

	it('쓰는 버전을 고르면 하나만 남을 때는 그것을 쓰고, 여럿이 남으면 정할 때까지 열어 둔다', () => {
		expect(plan([two], [['b', 'b1']])).toMatchObject({ next: at(['b', 'b2']), alone: 1 });
		const open = plan([three], [['a', 'a1']]);
		expect(open.rows.get('a')).toMatchObject({ next: null, open: true });
		const chosen = plan([three], [['a', 'a1']], [['a', 'a3']]);
		expect(chosen).toMatchObject({ next: at(['a', 'a3']), alone: 0 });
		expect(chosen.rows.get('a')).toMatchObject({ next: 'a3', open: false });
		// 대신 쓰기로 한 것까지 고르면 남은 하나를 쓴다
		expect(plan([three], [['a', 'a1'], ['a', 'a3']], [['a', 'a3']])).toMatchObject({ next: at(['a', 'a2']) });
		// 쓰는 버전을 고르지 않았으면 정해 둔 것은 쓰지 않는다
		expect(plan([three], [['a', 'a2']], [['a', 'a3']]).next).toEqual([]);
	});

	it('그릴 수 없는 버전으로는 바꾸지 않는다', () => {
		const lost = row('a', 'a1', undefined, take('a2', { scene: 'none' }));
		expect(plan([lost], [['a', 'a1']]).rows.get('a')).toMatchObject({ next: null, open: true });
		expect(plan([row('a', 'a1', undefined, take('a2', { scene: 'none' }), take('a3'))], [['a', 'a1']]).next).toEqual(at(['a', 'a3']));
	});

	it('장면 판이 지금보다 새것인 버전으로도 바꾸지 않고, 함께 삭제할 짝은 그릴 수 없어도 막지 않는다', () => {
		expect(plan([row('a', 'a1', undefined, take('a2', { sceneVersion: 2 }))], [['a', 'a1']]).rows.get('a')).toMatchObject({ next: null, open: true, left: [] });
		const first = row('a', 'a1', undefined, take('a2', { pair: 'p' }));
		const second = row('b', 'b1', undefined, take('b2', { pair: 'p', scene: 'none' }), take('b3'));
		expect(plan([first, second], [['a', 'a1']]).rows.get('a')).toMatchObject({ open: true });
		expect(plan([first, second], [['a', 'a1'], ['b', 'b2']])).toMatchObject({ next: at(['a', 'a2']) });
	});

	it('없어진 버전은 빼고, 모두 고른 셈이 된 슬라이드에서는 쓰는 버전을 남긴다', () => {
		expect(plan([two], [['b', 'b1'], ['b', 'b2'], ['b', 'none'], ['none', 'b1']]).gone).toEqual(at(['b', 'b2']));
	});

	it('대신 쓸 버전의 짝도 함께 바뀌고, 고르지 않은 짝은 짝이 풀리는 것으로 알린다', () => {
		const first = row('a', 'a1', 'p1', take('a2', { pair: 'p2' }));
		const second = row('b', 'b1', 'p1', take('b2', { pair: 'p2' }));
		const done = plan([first, second], [['a', 'a1']]);
		expect(done.rows.get('a')).toMatchObject({ next: 'a2', with: [2], split: [{ segment: 'b', take: 'b1', number: 2, name: '이름 b1', stays: false, lone: true }] });
		// 고르지 않은 슬라이드도 쓰는 버전이 바뀌면 알린다
		expect(done.rows.get('b')).toMatchObject({ gone: [], next: 'b2', with: [1] });
		const both = plan([first, second], [['a', 'a1'], ['b', 'b1']]);
		expect(both.rows.get('a')?.split).toEqual([]);
		expect(both).toMatchObject({ next: at(['a', 'a2'], ['b', 'b2']), alone: 2 });
	});

	it('셋이 한 짝이면 하나를 삭제해도 남은 둘은 계속 짝이다', () => {
		const three = ['a', 'b', 'c'].map((id) => row(id, id + '1', undefined, take(id + '2', { pair: 'p' }), take(id + '3')));
		const lone = (...gone: [string, string][]) => plan(three, gone).rows.get('a')?.split.map(({ take, lone }) => [take, lone]);
		expect(lone(['a', 'a2'])).toEqual([['b2', false], ['c2', false]]);
		expect(lone(['a', 'a2'], ['b', 'b2'])).toEqual([['c2', true]]);
	});

	it('슬라이드에 남길 버전은 짝이어도 함께 고를 수 없다', () => {
		const stays = (segments: SegmentJson[], gone: [string, string][], next?: [string, string][]) =>
			plan(segments, gone, next).rows.get('a')?.split.map(({ take, stays }) => [take, stays]);
		const first = row('a', 'a1', 'p1', take('a2', { pair: 'p2' }), take('a3'));
		// b1을 이미 골라 b2 하나만 남는다
		expect(stays([first, row('b', 'b1', undefined, take('b2', { pair: 'p2' }))], [['a', 'a2'], ['b', 'b1']])).toEqual([['b2', true]]);
		// 대신 쓰기로 한 버전이다
		const second = row('b', 'b1', undefined, take('b2', { pair: 'p2' }), take('b3'));
		expect(stays([first, second], [['a', 'a2'], ['b', 'b1']], [['b', 'b2']])).toEqual([['b2', true]]);
		expect(stays([first, second], [['a', 'a2']])).toEqual([['b2', false]]);
		// 둘 다 짝이면 쓰지 않는 것만 고를 수 있다
		expect(stays([first, row('b', 'b1', 'p1', take('b2', { pair: 'p2' }))], [['a', 'a1'], ['a', 'a2']])).toEqual([['b2', false], ['b1', true]]);
	});
});

describe('한 번에 삭제하기', () => {
	/** 누른 뒤에 장면의 커밋을 묻는 동안 덱이 later가 된다 */
	function press(before: SegmentJson[], later: SegmentJson[], gone: [string, string][], next: [string, string][] = []) {
		const viewOf = (segments: SegmentJson[]): EditorView => ({
			deck: deck(...segments), chosen: [], segment: null, target: null, warnings: [], preview: null, writable: true, peek: null, readOnly: false,
			savedTag: null, revision: 1, acts: 1, library: 0, previews: {}, generation
		});
		const said: unknown[] = [];
		const actions: EditorPart['actions'] = {
			commit: (op) => { said.push(op); return true; }, select: vi.fn(), choose: vi.fn(), current: () => viewOf(later), cancel: vi.fn(), notify: vi.fn(),
			preview: () => false, freshId: () => 'new', media: async () => ({ ok: false, message: '매체 없음' }), draft: () => () => undefined, lost: vi.fn(),
			saved: async () => true, presentCopy: vi.fn(), withCommit: (run) => { run(); }, transfer: vi.fn(), stands: vi.fn(), takeBack: vi.fn(), forget: vi.fn(), unsent: () => false
		};
		removeAll({ view: viewOf(before), actions }, { gone: at(...gone), next: at(...next) }, { done: (op) => said.push(op === said.at(-1) ? 'done' : op), stale: () => said.push('stale') });
		return said;
	}

	it('연산 하나로 삭제하고, 대신 쓸 버전과 짝을 그릴 장면을 함께 보내고, 되돌릴 그 연산을 알린다', () => {
		expect(press([three, two], [three, two], [['a', 'a1'], ['b', 'b2']], [['a', 'a2']])).toEqual([
			{ kind: 'removeTake', gone: at(['a', 'a1'], ['b', 'b2']), next: at(['a', 'a2']), drawn: { title: 'title' }, commit: null }, 'done'
		]);
	});

	it('그사이 짝이 생겨 보이지 않던 슬라이드까지 바뀌게 되면 삭제하지 않는다', () => {
		const paired = [row('a', 'a1', undefined, take('a2', { pair: 'p' })), row('b', 'b1', undefined, take('b2', { pair: 'p' }))];
		expect(press([paired[0], two], paired, [['a', 'a1']], [['a', 'a2']])).toEqual(['stale']);
		expect(press([three], [row('a', 'a2', undefined, take('a1'), take('a3'))], [['a', 'a2']])).toEqual(['stale']);
	});

	it('그사이 삭제할 버전의 글이나 노트를 고쳤으면 삭제하지 않고, 다른 슬라이드만 고쳤으면 삭제한다', () => {
		const written = (notes: string) => row('a', 'a1', undefined, take('a2', { notes }), take('a3'));
		expect(press([written('앞'), two], [written('뒤'), two], [['a', 'a1'], ['a', 'a2']], [['a', 'a3']])).toEqual(['stale']);
		expect(press([three, two], [{ ...three, props: { title: '고친 글' } }, two], [['a', 'a1']], [['a', 'a3']])).toEqual(['stale']);
		expect(press([three, two], [three, { ...two, notes: '고친 노트' }], [['a', 'a1']], [['a', 'a3']]).at(-1)).toBe('done');
	});

	it('짝이 풀리기만 하는 슬라이드는 그사이 다른 버전을 써도, 생기는 일이 보인 것과 같으므로 삭제한다', () => {
		const mine = row('a', 'a1', 'p', take('a2'));
		const before = [mine, row('b', 'b1', 'p', take('b2'))];
		const later = [mine, row('b', 'b2', undefined, take('b1', { pair: 'p' }))];
		const split = (segments: SegmentJson[]) => plan(segments, [['a', 'a1']], [['a', 'a2']]).rows.get('a')?.split;
		expect(split(before)).toEqual([{ segment: 'b', take: 'b1', number: 2, name: '이름 b1', stays: false, lone: true }]);
		expect(split(later)).toEqual(split(before));
		expect(plan(later, [['a', 'a1']], [['a', 'a2']]).rows.has('b')).toBe(false);
		expect(press(before, later, [['a', 'a1']], [['a', 'a2']]).at(-1)).toBe('done');
	});
});

it('슬라이드 번호는 차례로 적고 이어진 것끼리 묶는다', () => {
	expect(numbers([24, 5, 21, 23, 22, 21])).toBe('5번, 21~24번');
	expect(numbers([])).toBe('');
	const split = (number: number, name: string) => ({ segment: 's' + number, take: 't', number, name, stays: false, lone: true });
	expect(pairNames([split(4, '나'), split(6, '가'), split(5, '나')])).toBe('4~5번의 「나」, 6번의 「가」');
});
