/**
 * 묶은 장면이 실패하는 까닭을 가린다. 세대에는 장면의 잘못만 남는다. 기기의 사정이나 알 수 없는 까닭으로 한 번 실패한 것을 적으면,
 * 같은 입력은 같은 세대라 성한 장면이 다시 지어지지 않는다. 방해는 묶는 함수와 평가하는 함수에만 넣는다.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { build as viteBuild } from 'vite';
import type { evaluateSceneMetas } from '../../src/slices/stage-build/scene-meta.server.ts';
import { deckJson } from '../helpers/decks.ts';
import { built, pinnedRepo, sceneSvelte, sceneTs, segment, type PinnedRepo } from '../helpers/pinned.ts';

const { calls, real } = vi.hoisted(() => ({
	calls: { build: vi.fn<typeof viteBuild>(), evaluate: vi.fn<typeof evaluateSceneMetas>() },
	real: {} as { build?: typeof viteBuild; evaluate?: typeof evaluateSceneMetas }
}));
vi.mock('vite', async (original) => {
	const vite = await original<typeof import('vite')>();
	real.build = vite.build;
	// 굽기 코드의 서명도 묶어서 얻는다. 배포본에는 그 값이 들어 있으므로 여기서도 방해하지 않고 세지 않는다
	const build: typeof viteBuild = (config) =>
		(typeof config?.build?.rolldownOptions?.input === 'string' ? vite.build(config) : calls.build(config));
	return { ...vite, build };
});
vi.mock('../../src/slices/stage-build/scene-meta.server.ts', async (original) => {
	const meta = await original<typeof import('../../src/slices/stage-build/scene-meta.server.ts')>();
	real.evaluate = meta.evaluateSceneMetas;
	return { ...meta, evaluateSceneMetas: calls.evaluate };
});

type Pack = Parameters<typeof viteBuild>[0];
const pack = (config: Pack) => {
	if (!real.build) throw new Error('vite 를 아직 불러오지 않았다');
	return real.build(config);
};
const evaluate: typeof evaluateSceneMetas = (...args) => {
	if (!real.evaluate) throw new Error('평가하는 함수를 아직 불러오지 않았다');
	return real.evaluate(...args);
};
/** 묶는 장면들. 플레이어는 뺀다 */
const packedScenes = (config: Pack): string[] =>
	Object.keys(config?.build?.rolldownOptions?.input ?? {}).filter((name) => name !== '_player');
const RUST = 'Could not load /src/a.js: Too many open files (os error 24)';
const NODE = Object.assign(new Error("EMFILE: too many open files, open '/src/a.js'"), { code: 'EMFILE' });

beforeEach(() => {
	calls.build.mockReset().mockImplementation(pack);
	calls.evaluate.mockReset().mockImplementation(evaluate);
});

const files = (id: string, label: string, script = ''): Record<string, string> => ({
	[`scenes/${id}/scene.ts`]: sceneTs(id), [`scenes/${id}/Scene.svelte`]: sceneSvelte(label, script)
});
const talk = (...names: string[]): string =>
	deckJson({ id: 'talk', title: '시험 덱', segments: names.map((scene, i) => segment(`s${i}`, { scene })) });
let caches = 0;
/** 빈 캐시에서 짓는다. 앞 시험의 세대를 다시 쓰지 않는다 */
const fresh = (repo: PinnedRepo) => ({ cacheDir: join(repo.dir, `cache-${++caches}`) });
const generations = (cache: { cacheDir: string }) => readdir(join(cache.cacheDir, 'generations')).catch(() => []);

