import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs, { link, mkdir, open, readdir, readFile, readlink, realpath, rename, rmdir, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dataDirPath } from '../../src/platform/settings.server.ts';
import { recoverBakeWork } from '../../src/slices/stage-build/bake-recovery.server.ts';
import {
	parseBakeCompletion, readBakeOutput, readPublishedHtml, restoreBake, withBakeStaging, type BakeComparisonJson, type BakeResultJson, type BakeStoreInput
} from '../../src/slices/stage-build/bake-store.server.ts';
import { bakeStatus } from '../../src/slices/stage-build/live-publish.server.ts';
import { tempDir } from '../helpers/build.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const version = { engine: 'chromium', browser: '123', comparator: '1' } as const;
let tmp: Awaited<ReturnType<typeof tempDir>>;
let input: BakeStoreInput;
let deck: string;

beforeEach(async () => {
	tmp = await tempDir('ph-bake-store-');
	const roots = { hubRoot: join(tmp.dir, 'hub'), contentRoot: join(tmp.dir, 'content') };
	const dataDir = dataDirPath({ HUB_DATA_DIR: 'data' }, roots, tmp.dir);
	input = {
		...roots, dataDir, cacheDir: join(tmp.dir, 'cache'), sources: [join(tmp.dir, 'media')],
		id: 'demo', inputHash: hash('a'), segmentIds: ['first', 'second', 'second'], hasPlaceholder: false, version
	};
	for (const dir of [roots.hubRoot, roots.contentRoot, input.cacheDir, ...input.sources]) await mkdir(dir);
	deck = join(dataDir, 'bakes', input.id);
});
afterEach(async () => tmp.cleanup());

/** 각 자리의 실제 구간 id로 검사 기록과 둘째 자리의 실패 기록을 만든다. */
function result(o: BakeStoreInput, ok = true): BakeResultJson {
	const checks: BakeComparisonJson['checks'] = [];
	o.segmentIds.forEach((segmentId, stop) => {
		for (const format of ['hub', 'inline', 'folder'] as const) {
			checks.push({ format, stop, segmentId, phase: 'repaint', pixels: 128, channel: 4 });
			if (format !== 'hub') checks.push({ format, stop, segmentId, phase: 'compare', pixels: 0, channel: 0 });
		}
	});
	return {
		htmlHash: hash('html-' + o.inputHash), zipHash: hash('zip-' + o.inputHash),
		verdict: {
			hasPlaceholder: o.hasPlaceholder,
			comparison: {
				ok, version: o.version, checks, failures: ok ? [] : [{
					format: 'folder', stop: 1, segmentId: o.segmentIds[1] ?? null, phase: 'compare', message: '화면 차이',
					pixels: 1, channel: 255, evidence: 'folder-1'
				}]
			}
		}
	};
}

async function writePair(dir: string, o: BakeStoreInput, ok = true) {
	expect(await readdir(dir)).toEqual([]);
	await writeFile(join(dir, 'deck.html'), 'html-' + o.inputHash);
	await writeFile(join(dir, 'deck.zip'), 'zip-' + o.inputHash);
	return result(o, ok);
}

const publish = (o: BakeStoreInput, ok = true) => withBakeStaging(o, (dir) => writePair(dir, o, ok), () => true);
async function expectPair(alias: string, o: BakeStoreInput) {
	const dir = await realpath(join(deck, alias));
	expect(await readFile(join(dir, 'deck.html'), 'utf8')).toBe('html-' + o.inputHash);
	expect(await readFile(join(dir, 'deck.zip'), 'utf8')).toBe('zip-' + o.inputHash);
	expect(JSON.parse(await readFile(join(dir, 'completion.json'), 'utf8')).inputHash).toBe(o.inputHash);
}

it('지정하지 않은 데이터 경로는 허브와 내용의 쌍마다 다르고 운영체제의 사용자 데이터 아래다', () => {
	const path = dataDirPath({}, input);
	expect(path).toBe(dataDirPath({ HUB_DATA_DIR: '' }, input));
	expect(path).not.toBe(dataDirPath({}, { ...input, hubRoot: tmp.dir }));
	expect(path).not.toBe(dataDirPath({}, { ...input, contentRoot: tmp.dir }));
	if (process.platform === 'darwin') expect(path).toContain(join(homedir(), 'Library/Application Support/presentation-hub'));
	else if (process.platform !== 'win32') expect(dataDirPath({ XDG_DATA_HOME: tmp.dir }, input)).toContain(join(tmp.dir, 'presentation-hub'));
	expect(input.dataDir).toBe(join(tmp.dir, 'data'));
});

it('비교 실패와 자리 표시가 있는 판도 최신으로 게시하고 직전 발표 가능본을 따로 둔다', async () => {
	expect(await restoreBake(input)).toBeNull();
	const first = await publish(input);
	expect(first).toMatchObject({ ...result(input), schema: 1, id: 'demo', segmentIds: input.segmentIds });
	const mismatch = { ...input, inputHash: hash('b') };
	const second = await publish(mismatch, false);
	expect(await restoreBake(mismatch)).toEqual(second);
	expect(second?.verdict.comparison.failures).toEqual(result(mismatch, false).verdict.comparison.failures);
	await expectPair('latest', mismatch);
	await expectPair('last-passed', input);
	const placeholder = { ...input, inputHash: hash('c'), hasPlaceholder: true };
	const third = await publish(placeholder);
	expect(await restoreBake(placeholder)).toEqual(third);
	await expectPair('latest', placeholder);
	await expectPair('last-passed', input);
	const final = { ...input, inputHash: hash('d') };
	await publish(final);
	await expectPair('latest', final);
	await expectPair('last-passed', final);
	expect((await readdir(deck)).filter((name) => name.startsWith('.bake-'))).toHaveLength(1);
});

