/** 앞 모습을 남기는 일이 반영을 막거나 약속을 바꾸지 않는지와, 올린 뒤 같은 실험에서 이어 고치는 길을 실제 저장소에서 본다. */
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { landBranch, landCommit, type LandPorts } from '../../src/slices/content-landing/index.server.ts';
import { deck, name, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';
import { liveDeck, names, parents, standClock, workDeck } from './land-takes-fixture.ts';

standClock();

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
		f.landing.refuses = async (commit) => commit !== source;
		expect((await f.land()).body).toEqual({
			state: 'landed', head: source, unkept: [{ deck: 'book', message: expect.stringContaining('검사를 통과하지 못해') }]
		});
		expect(names(await liveDeck(f))).toEqual({});
	});

	it('앞 모습이 원인일 수 없는 실패는 한 번만 검사하고 바로 돌려준다', async () => {
		const { f, live } = await edited();
		f.landing.ok = false;
		f.landing.blames = [];
		expect(await f.land()).toMatchObject({ status: 422, body: { message: expect.stringContaining('[compile] card') } });
		// 앞 모습을 더하지 않은 덱이 걸린 것도 앞 모습 때문이 아니다
		f.landing.blames = ['article'];
		expect((await f.land()).status).toBe(422);
		expect(f.checked).toHaveLength(2);
		expect(await f.tip(f.git)).toBe(live);
	});

	it.each([
		{ blames: ['book'], kept: ['article'], checks: 2 },
		{ blames: ['book', 'elsewhere'], kept: ['article'], checks: 2 },
		{ blames: [null], kept: [], checks: 2 }
	] satisfies { blames: (string | null)[]; kept: string[]; checks: number }[])('걸린 까닭이 가리키는 덱에서만 앞 모습을 빼고, 어느 덱인지 모르면 모두 뺀다 ($blames)', async ({ blames, kept, checks }: { blames: (string | null)[]; kept: string[]; checks: number }) => {
		const f = await openChanges();
		const other = (title: string) => format({ ...deck(segment('z', title, { scene: 'quote' })), id: 'article' });
		await f.edit({ [path]: format(deck(segment('a', '고침'), segment('b'), segment('c'))), 'decks/article/deck.json': other('고침') });
		f.landing.blames = blames;
		f.landing.refuses = async (commit) => (await f.git('show', commit + ':' + path)).includes('takes');
		const { status, body } = await f.land();
		expect(status).toBe(200);
		expect(body.kept ?? []).toEqual(kept.map((id) => ({ deck: id, segments: ['z'] })));
		expect(body.unkept.map((row: { deck: string }) => row.deck)).toEqual(['article', 'book'].filter((id) => !kept.includes(id)));
		expect(f.checked).toHaveLength(checks);
		expect(await f.tip(f.git)).toBe(f.checked.at(-1));
		expect(names(await liveDeck(f))).toEqual({});
		expect((await f.git('show', 'HEAD:decks/article/deck.json')).includes('takes')).toBe(kept.length > 0);
	});

	it('더한 앞 모습을 검사한 세대가 그리지 못하면 덱에는 두고, 남긴 것에서 빼고 까닭을 알린다', async () => {
		const { f, live } = await edited();
		f.landing.failedPins = [{ name: 'title@' + live, message: '지금 허브에 없는 이름을 불렀다.\n12 │ const secret = 1;' }, { name: 'quote@' + live, message: '무관하다' }];
		expect((await f.land()).body).toEqual({
			state: 'landed', head: await f.tip(f.git),
			unkept: [{ deck: 'book', message: '앞 모습을 버전으로 더했지만 지금은 그릴 수 없습니다: 지금 허브에 없는 이름을 불렀다.' }]
		});
		expect(names(await liveDeck(f))).toEqual({ a: ['12/26 반영 전', '버전 1*'] });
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
		expect(names(await liveDeck(f))).toEqual({ a: ['12/26 반영 전', '버전 1*'] });
		expect(await f.git('status', '--porcelain')).toBe('');
	});

	it('검사하는 사이 라이브가 움직이면 그 위에 앞 모습을 다시 남긴 뒤 한 번만 반영한다', async () => {
		const { f } = await edited();
		f.landing.during = async () => {
			f.landing.during = async () => {};
			await f.commitLive({ 'notes.txt': '먼저 들어온 저장\n' });
		};
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		expect(await f.git('log', '-1', '--format=%s', 'HEAD^1')).toBe('라이브 저장\n');
		expect(await f.git('show', 'HEAD:notes.txt')).toBe('먼저 들어온 저장\n');
		expect(f.checked).toHaveLength(2);
		expect(f.checked[1]).toBe(await f.tip(f.git));
		expect(f.landing.published).toBe(1);
		expect(names(await liveDeck(f))).toEqual({ a: ['12/26 반영 전', '버전 1*'] });
	});

	it.each(['화면', '명령'])('%s 반영에서 병합이 던지면 경로 없이 원인을 한 번만 기록한다', async (from) => {
		const { f, live } = await edited();
		const { tag } = await f.changes();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const old = process.env.TMPDIR;
		try {
			vi.stubEnv('TMPDIR', join(f.root, '없는 폴더'));
			const response = from === '화면' ? await f.post('land', tag) : await f.land();
			expect(response.status).toBe(503);
			const kind = from === '화면' ? 'experiment' : 'land';
			expect(warn).toHaveBeenCalledOnce();
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed: ' + kind + ' · ENOENT'));
			expect(warn.mock.calls[0][0]).not.toContain(f.root);
		} finally {
			vi.stubEnv('TMPDIR', old);
			warn.mockRestore();
		}
		expect(await f.tip(f.git)).toBe(live);
	});

	it('화면 승인 검사 중 다른 덱을 두 번 저장하면 마지막 라이브에서 다시 합친다', async () => {
		const { f, source } = await edited();
		const seen = await f.changes();
		const article = 'decks/article/deck.json';
		f.landing.during = async () => {
			if (f.checked.length < 3) await f.commitLive({ [article]: format({ ...deck(segment('z')), id: 'article', title: '글' + f.checked.length }) });
		};
		expect((await f.post('land', seen.tag)).status).toBe(200);
		expect(f.checked).toHaveLength(3);
		expect(await f.tip(f.git)).toBe(f.checked.at(-1));
		expect(await f.git('show', 'HEAD:' + article)).toContain('글2');
		expect(await f.git('show', 'HEAD:' + path)).toContain('고침');
		expect((await parents(f))[1]).toBe(source);
		expect(f.landing.published).toBe(1);
	});

	it('화면 승인 검사 중 같은 슬라이드를 고치면 겹친 편집으로 거절한다', async () => {
		const { f } = await edited();
		const seen = await f.changes();
		f.landing.during = () => f.commitLive({ [path]: format(deck(segment('a', '라이브'), segment('b'), segment('c'))) });
		expect((await f.post('land', seen.tag)).status).toBe(409);
		expect(await f.git('show', 'HEAD:' + path)).toContain('라이브');
		expect(f.landing.published).toBe(0);
	});

	it.each(['커밋', '파일', '편집권'])('화면 승인 검사 중 실험의 %s 변경은 라이브 이동과 함께 일어나도 412다', async (what) => {
		const { f } = await edited();
		const seen = await f.changes();
		f.landing.during = async () => {
			await f.commitLive({ 'memo.txt': '검사 중 저장' });
			if (what === '커밋') await f.edit({ 'work.txt': '추가' });
			if (what === '파일') await f.put(f.work, { 'work.txt': '수정' });
			if (what === '편집권') expect((await f.post('take', (await f.changes()).tag)).status).toBe(200);
		};
		expect((await f.post('land', seen.tag)).status).toBe(412);
		expect(f.landing.published).toBe(0);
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
		expect(names(after)).toEqual({ a: ['12/26 반영 전', '12/26 반영 전 (2)', '버전 1*'] });
		expect(after.segments[0]).toMatchObject({ props: { title: '셋' }, takes: [{ props: { title: 'a' } }, { props: { title: '둘' } }, {}] });
		await f.edit({ [path]: next('셋', { beats: [{ at: 0.5 }] }) });
		expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict', message: expect.stringContaining('hub catchup') } });
		expect(await liveDeck(f)).toEqual(after);
	});

	it('올린 뒤 바로 따라잡은 작업 사본에서는 부딪히지 않고 버전이 하나씩 늘어나며, 쓰는 버전의 이름은 그대로다', async () => {
		const f = await openChanges();
		await f.edit({ [path]: format(deck(segment('a', '둘'), segment('b'), segment('c'))) });
		await f.land();
		expect(await f.command('catchup')).toMatchObject({ status: 200, body: { active: false } });
		expect(await f.tip()).toBe(await f.tip(f.git));
		const { segments: [a, ...rest], ...book } = await workDeck(f);
		await f.edit({ [path]: format({ ...book, segments: [{ ...a, props: { title: '셋' } }, ...rest] }) });
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		const after = await liveDeck(f);
		expect(names(after)).toEqual({ a: ['12/26 반영 전', '12/26 반영 전 (2)', '버전 1*'] });
		expect(after.segments[0].takes?.map((take) => (take.use ? '셋' : take.props.title))).toEqual(['a', '둘', '셋']);
	});
});