describe('장면의 잘못이 아닌 실패', () => {
	let repo: PinnedRepo;
	let one = '';
	let two = '';
	beforeAll(async () => {
		repo = await pinnedRepo();
		const at = await repo.commit({ ...files('edited', '고치기 전'), ...files('gone', '지운 장면') });
		[one, two] = [`edited@${at}`, `gone@${at}`];
		await repo.put({ ...files('edited', '고친 뒤'), 'scenes/gone': null, 'decks/talk/deck.json': talk('edited', one, two) });
	});
	afterAll(() => repo?.cleanup());

	const whole = async (cache: { cacheDir: string }): Promise<void> => {
		const { manifest } = built(await repo.build(cache));
		expect(manifest.failedPins).toBeUndefined();
		expect(Object.keys(manifest.scenes)).toEqual(['edited', one, two]);
	};

	it.each([['Node', NODE], ['Rolldown', new Error(RUST)]])('첫 묶기만 열린 파일 수로 실패하면 다시 묶어 모두 싣는다(%s 의 글)', async (_, error) => {
		calls.build.mockRejectedValueOnce(error);
		await whole(fresh(repo));
		// 세대와 메타를 한 번씩 묶고, 실패한 하나만 더 묶는다
		expect(calls.build).toHaveBeenCalledTimes(3);
	}, 60_000);

	it('메타 묶음만 실패해도 같다', async () => {
		calls.build.mockImplementationOnce(pack).mockRejectedValueOnce(new Error(RUST));
		await whole(fresh(repo));
	}, 60_000);

	it('늘 실패하면 빌드를 거절하고 세대를 남기지 않는다. 기기가 나아지면 같은 입력으로 모두 짓는다', async () => {
		const cache = fresh(repo);
		calls.build.mockRejectedValue(new Error(RUST));
		const reply = await repo.build(cache);
		expect(reply).toMatchObject({ ok: false, interrupted: 'resources' });
		expect(reply.ok ? [] : reply.errors.map(({ message }) => message)).toEqual([expect.stringContaining('os error 24')]);
		expect(calls.build).toHaveBeenCalledTimes(2);
		expect(await generations(cache)).toEqual([]);
		calls.build.mockReset().mockImplementation(pack);
		await whole(cache);
	}, 60_000);

	it('따로 묶어 확인하는 동안의 실패도 장면의 잘못으로 적지 않는다', async () => {
		const cache = fresh(repo);
		calls.build.mockRejectedValueOnce(new Error('까닭을 모르는 실패')).mockRejectedValue(new Error(RUST));
		expect((await repo.build(cache)).ok).toBe(false);
		expect(await generations(cache)).toEqual([]);
	}, 60_000);

	it('까닭을 모르는 실패라도 따로는 모두 묶이면 전부를 다시 묶어 본다', async () => {
		calls.build.mockRejectedValueOnce(new Error('까닭을 모르는 실패'));
		await whole(fresh(repo));
	}, 60_000);

	it('따로는 묶여도 함께는 늘 묶이지 않으면 묶은 장면을 모두 빼고 까닭을 적는다', async () => {
		calls.build.mockImplementation((config) => {
			if (packedScenes(config).filter((name) => name.includes('@')).length > 1) throw new Error('함께 묶을 수 없다');
			return pack(config);
		});
		const { manifest } = built(await repo.build(fresh(repo)));
		expect(Object.keys(manifest.scenes)).toEqual(['edited']);
		expect(manifest.failedPins).toEqual([one, two].map((name) => ({ name, message: '함께 묶을 수 없다' })));
	}, 60_000);

	/** 한 장면의 평가를 끝나지 않은 것으로 바꾼다 */
	const stuck = (scene: string, cause: 'timeout' | 'process'): typeof evaluateSceneMetas => async (dir, ids, timeoutMs) => {
		const { metas } = await evaluate(dir, ids, timeoutMs);
		metas.delete(scene);
		return { ok: false, metas, failures: [{ scene, detail: '평가가 끝나지 않았다', cause }] };
	};

	it.each(['timeout', 'process'] as const)('현재 장면 하나에서만 %s가 반복되면 장면 이름과 함께 거절한다', async (cause) => {
		calls.evaluate.mockImplementation((dir, ids, ms) => (ids.includes('edited') ? stuck('edited', cause) : evaluate)(dir, ids, ms));
		expect(await repo.build(fresh(repo))).toMatchObject({ ok: false, errors: [{ rule: 'scene-definition', scene: 'edited' }] });
		expect(calls.evaluate.mock.calls.map(([, ids]) => ids)).toEqual([['edited', one, two], ['edited'], []]);
	}, 60_000);

	it.each(['timeout', 'process'] as const)('현재 장면 메타의 %s 중단이 빈 평가에서도 나면 장면 오류로 남기지 않는다', async (cause) => {
		calls.evaluate.mockImplementation((dir, ids, ms) =>
			(ids.length ? stuck('edited', cause)(dir, ids, ms) : Promise.resolve({ ok: false, failures: [], metas: new Map() })));
		const cache = fresh(repo);
		expect(await repo.build(cache)).toMatchObject({ ok: false, interrupted: cause });
		expect(await generations(cache)).toEqual([]);
	}, 60_000);

	it.each(['timeout', 'process'] as const)('첫 평가만 끝나지 않으면(%s) 그 장면만 다시 평가해 모두 싣는다', async (cause) => {
		calls.evaluate.mockImplementationOnce(stuck(two, cause));
		await whole(fresh(repo));
		expect(calls.evaluate.mock.calls.map(([, ids]) => ids)).toEqual([['edited', one, two], [two]]);
	}, 60_000);

	it.each(['timeout', 'process'] as const)('혼자서도 다시 끝나지 않는데(%s) 평가하는 프로세스가 성하면 그 장면의 잘못이다', async (cause) => {
		calls.evaluate.mockImplementation((dir, ids, ms) => (ids.includes(two) ? stuck(two, cause) : evaluate)(dir, ids, ms));
		const { manifest } = built(await repo.build(fresh(repo)));
		expect(manifest.failedPins).toEqual([{ name: two, message: expect.stringContaining('평가가 끝나지 않았다') as string }]);
		expect(Object.keys(manifest.scenes)).toEqual(['edited', one]);
	}, 60_000);

	it('평가하는 프로세스가 돌지 않으면 어느 장면의 잘못으로도 적지 않고 빌드를 거절한다', async () => {
		const cache = fresh(repo);
		calls.evaluate.mockImplementation((dir, ids, ms) =>
			(ids.includes(two) ? stuck(two, 'process')(dir, ids, ms) : Promise.resolve({ ok: false, failures: [], metas: new Map() })));
		expect(await repo.build(cache)).toMatchObject({ ok: false, interrupted: 'process' });
		expect(await generations(cache)).toEqual([]);
	}, 60_000);
});