it.each(['첫 장', 'Intro', 'intro_01'])('%s 구간을 포함한 통과·실패 기록을 보존하고 실패 자리를 요약한다', async (segmentId) => {
	const o = { ...input, segmentIds: ['first', segmentId, segmentId] };
	for (const ok of [true, false]) {
		const record = await publish(o, ok);
		expect(record).toMatchObject({ segmentIds: o.segmentIds, ...result(o, ok) });
		const restored = await restoreBake(o);
		expect(restored).toEqual(record);
		if (!restored) throw new Error('완료 기록이 사라졌다');
		expect(bakeStatus(restored)).toEqual({
			input: o.inputHash, state: ok ? 'ready' : 'failed', different: ok ? [] : [2],
			...(!ok && { places: [{ reason: 'different', segment: segmentId, beat: 0, label: '2번 슬라이드의 1번째 장면' }] })
		});
		expect(parseBakeCompletion({ ...restored, id: segmentId })).toBeNull();
	}
});

it('구간 id는 비지 않은 문자열이면 검사 기록과 함께 그대로 읽는다', () => {
	for (let n = 0; n < 128; n++) {
		const segmentIds = [String.fromCharCode(n) + String.fromCodePoint(0xac00 + n)];
		const record = { schema: 1, id: input.id, inputHash: input.inputHash, segmentIds, ...result({ ...input, segmentIds }) };
		expect(parseBakeCompletion(record)).toEqual(record);
	}
	const empty = { ...input, segmentIds: [''] };
	expect(parseBakeCompletion({ schema: 1, id: input.id, inputHash: input.inputHash, segmentIds: [''], ...result(empty) })).toBeNull();
});

it('입력 판과 자리 순서·비교기·엔진·브라우저·자리 표시 중 하나라도 바뀌면 복원하지 않는다', async () => {
	const stored = await publish(input);
	for (const change of [
		{ inputHash: hash('changed') }, { segmentIds: ['first', 'second'] }, { hasPlaceholder: true },
		{ version: { ...version, engine: 'webkit' as const } }, { version: { ...version, browser: '124' } },
		{ version: { ...version, comparator: '2' } }
	]) expect(await restoreBake({ ...input, ...change })).toBeNull();
	await rmdir(input.cacheDir);
	expect(await restoreBake(input)).toEqual(stored);
});

it('출력 실패·부분 작성·해시 불일치·게시 직전 변경이면 기존 두 파일과 기록을 그대로 둔다', async () => {
	await publish(input);
	const next = { ...input, inputHash: hash('b') };
	await expect(withBakeStaging(next, async (dir) => {
		await writeFile(join(dir, 'deck.html'), '중단');
		throw new Error('중단');
	}, () => true)).rejects.toThrow('중단');
	await expect(withBakeStaging(next, async (dir) => {
		await writeFile(join(dir, 'deck.html'), 'html-' + next.inputHash);
		return result(next);
	}, () => true)).rejects.toThrow('해시');
	await expect(withBakeStaging(next, async (dir) => {
		await writePair(dir, next);
		return result(input);
	}, () => true)).rejects.toThrow('해시');
	const stale = await withBakeStaging(next, (dir) => writePair(dir, next), async () => {
		await expectPair('latest', input);
		return !(await readdir(deck)).some((name) => name.startsWith('.next-'));
	});
	expect(stale).toBeNull();
	expect(await restoreBake(next)).toBeNull();
	await expectPair('latest', input);
	await expectPair('last-passed', input);
	expect((await readdir(deck)).filter((name) => name.startsWith('.'))).toHaveLength(2);
});

it('구운 HTML은 그 입력으로 게시한 온전한 판에서만 읽고, 폴더와 잠금과 앞 판에 손대지 않는다', async () => {
	const limit = 1024;
	expect(await readPublishedHtml(input, limit)).toBeNull();
	expect(await readdir(tmp.dir)).not.toContain('data');
	const record = await publish(input, false);
	const listed = async () => (await readdir(deck, { recursive: true })).sort();
	const before = await listed();
	const html = Buffer.from('html-' + input.inputHash);
	expect(await readPublishedHtml(input, limit)).toEqual({ record, size: html.length, html });
	expect(await readPublishedHtml(input, html.length)).toMatchObject({ html });
	expect(await readPublishedHtml(input, html.length - 1)).toEqual({ record, size: html.length, html: null });
	for (const other of [{ inputHash: hash('b') }, { id: 'pages' }]) {
		expect(await readPublishedHtml({ ...input, ...other }, limit)).toBeNull();
	}
	await expect(readPublishedHtml({ ...input, hubRoot: join(tmp.dir, 'another') }, limit)).rejects.toThrow('다른 허브');
	expect(await listed()).toEqual(before);
	await writeFile(join(deck, 'latest/deck.html'), html.toString().replace('html', 'HTML'));
	expect(await readPublishedHtml(input, limit)).toBeNull();
});

