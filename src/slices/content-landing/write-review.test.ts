/** 판을 대조하는 규칙과 겹친 조회를 모으는 규칙은 디스크 없이 확인한다. */
import { expect, it } from 'vitest';
import { createFirstBuildReads } from './first-build-read.server.ts';
import { createReviewReader, diagnose, notice, reviewTag } from './write-review.server.ts';
import type { WriteTransaction } from './transaction.server.ts';
import type { WriteInspection } from './write.wire.ts';

/** 경로가 서로 다른 두 파일 중 하나는 삭제하고 하나는 실행 가능하게 바꾼다. */
function edits(): WriteInspection {
	const paths = ['decks/demo/deck.json', 'decks/pages/deck.json'];
	return {
		head: 'a'.repeat(40), paths, problem: 'external',
		changes: [{ path: paths[0], bytes: new Uint8Array([0, 1]), mode: '100755' }, { path: paths[1], bytes: null }]
	};
}

it('같은 변경도 HEAD·경로·모드·한 바이트·부재 중 한 가지가 달라지면 다른 확인을 요구한다', () => {
	const original = reviewTag(edits(), false);
	expect(original).toMatch(/^"[0-9a-f]{64}"$/);
	const commit = edits();
	commit.head = 'b'.repeat(40);
	const path = edits();
	path.changes[0].path = path.paths[0] = 'decks/another/deck.json';
	const mode = edits();
	mode.changes[0].mode = '100644';
	const empty = edits();
	empty.changes[1].bytes = new Uint8Array();
	empty.changes[1].mode = '100644';
	for (const input of [commit, path, mode, empty]) {
		expect(reviewTag(input, false)).toBeTruthy();
		expect(reviewTag(input, false)).not.toBe(original);
	}
	const tags = new Set<string | null>();
	for (let byte = 0; byte < 256; byte++) {
		const input = edits();
		input.changes[0].bytes = new Uint8Array([0, byte]);
		tags.add(reviewTag(input, false));
	}
	expect(tags.size).toBe(256);
	expect(tags.has(null)).toBe(false);
	expect(tags.has(original)).toBe(true);
});

it('불완전한 변경 목록, 알 수 없는 모드와 중단 기록에는 확인 태그를 주지 않는다', () => {
	const missing = edits();
	missing.changes.pop();
	const duplicate = edits();
	duplicate.changes[1].path = duplicate.changes[0].path;
	const missingMode = edits();
	delete missingMode.changes[0].mode;
	const deletion = edits();
	deletion.changes[1].mode = '100644';
	const journal = edits();
	journal.problem = 'journal';
	const extra = edits();
	extra.paths.push('other');
	for (const invalid of [missing, duplicate, missingMode, deletion, journal, extra]) {
		expect(reviewTag(invalid, true)).toBeNull();
	}
});

it.each([
	['finals/2026-12-28-1a2b3c4d/final.json', true], ['finals/2026-12-28-1a2b3c4d/deck.html', true], ['finals/2026-12-28-1a2b3c4d/deck.json', true],
	['finals/2026-12-28-1a2b3c4d/cover.webp', true], ['finals/2026-12-28-1a2b3c4d/memo.txt', false], ['finals/2026-12-28-1a2b3c4d/cover.svg', false],
	['finals/2026-12-28-1a2b3c4d/old/deck.json', false], ['finals/talk/final.json', false], ['finals/final.json', false]
])('최종본은 허브가 만드는 파일만 검토한다 (%s)', (path, visible) => {
	const input = edits();
	input.changes[1].path = input.paths[1] = path;
	expect(reviewTag(input, false) !== null).toBe(visible);
});

