import { execFile, execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir, readdir, readFile, realpath, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateSave, validateWriteCandidate, withValidatedWriteCandidate } from '../../src/apps/hub-server/validate-write.server.ts';
import { createGenerations } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, FIXTURE_CONTENT, HUB, tempDir } from '../helpers/build.ts';
import { deckJson } from '../helpers/decks.ts';
import { PROBE_IMAGE } from '../helpers/media.ts';
import { themeCss, themeRoot } from '../helpers/theme.ts';

const run = promisify(execFile);
const deckFile = 'decks/book/deck.json';
const resource = 'write-tests/one.json';
const scene = 'scenes/sample-card/scene.ts';
const component = 'scenes/sample-card/Scene.svelte';
const segment = { id: 'first', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title: '첫 장' }, beats: [] };
const deck = deckJson({ id: 'book', title: '기록', segments: [segment] });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** 원격과 사용자 설정을 쓰지 않는 저장소. 검사만의 임시 폴더를 따로 두어 실패한 검사도 정리했는지 본다. */
async function repo() {
	const { dir, cleanup } = await tempDir('ph-candidate-test-');
	cleanups.push(cleanup);
	const root = join(dir, 'content');
	const scratch = join(dir, 'checks');
	await mkdir(root);
	await mkdir(scratch);
	vi.stubEnv('TMPDIR', scratch);
	vi.stubEnv('pnpm_config_offline', 'true');
	const git = async (...args: string[]) => (await run('git', args, {
		cwd: root,
		env: {
			PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
			GIT_AUTHOR_NAME: 'Hub', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Hub', GIT_COMMITTER_EMAIL: 'test@example.com'
		}
	})).stdout.trim();
	await git('init', '-b', 'main');
	const put = async (path: string, data: string | Buffer, mode = 0o644) => {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), data, { mode });
	};
	for (const file of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples/content', file), join(root, file));
	const commit = async () => {
		await git('add', '-A');
		await git('commit', '-qm', '후보');
		return git('rev-parse', 'HEAD');
	};
	const input = (commit: string, testResources = false) => ({ hubRoot: HUB, contentRoot: root, commit, testResources });
	const check = async (oid: string, test = false) => {
		const passed = await validateWriteCandidate(input(oid, test));
		expect((await readdir(scratch)).filter((name) => name.startsWith('ph-write-'))).toEqual([]);
		return passed;
	};
	return { dir, root, scratch, git, put, commit, input, check };
}