it('HTML을 읽는 사이 새 판이 게시되어 앞 판이 사라지면 새 판에서 다시 읽는다', async () => {
	await publish(input);
	const next = { ...input, inputHash: hash('b') };
	const pointer = await readlink(join(deck, '.current'));
	const lstat = fs.lstat;
	let published = false;
	fs.lstat = (async (...args: Parameters<typeof lstat>) => {
		if (!published && String(args[0]) === join(deck, pointer, 'latest', 'completion.json')) {
			published = true;
			await publish(next);
		}
		return lstat(...args);
	}) as typeof lstat;
	syncBuiltinESMExports();
	try {
		expect(await readPublishedHtml(next, 1024)).toMatchObject({
			record: { inputHash: next.inputHash }, html: Buffer.from('html-' + next.inputHash)
		});
	} finally {
		fs.lstat = lstat;
		syncBuiltinESMExports();
	}
	expect(published).toBe(true);
	expect(await readlink(join(deck, '.current'))).not.toBe(pointer);
});

it('게시 직전 프로세스가 죽어도 새 프로세스는 최신 링크가 가리키는 완성본만 복원한다', async () => {
	const stored = await publish(input);
	const next = { ...input, inputHash: hash('b') };
	const url = new URL('../../src/slices/stage-build/bake-store.server.ts', import.meta.url);
	const run = (body: string) => spawnSync(process.execPath, ['--input-type=module', '-e', `
		import { withBakeStaging, restoreBake } from '${url.href}';
		import { readdir, writeFile } from 'node:fs/promises';
		import { join } from 'node:path';
		const input = ${JSON.stringify(input)}, next = ${JSON.stringify(next)};
		${body}
	`], { encoding: 'utf8', timeout: 10_000 });
	const interrupted = run(`
		await withBakeStaging(next, async (dir) => {
			await writeFile(join(dir, 'deck.html'), 'html-' + next.inputHash);
			await writeFile(join(dir, 'deck.zip'), 'zip-' + next.inputHash);
			return ${JSON.stringify(result(next))};
		}, async () => {
			if ((await readdir(join(input.dataDir, 'bakes', input.id))).some(name => name.startsWith('.next-'))) process.kill(process.pid, 'SIGKILL');
			return true;
		});
	`);
	expect(interrupted.signal, interrupted.stderr).toBe('SIGKILL');
	expect((await readdir(deck)).some((name) => name.startsWith('.next-'))).toBe(true);
	const restart = run('console.log(JSON.stringify([await restoreBake(input), await restoreBake(next)]))');
	expect(restart.status, restart.stderr).toBe(0);
	expect(JSON.parse(restart.stdout)).toEqual([stored, null]);
	expect((await readdir(deck)).filter((name) => name.startsWith('.next-'))).toEqual([]);
	expect((await readdir(deck)).filter((name) => name.startsWith('.bake-'))).toHaveLength(1);
	await publish(next);
	await expectPair('latest', next);
});

it.each(['deck.html', 'deck.zip', 'completion.json', '누락', '판정 변경'])('%s 손상은 그 덱만 다시 처리한다', async (file) => {
	const other = { ...input, id: 'pages' };
	const stored = await publish(input);
	const untouched = await publish(other);
	const latest = join(deck, 'latest');
	if (file === '누락') await unlink(join(latest, 'deck.zip'));
	else if (file === '판정 변경') {
		const changed = { ...stored, ...result(input, false) };
		expect(parseBakeCompletion(changed)).not.toBeNull();
		await writeFile(join(latest, 'completion.json'), JSON.stringify(changed));
	} else await writeFile(join(latest, file), '손상');
	const retries = [];
	for (const o of [input, other]) {
		if (await restoreBake(o)) continue;
		retries.push(o.id);
		await publish(o);
	}
	expect(retries).toEqual(['demo']);
	expect(await restoreBake(input)).toEqual(stored);
	expect(await restoreBake(other)).toEqual(untouched);
});

it('쓰기와 읽기에서 검사 누락·중복, 판정 모순, 다른 자리, 허용치를 넘긴 통과를 거절한다', async () => {
	const mutations: ((comparison: BakeComparisonJson) => void)[] = [
		(c) => { c.checks.pop(); },
		(c) => { c.checks.copyWithin(0, 1, 2); },
		(c) => { if (c.checks[0]) c.checks[0].channel = 5; },
		(c) => { if (c.checks[0]) c.checks[0].pixels = 129; },
		(c) => { if (c.checks[2]) c.checks[2].pixels = 1; },
		(c) => { if (c.checks[0]) c.checks[0].segmentId = 'second'; },
		(c) => { c.ok = false; },
		(c) => { c.failures = result(input, false).verdict.comparison.failures; }
	];
	for (const mutate of mutations) {
		const value = result(input);
		mutate(value.verdict.comparison);
		expect(parseBakeCompletion({ schema: 1, id: input.id, inputHash: input.inputHash, segmentIds: input.segmentIds, ...value })).toBeNull();
		await expect(withBakeStaging(input, async () => value, () => true)).rejects.toThrow('완료 기록');
	}
	const error = result(input, false);
	error.verdict.comparison.checks = [];
	error.verdict.comparison.failures = [{
		format: 'folder', phase: 'archive', stop: null, segmentId: null,
		pixels: null, channel: null, message: '압축 오류', evidence: null
	}];
	await withBakeStaging(input, async (dir) => {
		await writePair(dir, input);
		return error;
	}, () => true);
	expect(await restoreBake(input)).toMatchObject(error);
});