it('시험 자원은 시험 허가가 있을 때만 검토하고 사적인 파일 경로가 섞이면 전체를 보류한다', () => {
	const input = edits();
	input.paths[0] = input.changes[0].path = 'write-tests/one.json';
	expect(reviewTag(input, false)).toBeNull();
	expect(reviewTag(input, true)).not.toBeNull();
	for (const path of [
		'.env', 'decks/demo/key.pem', 'scenes/x/.env', 'outside', 'decks/../deck.json', '/decks/x/deck.json',
		'scenes/_shared/.private/key.ts', 'scenes/_shared/config.json', 'scenes/_shared/node_modules/lib.ts',
		'themes/dark/.secret.ttf', 'themes/dark/fonts/key.pem', 'themes/dark/../other/secret.woff2'
	]) {
		input.paths[0] = input.changes[0].path = path;
		expect(reviewTag(input, true)).toBeNull();
	}
});

it('공식 장면 진입점과 공용 코드, 테마 글꼴과 라이선스 파일을 검토할 수 있다', () => {
	const input = edits();
	for (const path of [
		'scenes/chart/mount.ts', 'scenes/chart/Scene.svelte', 'scenes/chart/scene.ts', 'scenes/chart/preview.json',
		'scenes/_shared/axes/ticks.ts', 'scenes/_shared/Axis.svelte', 'scenes/_shared/layout.css', 'scenes/_shared/draw.js',
		'themes/deck/Brand.woff', 'themes/deck/fonts/mono-v1.woff2', 'themes/deck/fonts/brand/font.otf',
		'themes/deck/fonts/brand/OFL.txt', 'themes/deck/fonts/LICENSE'
	]) {
		input.paths[0] = input.changes[0].path = path;
		expect(reviewTag(input, false), path).toBeTruthy();
	}
});

/** 검토할 수 없는 판은 파일을 읽지 않고 답한다. */
const judge = async (snapshot: Partial<WriteInspection>) => {
	const inspection: WriteInspection = { head: 'a'.repeat(40), paths: [], changes: [], problem: 'external', ...snapshot };
	const unused = () => { throw new Error('진단만 하는데 저장소를 건드렸다'); };
	const tx: WriteTransaction = {
		inspect: async () => inspection, read: unused, head: unused, prepareRecovery: unused, recover: unused, save: unused, apply: unused, resolveExternal: unused
	};
	return (await diagnose(tx, false)).body;
};
const decks = (count: number) => Array.from({ length: count }, (_, i) => `decks/deck-${i}/deck.json`);

it('32개를 넘으면 전체 개수와 보일 수 있는 앞의 이름, 할 일을 알리고 확인할 판은 주지 않는다', async () => {
	const body = await judge({ paths: ['.env', ...decks(35)] });
	expect(body).toEqual({ state: 'blocked', message: expect.any(String), changes: [], files: { count: 36, names: decks(5) } });
	expect(body.message).toContain('바뀐 파일이 36개');
	expect(body.message).toContain('git status');
	expect(JSON.stringify(body)).not.toContain('.env');
});

it('검토하지 않는 종류나 읽지 못한 파일이 섞이면 이름 없이 개수와 할 일만 알린다', async () => {
	const mixed = await judge({ paths: ['notes/private.md', ...decks(2)] });
	expect(mixed).toEqual({ state: 'blocked', message: expect.stringContaining('3개 가운데 1개'), changes: [], files: { count: 3, names: [] } });
	expect(JSON.stringify(mixed)).not.toContain('private');
	expect(await judge({ paths: decks(1) })).toMatchObject({ state: 'blocked', files: { count: 1, names: [] } });
	// 목록조차 읽지 못했으면 개수를 지어내지 않는다.
	expect(await judge({})).not.toHaveProperty('files');
});

/** 쓰기 큐처럼 앞일이 끝난 뒤 하나씩 실행한다. 진단은 몇 번째인지를 답하므로 조회가 어느 결과를 받았는지 본문으로 안다. */
function review(inspect: (scan: number) => Promise<void> = async () => {}) {
	const scans: { began: number; ended: number }[] = [];
	let tail: Promise<unknown> = Promise.resolve();
	const queue = {
		refused: false,
		run<T>(job: () => Promise<T>) {
			if (queue.refused) return Promise.reject(new Error('큐가 받지 않았다'));
			const result = tail.then(job);
			tail = result.catch(() => {});
			return result;
		}
	};
	const read = createReviewReader((job) => queue.run(job), async () => {
		const scan = { began: performance.now(), ended: 0 };
		const number = scans.push(scan);
		try {
			await inspect(number);
		} finally {
			scan.ended = performance.now();
		}
		return notice('clean', String(number));
	});
	return { scans, queue, answer: async () => (await read(null)).json() };
}

