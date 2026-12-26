// 장면 메타의 평가. 빌더가 묶은 모듈을 별도 Node 프로세스에서 불러 장면마다 메타를 얻는 자리만 본다.
// 묶음은 손으로 쓴 모듈로 대신한다. 실제 scene.ts 를 묶어 평가하는 길은 build-generation·build-rejections 시험이 본다.
import { existsSync } from 'node:fs';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { evaluateSceneMetas } from '../../src/slices/stage-build/scene-meta.server.ts';
import { tempDir } from '../helpers/build.ts';

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

const meta = (id: string): Record<string, unknown> => ({
	id,
	version: 1,
	name: id,
	kind: 'slide',
	fields: { title: { kind: 'text', label: '제목', description: null } },
	anchors: [],
	beats: null,
	beatDur: 800,
	continuable: false,
	variantOf: null
});

const good = (id: string): string => `export default ${JSON.stringify(meta(id))};\n`;

/** 장면 id 마다 모듈 하나를 둔 묶음 폴더를 만들고 평가한다 */
const evaluate = async (modules: Record<string, string>, timeoutMs = 20_000) => {
	const tmp = await tempDir('ph-meta-');
	cleanups.push(tmp.cleanup);
	const dir = join(tmp.dir, 'meta');
	await mkdir(dir, { recursive: true });
	for (const [id, code] of Object.entries(modules)) await writeFile(join(dir, `${id}.mjs`), code);
	const result = await evaluateSceneMetas(dir, Object.keys(modules), timeoutMs);
	return { result, dir };
};

const failures = (result: Awaited<ReturnType<typeof evaluateSceneMetas>>): [string, string][] =>
	result.ok ? [] : result.failures.map((failure) => [failure.scene, failure.detail]);