it('다른 허브와 사용자가 만든 파일·링크·폴더를 덮거나 정리하지 않는다', async () => {
	await publish(input);
	const foreign = { ...input, hubRoot: join(tmp.dir, 'another') };
	await expect(publish(foreign)).rejects.toThrow('다른 허브');
	const folder = await realpath(join(deck, 'latest'));
	await writeFile(join(folder, 'notes.txt'), '원본');
	await mkdir(join(deck, '.staging-other'));
	await publish({ ...input, inputHash: hash('b') });
	expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('원본');
	expect(await readdir(deck)).toContain('.staging-other');
	await unlink(join(deck, 'latest'));
	await symlink(input.contentRoot, join(deck, 'latest'));
	await expect(publish(input)).rejects.toThrow('다른 링크');
	expect(await realpath(join(deck, 'latest'))).toBe(input.contentRoot);
	await unlink(join(deck, 'latest'));
	await writeFile(join(deck, 'latest'), '내 파일');
	await expect(publish(input)).rejects.toThrow('다른 파일');
	expect(await readFile(join(deck, 'latest'), 'utf8')).toBe('내 파일');
});

it('잘못된 id, 캐시·소스 아래와 그곳을 거치는 링크, 보관 폴더 바꿔치기를 거절한다', async () => {
	await expect(publish({ ...input, id: '../outside' })).rejects.toThrow('id');
	const alias = join(tmp.dir, 'alias');
	await symlink(input.hubRoot, alias);
	await symlink(tmp.dir, join(input.hubRoot, 'outside'));
	for (const parent of [input.hubRoot, input.contentRoot, input.cacheDir, ...input.sources, join(alias, 'outside')]) {
		await expect(publish({ ...input, dataDir: join(parent, 'new') })).rejects.toThrow('소스');
		expect(await readdir(parent)).not.toContain('new');
	}
	await publish(input);
	await rename(deck, deck + '-saved');
	await symlink(input.contentRoot, deck);
	await expect(publish(input)).rejects.toThrow('폴더');
	expect(await readdir(input.contentRoot)).toEqual([]);
});

it('작업 중 다른 폴더로 바뀌면 거기 든 같은 이름의 파일도 걷지 않는다', async () => {
	let replaced = '';
	await expect(withBakeStaging(input, async (dir) => {
		await rename(dir, dir + '-old');
		replaced = dir;
		await mkdir(dir);
		return writePair(dir, input);
	}, () => true)).rejects.toThrow('폴더가 바뀌었다');
	expect(await readdir(replaced)).toEqual(['deck.html', 'deck.zip']);
});

it('늦게 끝난 작업이 게시 직전 들어온 다른 판을 덮지 않는다', async () => {
	const newer = { ...input, inputHash: hash('new') };
	const stale = await withBakeStaging(input, (dir) => writePair(dir, input), async () => {
		if ((await readdir(deck).catch(() => [])).some((name) => name.startsWith('.next-'))) await publish(newer);
		return true;
	});
	expect(stale).toBeNull();
	await expectPair('latest', newer);
	await expectPair('last-passed', newer);
});

/** 부모가 링크 교체 직전 멈춰 있는 동안 별도 프로세스에서 같은 저장소에 게시하고 결과를 받는다. */
function competitor(o: BakeStoreInput, interrupt = false) {
	const url = new URL('../../src/slices/stage-build/bake-store.server.ts', import.meta.url);
	return spawnSync(process.execPath, ['--input-type=module', '-e', `
		import { withBakeStaging } from '${url.href}';
		import { writeFile } from 'node:fs/promises';
		import { join } from 'node:path';
		const input = ${JSON.stringify(o)};
		const published = await withBakeStaging(input, async (dir) => {
			await writeFile(join(dir, 'deck.html'), 'html-' + input.inputHash);
			await writeFile(join(dir, 'deck.zip'), 'zip-' + input.inputHash);
			return ${JSON.stringify(result(o))};
		}, () => true, () => {
			if (${interrupt}) process.kill(process.pid, 'SIGKILL');
			return true;
		});
		console.log(JSON.stringify(published?.inputHash ?? null));
	`], { encoding: 'utf8', timeout: 10_000 });
}

it('이전 링크를 확인한 뒤 교체 전까지 다른 프로세스가 게시·정리하지 못한다', async () => {
	await publish(input);
	const mismatch = { ...input, inputHash: hash('b') };
	const next = { ...input, inputHash: hash('c') };
	let other: unknown;
	const stored = await withBakeStaging(mismatch, (dir) => writePair(dir, mismatch, false), () => true, () => {
		const run = competitor(next);
		expect(run.status, run.stderr).toBe(0);
		other = JSON.parse(run.stdout);
		const independent = { ...input, id: 'pages' };
		const pages = competitor(independent);
		expect(pages.status, pages.stderr).toBe(0);
		expect(JSON.parse(pages.stdout)).toBe(independent.inputHash);
		return true;
	});
	expect(other).toBeNull();
	expect(stored?.inputHash).toBe(mismatch.inputHash);
	await expectPair('latest', mismatch);
	await expectPair('last-passed', input);
	const retry = competitor(next);
	expect(retry.status, retry.stderr).toBe(0);
	expect(JSON.parse(retry.stdout)).toBe(next.inputHash);
	await expectPair('latest', next);
	await expectPair('last-passed', next);
	expect((await readdir(deck)).filter((name) => name.startsWith('.bake-'))).toHaveLength(1);
});