const answered = (scan: number) => notice('clean', String(scan)).body;

it('진단이 파일을 읽기 시작한 뒤에 온 조회는 그 결과를 받지 않고 다음 진단 하나를 함께 기다린다', async () => {
	const finish = Promise.withResolvers<void>();
	const { scans, queue, answer } = review(async (scan) => { if (scan === 1) await finish.promise; });
	const early = answer();
	await expect.poll(() => scans.length, { timeout: 5000 }).toBe(1);
	const late = [answer(), answer()];
	finish.resolve();
	// 타이머가 울릴 틈 없이 마이크로태스크만 비운다. 앞 진단은 끝났고 다음 진단은 아직 쉬고 있다.
	await new Promise((done) => { process.nextTick(done); });
	expect(scans[0].ended).toBeGreaterThan(0);
	// 쉬는 동안 온 조회도 다음 진단에 합류하고, 다른 요청은 큐를 바로 쓸 수 있다.
	late.push(answer());
	await queue.run(async () => {});
	expect(scans).toHaveLength(1);
	expect(await early).toEqual(answered(1));
	expect(await Promise.all(late)).toEqual([answered(2), answered(2), answered(2)]);
	expect(scans).toHaveLength(2);
	// 타이머는 1ms 안팎으로 이르게 울릴 수 있다.
	expect(scans[1].began - scans[0].ended).toBeGreaterThan(490);
});

it('쓰기 큐에서 차례를 기다리는 진단에는 뒤에 온 조회도 합류한다', async () => {
	const release = Promise.withResolvers<void>();
	const { scans, queue, answer } = review();
	const writing = queue.run(() => release.promise);
	const early = answer();
	// 첫 조회가 큐에 줄을 선 뒤에 온다.
	await new Promise((done) => { setImmediate(done); });
	const late = answer();
	expect(scans).toHaveLength(0);
	release.resolve();
	await writing;
	expect(await Promise.all([early, late])).toEqual([answered(1), answered(1)]);
	expect(scans).toHaveLength(1);
});

it('설치를 기다리는 동안에는 새 대조에 합류하고 그 대조가 시작된 뒤에는 다음 판을 함께 읽는다', async () => {
	const installing = Promise.withResolvers<void>();
	const installed = Promise.withResolvers<void>();
	const comparing = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const reads = createFirstBuildReads(() => () => {
		installing.resolve();
		return installed.promise;
	}, new AbortController().signal);
	let scans = 0;
	const read = createReviewReader(reads.read, async (_, turn) => {
		const number = ++scans;
		if (turn?.defer(edits())) return null;
		if (number === 2) {
			comparing.resolve();
			await finish.promise;
		}
		return notice('clean', String(number));
	});
	const answer = async () => (await read(null)).json();
	const first = answer();
	await installing.promise;
	const joined = answer();
	installed.resolve();
	await comparing.promise;
	const later = [answer(), answer()];
	finish.resolve();
	expect(await Promise.all([first, joined, ...later])).toEqual([answered(2), answered(2), answered(3), answered(3)]);
	expect(scans).toBe(3);
});

it('진단이 실패하거나 시작하지 못해도 그 조회만 막히고 뒤에 온 조회는 새로 진단한다', async () => {
	const { scans, queue, answer } = review(async (scan) => { if (scan === 1) throw new Error('읽지 못했다'); });
	expect(await answer()).toMatchObject({ state: 'blocked' });
	expect(await answer()).toEqual(answered(2));
	queue.refused = true;
	expect(await answer()).toMatchObject({ state: 'blocked' });
	expect(scans).toHaveLength(2);
	queue.refused = false;
	expect(await answer()).toEqual(answered(3));
});
