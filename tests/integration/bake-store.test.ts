import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rename, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { dataDirPath } from '../../src/platform/settings.server.ts';
import {
	parseBakeCompletion, restoreBake, withBakeStaging, type BakeComparisonJson, type BakeResultJson, type BakeStoreInput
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
		expect(bakeStatus(restored)).toEqual({ input: o.inputHash, state: ok ? 'ready' : 'failed', different: ok ? [] : [2] });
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
	const restart = run('console.log(JSON.stringify([await restoreBake(input), await restoreBake(next)]))');
	expect(restart.status, restart.stderr).toBe(0);
	expect(JSON.parse(restart.stdout)).toEqual([stored, null]);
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