it('교체 직전 강제 종료한 프로세스의 잠금을 회수해 이전 통과본을 유지한다', async () => {
	await publish(input);
	const next = { ...input, inputHash: hash('b') };
	const run = competitor(next, true);
	expect(run.signal, run.stderr).toBe('SIGKILL');
	await expectPair('latest', input);
	await publish(next, false);
	expect((await readdir(deck)).filter((name) => name.startsWith('.next-'))).toEqual([]);
	expect((await readdir(deck)).filter((name) => name.startsWith('.bake-'))).toHaveLength(2);
	await expectPair('latest', next);
	await expectPair('last-passed', input);
});

it('게시 잠금 자리가 원본으로 가는 링크면 원본에 손대지 않고 게시를 거절한다', async () => {
	await publish(input);
	const lock = join(deck, '.publish.lock');
	await symlink(input.contentRoot, lock);
	const file = join(input.contentRoot, 'notes');
	await writeFile(file, '원본');
	await expect(publish({ ...input, inputHash: hash('b') })).rejects.toThrow('잠금');
	expect(await readFile(file, 'utf8')).toBe('원본');
	expect(await realpath(lock)).toBe(input.contentRoot);
	await expectPair('latest', input);
});

/** 실제 출력 경로로 파일을 만든 직후, 서버가 아직 결과를 받지 못한 상태에서 강제 종료한다. */
function interruptWriting(o: BakeStoreInput, both = true) {
	const url = new URL('../../src/slices/stage-build/', import.meta.url);
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import { withBakeStaging } from '${url.href}bake-store.server.ts';
		import { writeStaged } from '${url.href}bake-output.server.ts';
		import { writeFile } from 'node:fs/promises';
		import { join } from 'node:path';
		const input = ${JSON.stringify(o)};
		await withBakeStaging(input, async (dir) => {
			const source = { dir: input.cacheDir, files: ['index.html'] };
			await writeFile(join(input.cacheDir, 'index.html'), Buffer.alloc(1024 * 1024, 'x'));
			await writeStaged(dir, [], { ...source, mode: 'inline' });
			if (${both}) await writeStaged(dir, [], { ...source, mode: 'folder' });
			process.stdout.write(dir, () => process.kill(process.pid, 'SIGKILL'));
			await new Promise(() => {});
		}, () => true);
	`], { encoding: 'utf8', timeout: 10_000 });
	expect(child.signal, child.stderr).toBe('SIGKILL');
	return child.stdout;
}

it('복원과 다음 게시에서 강제 종료한 작업의 단일 파일과 두 형식만 회수한다', async () => {
	const stored = await publish(input);
	const partial = interruptWriting(input, false);
	const pair = interruptWriting(input);
	expect((await readFile(join(pair, 'deck.html'))).length).toBe(1024 * 1024);
	expect(await restoreBake(input)).toEqual(stored);
	for (const dir of [partial, pair]) await expect(realpath(dir)).rejects.toMatchObject({ code: 'ENOENT' });
	const more = interruptWriting(input);
	await publish({ ...input, inputHash: hash('b') }, false);
	await expect(realpath(more)).rejects.toMatchObject({ code: 'ENOENT' });
	await expectPair('last-passed', input);
});

function recoveryShelf() {
	return { dir: deck, prefix: '.bake-' + hash(JSON.stringify([input.hubRoot, input.contentRoot, input.id])) + '-' };
}

it.each(['작성 취소', '두 번째 출력 삭제', '게시 취소', '실패 뒤 편집'])('삭제 실패 시 소유 근거를 남기고 다음 서버가 다시 확인한다 (%s)', async (when) => {
	const stored = await publish(input);
	const url = new URL('../../src/slices/stage-build/', import.meta.url);
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import promises from 'node:fs/promises';
		import { syncBuiltinESMExports } from 'node:module';
		import { join } from 'node:path';
		import { withBakeStaging } from '${url.href}bake-store.server.ts';
		import { writeStaged } from '${url.href}bake-output.server.ts';
		const input = ${JSON.stringify(input)};
		let failed = false;
		const fail = (unlink) => (path) => {
			if (!path.endsWith('/${when === '두 번째 출력 삭제' ? 'deck.zip' : 'deck.html'}')) return unlink(path);
			failed = true;
			throw Object.assign(new Error('삭제 실패'), { code: 'EPERM' });
		};
		fs.unlinkSync = fail(fs.unlinkSync);
		promises.unlink = fail(promises.unlink);
		syncBuiltinESMExports();
		const output = await withBakeStaging(input, async (dir) => {
			const source = { dir: input.cacheDir, files: ['index.html'] };
			await promises.writeFile(join(input.cacheDir, 'index.html'), 'first');
			const htmlHash = await writeStaged(dir, [], { ...source, mode: 'inline' });
			const zipHash = await writeStaged(dir, [], { ...source, mode: 'folder' });
			return ${when === '게시 취소'} ? { htmlHash, zipHash, verdict: ${JSON.stringify(result(input).verdict)} } : null;
		}, () => true, () => false);
		console.log(JSON.stringify({ failed, output }));
	`], { encoding: 'utf8', timeout: 10_000 });
	expect(child.status, child.stderr).toBe(0);
	expect(JSON.parse(child.stdout)).toEqual({ failed: true, output: null });
	const names = await readdir(deck);
	const markers = names.filter((name) => name.startsWith('.work-'));
	expect(markers).toHaveLength(1);
	const job = markers[0].slice('.work-'.length);
	const path = join(deck, (when === '게시 취소' ? '.next-' : '.staging-') + job);
	const root = await realpath(path);
	const dir = join(root, 'latest');
	const html = join(dir, 'deck.html');
	if (when === '두 번째 출력 삭제') expect((await readdir(dir)).sort()).toEqual(['deck.zip', 'deck.zip.writer']);
	else if (when !== '게시 취소') expect(await readdir(dir)).toContain('deck.html.writer');
	if (when === '실패 뒤 편집') await writeFile(html, 'other');
	expect(await restoreBake(input)).toEqual(stored);
	if (when === '실패 뒤 편집') {
		expect(await readFile(html, 'utf8')).toBe('other');
		expect(await readdir(deck)).toEqual(names);
	} else {
		await expect(realpath(root)).rejects.toMatchObject({ code: 'ENOENT' });
		expect((await readdir(deck)).some((item) => item.includes(job))).toBe(false);
	}
});