describe('쓰기 후보의 커밋 검사', { timeout: 180_000 }, () => {
	it('다음 커밋·인덱스·외부 수정이 같은 경로를 바꿔도 지정한 장면과 덱으로만 빌드하고 라이브와 감시를 보존한다', async () => {
		const { dir, root, git, put, commit, input, check } = await repo();
		for (const file of [scene, component]) await put(file, await readFile(join(HUB, 'examples/content', file)));
		await put('.gitattributes', 'decks/** export-ignore\n');
		await put(deckFile, deck);
		await put(resource, '{"title":"저장"}');
		const good = await commit();
		await put(scene, (await readFile(join(root, scene), 'utf8')).replace("'카드'", "'바꾼 카드'"));
		await put(deckFile, '{}');
		const bad = await commit();
		await git('replace', good, bad);
		await put(deckFile, '인덱스');
		await git('add', deckFile);
		await put(deckFile, '외부 수정');
		await put(resource, '읽으면 실패할 JSON');
		await put('.git/hub/journal', '남은 기록');
		await put('.hub/scene-kit', '기존 연결 자리');
		await put('.git/local-hooks/post-checkout', '#!/bin/sh\necho ran > "$0.ran"\n', 0o755);
		await git('config', 'core.hooksPath', join(root, '.git/local-hooks'));
		const events: unknown[] = [];
		const live = createGenerations({
			settings: { hubRoot: HUB, contentRoot: root, cacheDir: join(dir, 'live') },
			builderJs: BUILDER, watchMode: 'poll', onBuild: (event) => events.push(event)
		});
		cleanups.push(() => live.close());
		const before = await live.current();
		expect(before.generation?.manifest.scenes['sample-card']?.meta.name).toBe('바꾼 카드');
		const state = async () => ({
			head: await git('rev-parse', 'HEAD'),
			trees: await git('worktree', 'list', '--porcelain'),
			hooks: await readdir(join(root, '.git/local-hooks')),
			files: await Promise.all(['.git/index', '.git/config', '.git/hub/journal', '.git/local-hooks/post-checkout',
				'.hub/scene-kit', 'node_modules/.hub-install-hash', deckFile, resource, scene].map((p) => readFile(join(root, p))))
		});
		const original = await state();
		vi.stubEnv('GIT_DIR', join(dir, 'wrong'));
		vi.stubEnv('GIT_INDEX_FILE', join(dir, 'wrong-index'));
		expect(await check(bad, true)).toBe(false);
		let used = 0;
		let copy = '';
		let built = '';
		expect(await withValidatedWriteCandidate(input(good, true), async ({ commit, contentRoot, generation }) => {
			used++;
			copy = contentRoot;
			built = generation.dir;
			expect(commit).toBe(good);
			expect(await readFile(join(copy, deckFile), 'utf8')).toBe(deck);
			expect(await realpath(join(copy, '.hub/scene-kit'))).toBe(await realpath(join(HUB, 'src/scene-kit')));
			expect(generation.manifest.scenes['sample-card']?.meta.name).toBe('카드');
			expect(generation.manifest.id).not.toBe(before.generation?.manifest.id);
			expect((await stat(join(built, generation.manifest.player.js))).size).toBeGreaterThan(0);
		})).toBe(true);
		expect(used).toBe(1);
		for (const path of [copy, built]) await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
		await live.idle();
		expect(await state()).toEqual(original);
		expect(await live.current()).toEqual(before);
		expect(events).toHaveLength(1);
	});

	it('시험 자원은 시험 모드의 좁은 경로와 제목만 받고 잘못된 OID·링크·예약 경로는 거절한다', async () => {
		const { root, put, git, commit, check } = await repo();
		await put(resource, '{"title":"하나"}');
		const good = await commit();
		for (const bad of ['HEAD', good.slice(0, 12), await git('rev-parse', 'HEAD^{tree}'), '0'.repeat(40)]) {
			expect(await check(bad, true), bad).toBe(false);
		}
		expect(await check(good)).toBe(false);
		for (const text of ['{', 'null', '[]', '{"title":5}', '{"title":"  "}', '{"title":"x","x":1}']) {
			await put(resource, text);
			expect(await check(await commit(), true), text).toBe(false);
		}
		await put(resource, '{"title":"하나"}');
		for (const path of ['write-tests/Bad.json', 'write-tests/a/b.json', 'write-tests/' + 'a'.repeat(65) + '.json',
			'.hub/scene-kit', 'node_modules/.hub-install-hash']) {
			await put(path, '{"title":"둘"}');
			expect(await check(await commit(), true), path).toBe(false);
			await unlink(join(root, path));
		}
		await symlink('package.json', join(root, 'linked'));
		expect(await check(await commit(), true)).toBe(false);
		expect(await check(good, true)).toBe(true);
	});

	it('내용이 아니라 저장소나 기기의 문제로 사본을 준비하지 못하면 단계와 함께 오류의 종류도 서버에 남긴다', async () => {
		const { dir, root, git, put, commit, input } = await repo();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const logged = async (oid: string) => {
			warn.mockClear();
			expect(await validateWriteCandidate(input(oid, true))).toBe(false);
			return warn.mock.calls.map((line) => line.join(' ')).filter((line) => line.startsWith('[content-landing]'));
		};
		const interrupted = '[content-landing] check interrupted: checkout';
		await put(resource, '{');
		expect(await logged(await commit())).toEqual(['[content-landing] validation failed: checkout']);
		await put(resource, '{"title":"하나"}');
		await put('다른 원문', '{"title":"둘째"}');
		const good = await commit();
		const [damaged, other] = await Promise.all([resource, '다른 원문'].map(async (path) => {
			const oid = await git('rev-parse', 'HEAD:' + path);
			return join(root, '.git/objects', oid.slice(0, 2), oid.slice(2));
		}));
		await unlink(damaged);
		expect(await logged(good)).toEqual(['[content-landing] candidate failed: unknown', interrupted]);
		await copyFile(other, damaged);
		expect(await logged(good)).toEqual(['[content-landing] candidate failed: unknown', interrupted]);
		vi.stubEnv('TMPDIR', join(dir, '없는 폴더'));
		expect(await logged(good)).toEqual(['[content-landing] candidate failed: ENOENT', interrupted]);
	});

	it('덱 JSON·장면 칸·정적 검사·컴파일·타입·미리보기·테마 오류 뒤 같은 원본의 성공과 콜백 예외 정리를 확인한다', async () => {
		const { root, git, put, commit, input, check, scratch } = await repo();
		for (const file of [scene, component]) await put(file, await readFile(join(HUB, 'examples/content', file)));
		await put(deckFile, deck);
		await put('tsconfig.json', await readFile(join(FIXTURE_CONTENT, 'tsconfig.json')));
		await put('themes/ink/theme.css', themeCss('ink'));
		const good = await commit();
		const original = await readFile(join(root, component), 'utf8');
		const invalid = [
			[deckFile, '{'],
			[deckFile, deckJson({ id: 'book', title: '기록', segments: [{ ...segment, props: {} }] })],
			[component, original.replace('const title', 'Math.random(); const title')],
			[component, original.replace('<h2>', '<h3>')],
			[component, original.replace('const title', 'const a: number = "문자"; const title')],
			['scenes/sample-card/preview.json', 'null'],
			['scenes/sample-card/preview.json', '{"unknown":"x"}'],
			['themes/ink/theme.css', themeCss('ink', themeRoot('ink') + ' :is(.dark .x) { color: red; }')],
			['themes/ink/theme.css', themeCss('ink', themeRoot('ink') + ' { --color-text: inherit; }')]
		] as const;
		for (const [file, text] of invalid) {
			await put(file, text);
			const oid = await commit();
			// 덱을 열거나 장면을 컴파일할 때 작업 트리를 다시 읽으면 정상으로 잘못 판정하게 된다.
			await git('restore', '--source=' + good, '--staged', '--worktree', '--', file);
			expect(await check(oid), file + ' ' + text.slice(0, 40)).toBe(false);
		}
		await expect(withValidatedWriteCandidate(input(good), async () => { throw new Error('게시 중단'); })).rejects.toThrow('게시 중단');
		expect((await readdir(scratch)).filter((name) => name.startsWith('ph-write-'))).toEqual([]);
		expect(await check(good)).toBe(true);
	});

	it('후보의 메타와 공용 매체를 조합한다. 라이브에만 있는 파일·변조 바이트·빠진 파생본을 허용하지 않는다', async () => {
		const { root, put, commit, check } = await repo();
		const hash = PROBE_IMAGE.slice('media:'.length);
		const object = 'media/objects/' + hash.slice(0, 2) + '/' + hash;
		const meta = 'media/meta/' + hash.slice(0, 2) + '/' + hash + '.json';
		const bytes = await readFile(join(FIXTURE_CONTENT, object));
		await put(deckFile, deckJson({
			id: 'book', title: '기록',
			segments: [{ ...segment, scene: 'full-image', sceneVersion: 3, props: { image: PROBE_IMAGE, caption: '그림', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } }]
		}));
		const noMeta = await commit();
		await put(meta, await readFile(join(FIXTURE_CONTENT, meta)));
		const good = await commit();
		await put('media/derived/' + hash + '/webp.v1.' + '1'.repeat(64) + '.json', '{}\n');
		const broken = await commit();
		await put(object, bytes);
		expect(await check(good)).toBe(false);
		await put('.git/hub/' + object, Buffer.concat([bytes, Buffer.from('!')]));
		expect(await check(good)).toBe(false);
		await put('.git/hub/' + object, bytes);
		expect(await check(noMeta)).toBe(false);
		expect(await check(broken)).toBe(false);
		expect(await check(good)).toBe(true);
		expect(await readFile(join(root, '.git/hub', object))).toEqual(bytes);
	});

	it('잠금 파일과 선언이 맞아야 하며 설치와 타입 검사는 후보의 스크립트와 설정을 실행하지 않는다', async () => {
		const { root, put, commit, check } = await repo();
		await put('package.json', JSON.stringify({ dependencies: { 'd3-interpolate': '3.0.1' } }));
		expect(await check(await commit())).toBe(false);
		await put('package.json', JSON.stringify({ devDependencies: { svelte: '5.61.0' } }));
		expect(await check(await commit())).toBe(false);
		await unlink(join(root, 'pnpm-lock.yaml'));
		await put('package.json', '{"private":true}');
		expect(await check(await commit())).toBe(false);
		await put('pnpm-lock.yaml', await readFile(join(HUB, 'examples/content/pnpm-lock.yaml')));
		await put('package.json', JSON.stringify({ private: true, type: 'module', scripts: { postinstall: 'exit 9' } }));
		await put('svelte.config.js', 'throw new Error("설정 실행");');
		for (const file of [scene, component]) await put(file, await readFile(join(HUB, 'examples/content', file)));
		expect(await check(await commit())).toBe(true);
		await expect(stat(join(root, 'node_modules'))).rejects.toMatchObject({ code: 'ENOENT' });
	});

	it('잠금이 바뀌면 그 커밋의 로컬 패키지를 새로 설치해 컴파일한다', async () => {
		const { root, put, commit, input } = await repo();
		await put('.gitignore', 'node_modules/\n');
		await commit();
		await put('package.json', JSON.stringify({ private: true, type: 'module', dependencies: { 'card-title': 'file:./vendor' } }));
		await put('vendor/package.json', '{"name":"card-title","version":"1.0.0","type":"module","main":"index.js"}');
		await put('vendor/index.js', 'export const heading = "처음";');
		await put('vendor/index.d.ts', 'export declare const heading: string;');
		await put(scene, await readFile(join(HUB, 'examples/content', scene)));
		await put(component, '<script lang="ts">import { heading } from "card-title";</script>\n<h1>{heading}</h1>');
		await run('pnpm', ['install', '--lockfile-only', '--offline', '--ignore-workspace', '--no-frozen-lockfile'], { cwd: root });
		const good = await commit();
		await put('vendor/index.js', 'broken package');
		await put('pnpm-lock.yaml', '{}');
		await put('node_modules/card-title/index.js', 'broken live package');
		expect(await withValidatedWriteCandidate(input(good), async ({ contentRoot }) => {
			const installed = join(contentRoot, 'node_modules/card-title/index.js');
			expect(await readFile(installed, 'utf8')).toBe('export const heading = "처음";');
		})).toBe(true);
		expect(await readFile(join(root, 'node_modules/card-title/index.js'), 'utf8')).toBe('broken live package');
	});
});