describe('evaluateSceneMetas', () => {
	it('장면마다 모듈의 default 를 메타로 읽는다', async () => {
		const { result } = await evaluate({ title: good('title'), 'board--wide': good('board--wide') });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect([...result.metas.keys()]).toEqual(['title', 'board--wide']);
		expect(result.metas.get('title')).toEqual(meta('title'));
	});

	it('표준 출력과 표준 오류에 무엇을 써도 결과가 섞이지 않는다', async () => {
		const noisy = `console.log('{"id":"x"}');\nconsole.error('시끄러운 장면');\n${good('title')}`;
		const { result } = await evaluate({ title: noisy });
		expect(result.ok).toBe(true);
	});

	it('던지는 모듈과 꼴이 틀린 메타는 그 장면의 실패다. 다른 장면의 실패도 함께 모은다', async () => {
		const { result } = await evaluate({
			fine: good('fine'),
			thrower: "throw new Error('장면 정의가 올바르지 않다: version 은 1 이상의 정수다');\n",
			shapeless: `export default ${JSON.stringify({ ...meta('shapeless'), beatDur: 0 })};\n`,
			renamed: good('other'),
			empty: 'export {};\n',
			cyclic: 'const a = {}; a.self = a;\nexport default a;\n'
		});
		const found = failures(result);
		expect(found.map(([scene]) => scene)).toEqual(['thrower', 'shapeless', 'renamed', 'empty', 'cyclic']);
		expect(found[0]?.[1]).toContain('version 은 1 이상의 정수다');
		expect(found[1]?.[1]).toContain('꼴');
		expect(found[2]?.[1]).toContain('other');
	});

	it('장면이 프로세스를 끝내면 그 장면의 실패다', async () => {
		const { result } = await evaluate({ fine: good('fine'), quitter: 'process.exit(0);\n', later: good('later') });
		const found = failures(result);
		expect(found.map(([scene]) => scene)).toEqual(['quitter']);
		expect(found[0]?.[1]).toContain('끝나지 않았다');
	});

	it('끝나지 않는 장면은 제한 시간 뒤에 그 장면의 실패로 돌아온다', async () => {
		const started = Date.now();
		const { result } = await evaluate({ fine: good('fine'), spinner: 'for (;;) {}\n', later: good('later') }, 5000);
		expect(Date.now() - started).toBeLessThan(15_000);
		const found = failures(result);
		expect(found.map(([scene]) => scene)).toEqual(['spinner']);
		expect(found[0]?.[1]).toContain('끝나지 않았다');
	});

	it('장면의 잘못과 가려지지 않은 끝을 나눠 알린다', async () => {
		const result = "process.getBuiltinModule('node:fs').chmodSync(new URL('./_result.jsonl', import.meta.url), 0o400);\n";
		const causes = async (modules: Record<string, string>, timeoutMs?: number) => {
			const { result } = await evaluate(modules, timeoutMs);
			return result.ok ? [] : result.failures.map(({ scene, cause }) => [scene, cause]);
		};
		expect(await causes({ thrower: "throw new Error('던졌다');\n", empty: 'export {};\n', renamed: good('other') }))
			.toEqual([['thrower', 'scene'], ['empty', 'scene'], ['renamed', 'scene']]);
		expect(await causes({ fine: good('fine'), quitter: 'process.exit(0);\n' })).toEqual([['quitter', 'scene']]);
		expect(await causes({ fine: good('fine'), spinner: 'for (;;) {}\n' }, 5000)).toEqual([['spinner', 'timeout']]);
		expect(await causes({ fine: good('fine'), killed: "process.kill(process.pid, 'SIGKILL');\nfor (;;) {}\n" })).toEqual([['killed', 'process']]);
		// 장면을 읽다가 난 기기의 실패와, 결과를 적지 못한 것
		expect(await causes({ crowded: "throw new Error('EMFILE: too many open files, open');\n" })).toEqual([['crowded', 'process']]);
		expect(await causes({ full: result + good('full') })).toEqual([['full', 'process']]);
		// 시작도 적지 못했으면 시간을 넘겼어도 어느 장면의 것인지 모른다
		expect(await causes({ fine: good('fine'), later: good('later') }, 1)).toEqual([['fine', 'process'], ['later', 'process']]);
	});

	it('장면 없이 부르면 평가하는 프로세스가 끝까지 도는지만 알린다', async () => {
		expect((await evaluate({})).result.ok).toBe(true);
		expect((await evaluate({}, 1)).result.ok).toBe(false);
	});

	it('장면이 불러올 때 연 타이머가 남아 있어도 결과를 다 적으면 끝난다. 제한 시간을 기다리지 않는다', async () => {
		const started = Date.now();
		const holder = `setInterval(() => {}, 60_000);\n${good('holder')}`;
		const { result } = await evaluate({ fine: good('fine'), holder, later: good('later') }, 30_000);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect([...result.metas.keys()]).toEqual(['fine', 'holder', 'later']);
		// 스스로 끝내지 않으면 제한 시간(30초)을 다 기다린 뒤에야 돌아온다
		expect(Date.now() - started).toBeLessThan(20_000);
	});

	it('평가 프로세스는 빌더의 환경 변수를 물려받지 않는다. 장면 코드가 그 값을 메타에 싣지 못한다', async () => {
		const names = ['PH_META_TEST_SECRET', 'PATH', 'HOME', 'NODE_OPTIONS'];
		const before = process.env['PH_META_TEST_SECRET'];
		process.env['PH_META_TEST_SECRET'] = '빌더만 아는 값';
		cleanups.push(async () => {
			if (before === undefined) delete process.env['PH_META_TEST_SECRET'];
			else process.env['PH_META_TEST_SECRET'] = before;
		});
		const seen = `${JSON.stringify(names)}.filter((name) => process.env[name] !== undefined).join(',') || 'none'`;
		const { result } = await evaluate({ peeker: `export default { ...${JSON.stringify(meta('peeker'))}, name: ${seen} };\n` });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.metas.get('peeker')?.name).toBe('none');
	});

	it('장면 코드는 묶음 폴더 밖의 파일을 읽거나 쓰지 못하고 다른 프로세스를 띄우지 못한다', async () => {
		const outside = await tempDir('ph-outside-');
		cleanups.push(outside.cleanup);
		const kept = join(outside.dir, 'kept.txt');
		const made = join(outside.dir, 'made.txt');
		await writeFile(kept, '묶음 밖의 글');
		const fs = "process.getBuiltinModule('node:fs')";
		const { result } = await evaluate({
			fine: good('fine'),
			reader: `${fs}.readFileSync(${JSON.stringify(kept)}, 'utf8');\n${good('reader')}`,
			writer: `${fs}.writeFileSync(${JSON.stringify(made)}, 'x');\n${good('writer')}`,
			spawner: `process.getBuiltinModule('node:child_process').execFileSync(process.execPath, ['-e', '']);\n${good('spawner')}`,
			later: good('later')
		});
		expect(failures(result).map(([scene]) => scene)).toEqual(['reader', 'writer', 'spawner']);
		expect(existsSync(made)).toBe(false);
	});

	it('묶음 폴더를 링크를 거친 경로로 받아도 평가한다', async () => {
		const { dir } = await evaluate({ fine: good('fine') });
		const link = join(dir, '..', 'linked');
		await symlink(dir, link);
		const result = await evaluateSceneMetas(link, ['fine'], 20_000);
		expect(result.ok).toBe(true);
	});

	it('없는 모듈은 그 장면의 실패이고, 묶음 폴더에는 평가가 만든 파일만 더해진다', async () => {
		const { result, dir } = await evaluate({ fine: good('fine') });
		expect(result.ok).toBe(true);
		const missing = await evaluateSceneMetas(dir, ['fine', 'ghost'], 20_000);
		expect(failures(missing).map(([scene]) => scene)).toEqual(['ghost']);
		expect((await readdir(dir)).sort()).toEqual(['_evaluate.mjs', '_result.jsonl', 'fine.mjs']);
	});
});
