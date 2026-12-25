/** 앞 모습을 남기는 일이 반영을 막거나 약속을 바꾸지 않는지와, 올린 뒤 같은 실험에서 이어 고치는 길을 실제 저장소에서 본다. */
import { describe, expect, it, vi } from 'vitest';
import { landBranch, landCommit, type LandPorts } from '../../src/slices/content-landing/index.server.ts';
import { deck, name, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';
import { liveDeck, names, parents, workDeck } from './land-takes-fixture.ts';

describe('막혔을 때', { timeout: 120_000 }, () => {
	const edited = async () => {
		const f = await openChanges();
		await f.edit({ [path]: format(deck(segment('a', '고침'), segment('b'), segment('c'))) });
		return { f, live: await f.tip(f.git), source: await f.tip() };
	};

	it('더한 앞 모습이 검사에 걸리면 합친 결과만 올리고 까닭을 알린다. 실험이 걸리면 라이브가 그대로다', async () => {
		const { f, live, source } = await edited();
		f.landing.ok = false;
		expect(await f.land()).toMatchObject({ status: 422, body: { code: 'validation', message: expect.stringContaining('읽지 못했다') } });
		expect(await f.tip(f.git)).toBe(live);
		expect(f.checked).toHaveLength(2);
		f.landing.ok = true;
		f.landing.refuses = (commit) => commit !== source;
		expect((await f.land()).body).toEqual({
			state: 'landed', head: source, unkept: [{ deck: 'book', message: expect.stringContaining('검사를 통과하지 못해') }]
		});
		expect(names(await liveDeck(f))).toEqual({});
	});

	it('게시 도중 끊긴 반영은 다음 쓰기가 같은 커밋으로 이어서 마치고, 버전은 한 번만 남는다', async () => {
		const { f, live, source } = await edited();
		f.landing.after = async () => { throw new Error('게시가 끊겼다'); };
		expect((await f.land()).status).toBe(503);
		f.landing.after = async () => {};
		const head = await f.tip(f.git);
		expect(await parents(f)).toEqual([live, source]);
		expect(await f.land()).toEqual({ status: 200, body: { state: 'unchanged', head } });
		// 복구할 때 새 커밋을 만들지 않고 끊긴 커밋을 다시 검사한다
		expect(f.checked).toEqual([head, head]);
		expect(names(await liveDeck(f))).toEqual({ a: ['버전 1', '버전 2*'] });
		expect(await f.git('status', '--porcelain')).toBe('');
	});

	it('검사하는 사이 라이브가 움직이면 새 커밋도 올리지 않는다', async () => {
		const { f } = await edited();
		f.landing.during = async () => {
			f.landing.during = async () => {};
			await f.commitLive({ 'notes.txt': '먼저 들어온 저장\n' });
		};
		expect((await f.land()).status).toBe(409);
		expect(await f.git('log', '-1', '--format=%s')).toBe('라이브 저장\n');
		expect(names(await liveDeck(f))).toEqual({});
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
	});

	it('고르는 일이 실패해도 반영은 전과 같이 끝나고, 동기화는 앞 모습을 묻지 않는다', async () => {
		const { f, live, source } = await edited();
		const ports: LandPorts<{ commit: string }> = {
			tx: {
				recover: async () => ({ head: live, paths: [], problem: null }), inspect: async () => ({ head: live, paths: [], problem: null }),
				apply: async ({ commit }) => ({ head: commit, paths: [], problem: null })
			},
			withCandidate: async (commit, use) => { await use({ commit }); return true; },
			publish: async (_, apply) => await apply() === true,
			keepLooks: vi.fn(async () => { throw new Error('견주지 못했다'); })
		};
		expect(await landCommit({ root: f.root, source }, ports)).toEqual({
			expected: live, head: source, source, commit: source, paths: [], problem: null
		});
		expect(ports.keepLooks).not.toHaveBeenCalled();
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		expect(await landBranch({ root: f.root, branch: name }, ports)).toMatchObject({
			head: source, problem: null, kept: [], unkept: [{ deck: null, message: expect.stringMatching(/니다\.$/) }]
		});
		report.mockRestore();
	});
});

describe('올린 뒤', { timeout: 120_000 }, () => {
	it('비교 화면의 승인도 남긴 것을 알리고, 실험에는 더 합칠 것이 없으며 덱의 이력에는 한 판으로 보인다', async () => {
		const f = await openChanges();
		await f.edit({ [path]: format(deck(segment('a', '고침'), segment('b'), segment('c'))) });
		const { tag } = await f.changes();
		const { status, body } = await f.post('land', tag);
		const head = await f.tip(f.git);
		expect({ status, body }).toEqual({ status: 200, body: { state: 'landed', commit: head, kept: [{ deck: 'book', segments: ['a'] }] } });
		expect(await f.changes()).toMatchObject({ decks: [], outside: [], blocks: [] });
		const history = await f.writes.decks(new Request('http://127.0.0.1:3679/history'), { id: 'book', history: true });
		const { versions } = await history.json();
		expect(versions[0]).toMatchObject({ commit: head, kind: 'merge', difference: { changed: ['a'] } });
	});

	it('따라잡지 않고 이어 고친 것은 떨어진 줄이면 합쳐지고, 맞닿은 줄이면 부딪힌다고 알린다', async () => {
		const f = await openChanges();
		const next = (title: string, more: object = {}) => format(deck(segment('a', title, more), segment('b'), segment('c')));
		await f.edit({ [path]: next('둘') });
		await f.land();
		await f.edit({ [path]: next('셋') });
		// 화면의 비교는 구간으로 가르므로 라이브에 버전이 더해진 구간을 양쪽에서 고친 것으로 본다
		const { blocks, tag } = await f.changes();
		expect(blocks).toEqual([{ code: 'both', message: expect.stringContaining('hub catchup') }]);
		expect((await f.post('land', tag)).status).toBe(409);
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		const after = await liveDeck(f);
		expect(names(after)).toEqual({ a: ['버전 1', '버전 2', '버전 3*'] });
		expect(after.segments[0]).toMatchObject({ props: { title: '셋' }, takes: [{ props: { title: 'a' } }, { props: { title: '둘' } }, {}] });
		await f.edit({ [path]: next('셋', { beats: [{ at: 0.5 }] }) });
		expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict', message: expect.stringContaining('hub catchup') } });
		expect(await liveDeck(f)).toEqual(after);
	});

	it('올린 뒤 바로 따라잡은 작업 사본에서는 부딪히지 않고 버전이 하나씩 늘어난다', async () => {
		const f = await openChanges();
		await f.edit({ [path]: format(deck(segment('a', '둘'), segment('b'), segment('c'))) });
		await f.land();
		expect(await f.command('catchup')).toMatchObject({ status: 200, body: { active: false } });
		expect(await f.tip()).toBe(await f.tip(f.git));
		const { segments: [a, ...rest], ...book } = await workDeck(f);
		await f.edit({ [path]: format({ ...book, segments: [{ ...a, props: { title: '셋' } }, ...rest] }) });
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		const after = await liveDeck(f);
		expect(names(after)).toEqual({ a: ['버전 1', '버전 2', '버전 3*'] });
		expect(after.segments[0].takes?.map((take) => (take.use ? '셋' : take.props.title))).toEqual(['a', '둘', '셋']);
	});
});