it('빌더 사망·자원 부족·사본 준비 실패만 중단으로 알리고 컴파일 거절은 내용 진단으로 남긴다', async () => {
	const { dir, commit, input, root } = await repo();
	const candidate = input(await commit());
	const builder = join(dir, 'build/builder.js');
	await mkdir(dirname(builder));
	const interrupted = vi.fn();
	const report = vi.fn();
	const use = vi.fn();
	const check = () => withValidatedWriteCandidate({ ...candidate, hubRoot: dir, interrupted, report }, use);
	await writeFile(builder, 'process.exit(3)');
	expect(await check()).toBe(false);
	expect(interrupted).toHaveBeenCalledWith(expect.stringContaining('검사 결과'));
	const refused = { ok: false, errors: [{ rule: 'compile-failed', scene: null, message: '시간 초과 문구가 든 소스' }] };
	const reply = (value: object) => writeFile(builder, 'console.log(' + JSON.stringify(JSON.stringify(value)) + ')');
	await reply({ ...refused, interrupted: 'resources' });
	expect(await check()).toBe(false);
	expect(interrupted).toHaveBeenCalledWith(expect.stringContaining('자원'));
	await reply(refused);
	expect(await check()).toBe(false);
	expect(interrupted).toHaveBeenCalledTimes(2);
	expect(report).toHaveBeenCalledWith(expect.stringContaining('시간 초과 문구'), '[compile-failed]');
	vi.stubEnv('TMPDIR', join(root, 'package.json'));
	expect(await check()).toBe(false);
	expect(interrupted).toHaveBeenCalledWith(expect.stringContaining('검사 사본'));
	expect(await validateSave(candidate)).toMatchObject({ interrupted: expect.stringContaining('검사 사본') });
	expect(use).not.toHaveBeenCalled();
});