it.each(['복원 전', '잠금 안 재검사 전'])('강제 종료 뒤 %s 같은 inode에 같은 크기로 덮어쓴 작업 전체를 보존한다', async (when) => {
	const stored = await publish(input);
	const dir = interruptWriting(input);
	const names = await readdir(dir);
	const target = join(dir, when === '복원 전' ? 'deck.html' : 'deck.zip');
	const edited = await readFile(target);
	edited[0] ^= 1;
	const edit = async () => {
		const handle = await open(target, 'r+');
		try {
			const before = await handle.stat({ bigint: true });
			await handle.write(edited, 0, 1, 0);
			expect(await stat(target, { bigint: true })).toMatchObject({ ino: before.ino, size: before.size });
		} finally {
			await handle.close();
		}
	};
	if (when === '복원 전') await edit();
	else await recoverBakeWork(recoveryShelf(), async () => {
		await edit();
		return new Set([await readlink(join(deck, '.current'))]);
	});
	expect(await restoreBake(input)).toEqual(stored);
	expect(await readdir(dir)).toEqual(names);
	expect((await readFile(target)).equals(edited)).toBe(true);
});

it.each(['쓰기 도중 종료', '쓰기 완료 직전 수정'])('%s 때 열린 파일의 내용이 확정되지 않으면 회수하지 않는다', async (when) => {
	const url = new URL('../../src/slices/stage-build/', import.meta.url);
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		import { join } from 'node:path';
		import { withBakeStaging } from '${url.href}bake-store.server.ts';
		import { writeStaged } from '${url.href}bake-output.server.ts';
		const input = ${JSON.stringify(input)};
		await withBakeStaging(input, async (dir) => {
			const stop = () => process.kill(process.pid, 'SIGKILL');
			fs.writeSync(1, dir);
			fs.createReadStream = async function* () {
				yield Buffer.from('first');
				if (${when === '쓰기 도중 종료'}) stop();
				fs.writeFileSync(join(dir, 'deck.html'), 'other');
			};
			syncBuiltinESMExports();
			await writeStaged(dir, [], { dir: input.cacheDir, files: ['index.html'], mode: 'inline' });
			stop();
		}, () => true);
	`], { encoding: 'utf8', timeout: 10_000 });
	expect(child.signal, child.stderr).toBe('SIGKILL');
	const html = join(child.stdout, 'deck.html');
	const bytes = when === '쓰기 도중 종료' ? 'first' : 'other';
	expect(await readFile(html, 'utf8')).toBe(bytes);
	expect(await restoreBake(input)).toBeNull();
	expect(await readFile(html, 'utf8')).toBe(bytes);
});

it('파일 내용이 같아도 작성 완료 뒤 수정 시각이 바뀐 출력은 남긴다', async () => {
	const dir = interruptWriting(input, false);
	const html = join(dir, 'deck.html');
	await writeFile(html, await readFile(html));
	await utimes(html, 1, 1);
	expect(await restoreBake(input)).toBeNull();
	expect(await realpath(html)).toBe(html);
});

it.each(['작성자 표식 재작성', '한 형식 이동'])('잠금 안 재검사 전에 %s 시 남은 파일을 회수하지 않는다', async (change) => {
	const dir = interruptWriting(input);
	const marker = join(dir, 'deck.html.writer');
	let changed = false;
	await recoverBakeWork(recoveryShelf(), async () => {
		if (change === '작성자 표식 재작성') {
			await writeFile(marker, await readFile(marker));
			await utimes(marker, 1, 1);
		} else {
			for (const name of ['deck.zip', 'deck.zip.writer']) await rename(join(dir, name), join(tmp.dir, name));
		}
		changed = true;
		return new Set();
	});
	expect(changed).toBe(true);
	expect(await readdir(dir)).toEqual(expect.arrayContaining(['deck.html', 'deck.html.writer']));
});

/** 시험이 띄운 프로세스가 작업을 시작했다는 한 줄을 기다리고, 실패해도 직접 띄운 프로세스만 종료한다. */
async function running(script: string, cleanups: (() => Promise<void>)[]): Promise<{ child: ChildProcessWithoutNullStreams; line: string }> {
	const child = spawn(process.execPath, ['--input-type=module', '-e', script], { detached: true });
	const ended = once(child, 'close');
	cleanups.push(async () => {
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
		await ended;
	});
	const output = once(child.stdout, 'data').then(([data]) => String(data).trim());
	const line = await Promise.race([output, ended.then(() => { throw new Error('시험 프로세스가 일찍 끝났다'); })]);
	return { child, line };
}

it('서버만 죽은 뒤에도 살아 있는 출력 자식을 보호하고 자식이 끝나야 회수한다', async () => {
	const stored = await publish(input);
	const url = new URL('../../src/slices/stage-build/', import.meta.url);
	const cleanups: (() => Promise<void>)[] = [];
	try {
		const server = await running(`
			import { withBakeStaging } from '${url.href}bake-store.server.ts';
			await withBakeStaging(${JSON.stringify(input)}, async (dir) => {
				console.log(dir);
				for await (const _ of process.stdin) {}
				return null;
			}, () => true);
		`, cleanups);
		const file = join(server.line, 'deck.html');
		const writer = await running(`
			import { writeStaged } from '${url.href}bake-output.server.ts';
			import { writeFile } from 'node:fs/promises';
			import { join } from 'node:path';
			const dir = ${JSON.stringify(input.cacheDir)};
			await writeFile(join(dir, 'index.html'), '쓰는 중');
			await writeStaged(${JSON.stringify(server.line)}, [], { dir, mode: 'inline', files: ['index.html'] });
			console.log('ready');
			for await (const _ of process.stdin) {}
		`, cleanups);
		expect(await restoreBake(input)).toEqual(stored);
		const killed = once(server.child, 'close');
		server.child.kill('SIGKILL');
		await killed;
		expect(await restoreBake(input)).toEqual(stored);
		expect(await readFile(file, 'utf8')).toBe('쓰는 중');
		const done = once(writer.child, 'close');
		writer.child.stdin.end();
		await done;
		expect(await restoreBake(input)).toEqual(stored);
		await expect(realpath(server.line)).rejects.toMatchObject({ code: 'ENOENT' });
	} finally {
		for (const close of cleanups.reverse()) await close();
	}
});

it('다른 서버가 게시하는 동안에는 복원만 하고 잠금을 얻은 뒤에 달라진 작업도 지우지 않는다', async () => {
	const stored = await publish(input);
	const dir = interruptWriting(input);
	const url = new URL('../../src/slices/stage-build/bake-publish-lock.server.ts', import.meta.url);
	const cleanups: (() => Promise<void>)[] = [];
	try {
		const server = await running(`
			import { withPublicationLock } from '${url.href}';
			await withPublicationLock(${JSON.stringify(deck)}, async () => {
				console.log('locked');
				for await (const _ of process.stdin) {}
			});
		`, cleanups);
		expect(server.line).toBe('locked');
		expect(await restoreBake(input)).toEqual(stored);
		expect(await realpath(dir)).toBe(dir);
		server.child.stdin.end();
		await once(server.child, 'close');
	} finally {
		for (const close of cleanups) await close();
	}
	const name = await readlink(join(deck, '.current'));
	const note = join(dir, 'notes.txt');
	await recoverBakeWork(recoveryShelf(), async () => {
		await writeFile(note, '보존');
		return new Set([name]);
	});
	expect(await readFile(note, 'utf8')).toBe('보존');
	expect(await realpath(join(dir, 'deck.zip'))).toBe(join(dir, 'deck.zip'));
	await unlink(note);
	expect(await restoreBake(input)).toEqual(stored);
	await expect(realpath(dir)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('기기가 다르거나 PID가 다시 쓰이거나 권한 오류로 종료를 확인할 수 없으면 작업을 남긴다', async () => {
	const stored = await publish(input);
	const dir = interruptWriting(input);
	const url = new URL('../../src/slices/stage-build/bake-store.server.ts', import.meta.url);
	for (const guard of [
		"os.hostname = () => '다른 기기'",
		'process.kill = () => true',
		"process.kill = () => { throw Object.assign(new Error('권한 없음'), { code: 'EPERM' }); }"
	]) {
		const restart = spawnSync(process.execPath, ['--input-type=module', '-e', `
			import os from 'node:os';
			import { syncBuiltinESMExports } from 'node:module';
			import { restoreBake } from '${url.href}';
			${guard};
			syncBuiltinESMExports();
			console.log(JSON.stringify(await restoreBake(${JSON.stringify(input)})));
		`], { encoding: 'utf8', timeout: 10_000 });
		expect(restart.status, restart.stderr).toBe(0);
		expect(JSON.parse(restart.stdout)).toEqual(stored);
		expect(await realpath(dir), guard).toBe(dir);
	}
	expect(await restoreBake(input)).toEqual(stored);
	await expect(realpath(dir)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('다른 허브·변경된 폴더·낯선 파일·링크·표식 오류가 있으면 전부 남기고 정상 판은 복원한다', async () => {
	const first = interruptWriting(input);
	expect(await restoreBake({ ...input, hubRoot: join(tmp.dir, 'other') })).toBeNull();
	expect(await realpath(first)).toBe(first);
	const stored = await publish(input);
	await expect(realpath(first)).rejects.toMatchObject({ code: 'ENOENT' });
	const source = join(input.contentRoot, '원본');
	await writeFile(source, '보존');
	for (const change of ['새 파일', '바꾼 폴더', '심볼릭 링크', '하드 링크', '표식 변경', '표식 교체', '표식 누락', '작성자 누락']) {
		const dir = interruptWriting(input);
		const job = basename(dirname(dir)).slice('.staging-'.length);
		const marker = join(deck, '.work-' + job);
		const html = join(dir, 'deck.html');
		const zip = join(dir, 'deck.zip');
		if (change === '새 파일') await writeFile(join(dir, 'notes.txt'), '메모');
		if (change === '바꾼 폴더') {
			await rename(dir, dir + '-old');
			await mkdir(dir);
			for (const name of await readdir(dir + '-old')) await rename(join(dir + '-old', name), join(dir, name));
		}
		if (change === '심볼릭 링크') {
			await unlink(html);
			await symlink(source, html);
		}
		if (change === '하드 링크') await link(html, join(tmp.dir, '보관'));
		if (change === '표식 변경') await writeFile(marker, '0'.repeat(64));
		if (change === '표식 교체') {
			await rename(marker, marker + '-old');
			await writeFile(marker, await readFile(marker + '-old'), { mode: 0o600 });
		}
		if (change === '표식 누락') await unlink(marker);
		if (change === '작성자 누락') await unlink(html + '.writer');
		const before = await readdir(dir);
		const bytes = await readFile(zip);
		expect(await restoreBake(input), change).toEqual(stored);
		expect(await readFile(zip), change).toEqual(bytes);
		expect(await readdir(dir), change).toEqual(before);
		expect(await readFile(source, 'utf8')).toBe('보존');
	}
	const clean = interruptWriting(input);
	expect(await restoreBake(input)).toEqual(stored);
	await expect(realpath(clean)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('덱 폴더가 교체되면 원래 작업을 옮겨 두어도 회수하지 않는다', async () => {
	const stored = await publish(input);
	const dir = interruptWriting(input);
	await rename(deck, deck + '-old');
	await mkdir(deck, { mode: 0o700 });
	for (const name of await readdir(deck + '-old')) await rename(join(deck + '-old', name), join(deck, name));
	expect(await restoreBake(input)).toEqual(stored);
	expect(await realpath(dir)).toBe(dir);
});

it('미게시 포인터와 같은 판이 최신·마지막 통과본이거나 포인터 자체가 교체됐으면 보존한다', async () => {
	const stored = await publish(input, false);
	const previous = await realpath(join(deck, 'latest'));
	const next = { ...input, inputHash: hash('b') };
	const run = competitor(next, true);
	expect(run.signal, run.stderr).toBe('SIGKILL');
	const pending = (await readdir(deck)).find((name) => name.startsWith('.next-'));
	if (!pending) throw new Error('중단된 판의 포인터가 없다');
	const pointer = join(deck, pending);
	const target = await readlink(pointer);
	const current = join(deck, '.current');
	const passed = join(dirname(previous), 'last-passed');
	await rename(previous, previous + '-old');
	await symlink(join(deck, target, 'latest'), previous);
	expect(await restoreBake(input)).toBeNull();
	await expectPair('latest', next);
	await unlink(previous);
	await rename(previous + '-old', previous);
	await symlink(join('..', target, 'latest'), passed);
	expect(await restoreBake(input)).toEqual(stored);
	await expectPair('last-passed', next);
	await unlink(passed);
	await unlink(current);
	await symlink(target, current);
	expect((await restoreBake(next))?.inputHash).toEqual(next.inputHash);
	await expectPair('latest', next);
	await unlink(current);
	await symlink(basename(dirname(previous)), current);
	await rename(pointer, pointer + '-old');
	await symlink(target, pointer);
	expect(await restoreBake(input)).toEqual(stored);
	expect(await realpath(pointer)).toBe(join(deck, target));
});

it('ZIP만 게시하면 허브와 ZIP의 검사만 모두 요구하고 다른 검증기에도 ZIP만 복사한다', async () => {
	const output = result(input);
	const comparison = output.verdict.comparison;
	comparison.checks = comparison.checks.filter(({ format }) => format !== 'inline');
	const writeZip = async (dir: string) => {
		await writeFile(join(dir, 'deck.zip'), 'zip-' + input.inputHash);
		return { ...output, htmlHash: null };
	};
	// 게시 직전 취소하면 HTML이 없는 작업도 표식을 대조해 회수한다.
	expect(await withBakeStaging(input, writeZip, () => true, () => false)).toBeNull();
	expect((await readdir(deck)).filter((name) => name.startsWith('.'))).toEqual([]);
	const record = await withBakeStaging(input, writeZip, () => true);
	expect(record).toMatchObject({ schema: 2, htmlHash: null });
	expect(parseBakeCompletion({ ...record, schema: 1 })).toBeNull();
	expect(parseBakeCompletion({ ...record, htmlHash: output.htmlHash })).toBeNull();
	expect(parseBakeCompletion({ ...record, verdict: result(input).verdict })).toBeNull();
	expect(await restoreBake(input)).toEqual(record);
	expect(await readPublishedHtml(input, 1024)).toBeNull();
	expect((await readdir(join(deck, 'last-passed'))).sort()).toEqual(['completion.json', 'deck.zip']);
	const other = { ...input, version: { ...version, browser: '124' } };
	const shared = await readBakeOutput(other);
	const dir = join(tmp.dir, 'other');
	await mkdir(dir);
	expect(await shared?.stageShared?.(dir, new AbortController().signal)).toMatchObject({ htmlHash: null, zipHash: output.zipHash });
	expect((await readdir(dir)).filter((file) => !file.endsWith('.writer'))).toEqual(['deck.zip']);
	comparison.checks.pop();
	expect(parseBakeCompletion({ ...record, verdict: output.verdict })).toBeNull();
	await writeFile(join(deck, 'latest/deck.html'), '다른 파일');
	expect(await restoreBake(input)).toBeNull();
});
