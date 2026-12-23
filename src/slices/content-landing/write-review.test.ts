/** 판을 대조하는 규칙과 겹친 조회를 모으는 규칙은 디스크 없이 확인한다. */
import { expect, it } from 'vitest';
import { createReviewReader, notice, reviewTag } from './write-review.server.ts';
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

it('진단이 시작된 뒤에 온 조회는 그 결과를 받지 않고 다음 진단 하나를 함께 기다린다', async () => {
	const old = notice('clean', '고치기 전');
	const fresh = notice('clean', '고친 뒤');
	const scans: PromiseWithResolvers<ReturnType<typeof notice>>[] = [];
	const read = createReviewReader(() => {
		const scan = Promise.withResolvers<ReturnType<typeof notice>>();
		scans.push(scan);
		return scan.promise;
	});
	const answer = async () => (await read(null)).json();
	const started = (count: number) => expect.poll(() => scans.length, { timeout: 5000 }).toBe(count);
	const early = answer();
	await started(1);
	// 첫 진단이 이미 파일을 읽었을 수 있다. 그 뒤에 고친 내용을 보려면 새 진단이 필요하다.
	const late = [answer(), answer()];
	scans[0].resolve(old);
	expect(await early).toEqual(old.body);
	const resting = answer();
	await started(2);
	scans[1].resolve(fresh);
	expect(await Promise.all([...late, resting])).toEqual([fresh.body, fresh.body, fresh.body]);
	expect(scans).toHaveLength(2);
});