it('커밋에서 꺼낼 수 없는 긴 이름은 사본 준비 중단으로 반복하지 않는다', async () => {
	const { git, commit, input } = await repo();
	await commit();
	const blob = await git('rev-parse', 'HEAD:package.json');
	await git('update-index', '--add', '--cacheinfo', '100644', blob, 'a'.repeat(300) + '.md');
	const next = await git('commit-tree', await git('write-tree'), '-p', 'HEAD', '-m', '긴 파일 이름');
	expect(await validateSave(input(next))).toBe(false);
});

it('덱을 읽다 난 예외는 앞 모습을 뺀 재검사를 허용하되 자원 부족은 중단한다', async () => {
	const { input, commit } = await repo();
	const candidate = input(await commit());
	const decks = await import('../../src/apps/decks.server.ts');
	const interrupted = vi.fn();
	const report = vi.fn();
	const read = vi.spyOn(decks, 'listDecksToCheck');
	const check = () => withValidatedWriteCandidate({ ...candidate, interrupted, report }, vi.fn());
	read.mockRejectedValueOnce(new Error('잘못된 덱'));
	expect(await check()).toBe(false);
	expect(report).toHaveBeenCalledWith(expect.any(String), expect.any(String), null);
	expect(interrupted).not.toHaveBeenCalled();
	read.mockRejectedValueOnce(Object.assign(new Error('공간 부족'), { code: 'ENOSPC' }));
	expect(await check()).toBe(false);
	expect(interrupted).toHaveBeenCalledWith(expect.stringContaining('자원'));
}, 60_000);