it('선언을 읽다 프로세스를 죽이는 묶은 장면은 그것만 빼고, 뒤에 선 장면까지 짓는다', async ({ onTestFinished }) => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const at = await repo.commit({
		...files('dying', '죽는 장면'), 'scenes/dying/scene.ts': sceneTs('dying', 'process.abort();'), ...files('later', '고치기 전')
	});
	// 지금 장면이 하나도 없어도 가린다
	await repo.put({ 'scenes/dying': null, 'scenes/later': null, 'decks/talk/deck.json': talk(`dying@${at}`, `later@${at}`) });
	const { manifest } = built(await repo.build());
	expect(manifest.failedPins).toEqual([{ name: `dying@${at}`, message: expect.stringContaining('평가가 끝나지 않았다') as string }]);
	expect(Object.keys(manifest.scenes)).toEqual([`later@${at}`]);
	expect(built(await repo.build()).manifest).toEqual(manifest);
}, 60_000);

describe('깨진 묶은 장면이 여럿 가운데 있을 때', () => {
	const COUNT = 28;
	const ids = Array.from({ length: COUNT }, (_, i) => `s${String(i + 1).padStart(2, '0')}`);
	let repo: PinnedRepo;
	let at = '';
	const names = () => ids.map((id) => `${id}@${at}`);
	beforeAll(async () => {
		repo = await pinnedRepo();
	});
	afterAll(() => repo?.cleanup());

	/** 몇 장면만 깨뜨린 커밋을 만들고, 그 커밋의 장면 모두를 쓰는 덱으로 짓는다 */
	const build = async (broken: Record<string, string>, more: Record<string, string> = {}) => {
		at = await repo.commit({
			...Object.assign({}, ...ids.map((id) => files(id, `장면 ${id}`, broken[id]))), ...more, 'decks/talk/deck.json': talk()
		});
		await repo.put({
			...Object.fromEntries(ids.map((id) => [`scenes/${id}`, null])), 'scenes/now/scene.ts': sceneTs('now'),
			'scenes/now/Scene.svelte': sceneSvelte('지금 장면'), 'decks/talk/deck.json': talk('now', ...names())
		});
		const cache = fresh(repo);
		const { manifest } = built(await repo.build(cache));
		const failed = manifest.failedPins?.map(({ name }) => name) ?? [];
		expect(Object.keys(manifest.scenes)).toEqual(['now', ...names().filter((name) => !failed.includes(name))]);
		const packs = calls.build.mock.calls.length;
		return { manifest, packs, again: async () => built(await repo.build(cache)).manifest };
	};
	const lost = "import { label } from './nowhere.ts';";

	it('오류가 가리킨 장면만 따로 확인하고 뺀다. 다시 지어도 같은 세대다', async () => {
		const { manifest, packs, again } = await build({ s17: lost });
		expect(manifest.failedPins).toEqual([{ name: `s17@${at}`, message: expect.stringContaining('nowhere') as string }]);
		// 성할 때는 세대와 메타를 한 번씩, 두 번 묶는다
		expect(packs).toBe(4);
		expect(await again()).toEqual(manifest);
		expect(calls.build).toHaveBeenCalledTimes(packs);
	}, 120_000);

	it('오류가 장면을 가리키지 않으면 반씩 나눠 찾는다', async () => {
		const { manifest, packs } = await build({ s17: "import { broken } from '../_shared/broken.ts';" }, { 'scenes/_shared/broken.ts': 'export const = 1;\n' });
		expect(manifest.failedPins).toEqual([{ name: `s17@${at}`, message: expect.stringContaining('broken.ts') as string }]);
		expect(packs).toBeLessThanOrEqual(2 + 2 + 2 * Math.ceil(Math.log2(COUNT)));
	}, 120_000);

	it('여럿이 깨졌으면 모두 찾아 저마다의 까닭을 적는다', async () => {
		const { manifest, packs } = await build({ s03: lost, s17: "import { gone } from './gone.ts';", s28: lost });
		expect(manifest.failedPins).toEqual([['s03', 'nowhere'], ['s17', 'gone.ts'], ['s28', 'nowhere']].map(([id, why]) => ({
			name: `${id}@${at}`, message: expect.stringContaining(why) as string
		})));
		expect(packs).toBeLessThan(COUNT / 2);
	}, 120_000);
});