it('UTF-8로 읽지 못하는 커밋의 파일 이름도 내용 오류로 거절한다', async () => {
	const { root, git, commit, input } = await repo();
	await commit();
	const blob = await git('rev-parse', 'HEAD:package.json');
	execFileSync('git', ['-C', root, '-c', 'core.precomposeunicode=false', 'update-index', '-z', '--index-info'], {
		input: Buffer.concat([Buffer.from('100644 ' + blob + ' 0\t'), Buffer.from([0xff, 0xfe, 0])]),
		env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
	});
	const next = await git('commit-tree', await git('write-tree'), '-p', 'HEAD', '-m', '이름 오류');
	expect(await validateSave(input(next))).toBe(false);
});

it('덱 매체 형식과 메타 오류는 원래 규칙과 구간 id로 알린다', async () => {
	const { checkCandidateContent } = await import('../../src/slices/stage-build/content-check.server.ts');
	const rules = ['media-format', 'media-metadata-invalid'];
	const manifest = { id: 'test', player: { html: '', js: '', css: [] }, scenes: {}, themes: {} };
	const result = await checkCandidateContent({ hubRoot: HUB, contentRoot: FIXTURE_CONTENT }, { dir: null, manifest }, null, {
		checkMedia: async () => ({
			decks: 1, media: 2, unreadable: [], missing: [], derived: [],
			issues: rules.map((rule, i) => ({ file: deckFile, path: 'part-' + i, rule, message: '검사 오류' }))
		}),
		listScenes: vi.fn(), checkScenes: vi.fn()
	}, () => {});
	expect(result?.map((issue) => issue.failure)).toEqual(rules.map((rule, i) => ({ rule, slide: null, segment: 'part-' + i })));
});
