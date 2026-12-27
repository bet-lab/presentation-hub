// 덱을 마지막으로 고친 때. 임시 Git 저장소에서 커밋의 때, 커밋 전 파일의 때, 되돌린 덱, Git을 다시 부르지 않는 것을 본다.
import { execFile } from 'node:child_process';
import { chmod, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listDecks, listDecksForScreen, listSlides } from '../../src/apps/decks.server.ts';
import { bornIn } from '../../src/slices/deck-catalog/index.server.ts';
import { tempDir } from '../helpers/build.ts';

const run = promisify(execFile);
const scenes = { scenes: [] };
const DAY = 86_400_000;
const START = Date.parse('2026-12-01T00:00:00Z');

let content: { dir: string; cleanup(): Promise<void> };
beforeEach(async () => { content = await tempDir('ph-edit-times-'); });
afterEach(async () => {
	vi.unstubAllEnvs();
	await content.cleanup();
});

const git = (args: string[], at = START) => run('git', [
	'-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args
], { cwd: content.dir, env: { ...process.env, GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() } });

const fileOf = (id: string) => join(content.dir, 'decks', id, 'deck.json');
const put = async (id: string, title: string) => {
	await mkdir(join(content.dir, 'decks', id), { recursive: true });
	await writeFile(fileOf(id), JSON.stringify({ v: 1, id, title, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] }));
};
const commit = async (at: number) => {
	await git(['add', '-A'], at);
	await git(['commit', '-q', '-m', 'x'], at);
};
const times = async () => Object.fromEntries(
	(await listDecksForScreen({ contentRoot: content.dir, scenes })).decks.map(({ id, edited }) => [id, edited])
);

describe('덱을 고친 때', () => {
	it('커밋한 덱은 지금 내용을 담은 커밋의 때이고, 같은 폴더의 다른 파일만 바뀐 커밋은 세지 않는다', async () => {
		await git(['init', '-q', '-b', 'main']);
		await put('one', '첫째');
		await put('two', '둘째');
		await commit(START);
		await put('two', '둘째를 고침');
		await commit(START + DAY);
		await writeFile(join(content.dir, 'decks/one/record.md'), '기록');
		await commit(START + 2 * DAY);
		// 파일의 때는 커밋의 때와 다르다. 새로 받은 사본에서는 모든 파일이 지금 바뀐 것으로 적힌다
		expect(await times()).toEqual({ one: START, two: START + DAY });
	});

	it('커밋하지 않은 편집과 새 덱은 파일이 바뀐 때이고, 커밋한 뒤에는 커밋의 때다', async () => {
		await git(['init', '-q', '-b', 'main']);
		await put('one', '첫째');
		await commit(START);
		expect(await times()).toEqual({ one: START });
		await put('one', '고치는 중');
		await put('new', '새 덱');
		await utimes(fileOf('one'), new Date(START + 3 * DAY), new Date(START + 3 * DAY));
		await utimes(fileOf('new'), new Date(START + 4 * DAY), new Date(START + 4 * DAY));
		expect(await times()).toEqual({ one: START + 3 * DAY, new: START + 4 * DAY });
		await commit(START + 5 * DAY);
		expect(await times()).toEqual({ one: START + 5 * DAY, new: START + 5 * DAY });
	});

	it('지웠다가 되돌린 덱은 지우기 전에 고친 때를 지킨다', async () => {
		await git(['init', '-q', '-b', 'main']);
		await put('one', '첫째');
		await put('two', '둘째');
		await commit(START);
		await rm(join(content.dir, 'decks/one'), { recursive: true });
		await commit(START + DAY);
		await put('one', '첫째');
		await commit(START + 2 * DAY);
		expect(await times()).toEqual({ one: START, two: START });
		// 앞 내용으로 되돌린 저장은 고친 것이다
		await put('two', '다르게');
		await commit(START + 3 * DAY);
		await put('two', '둘째');
		await commit(START + 4 * DAY);
		expect(await times()).toEqual({ one: START, two: START + 4 * DAY });
	});

	it('두 갈래가 함께 고친 덱을 합친 커밋도 고친 때로 센다', async () => {
		await git(['init', '-q', '-b', 'main']);
		await put('one', '첫째');
		await commit(START);
		await git(['switch', '-q', '-c', 'side']);
		await put('one', '왼쪽');
		await commit(START + DAY);
		await git(['switch', '-q', 'main']);
		await put('one', '오른쪽');
		await commit(START + 2 * DAY);
		await git(['merge', '-q', 'side'], START + 3 * DAY).catch(() => undefined);
		await put('one', '왼쪽과 오른쪽');
		await commit(START + 3 * DAY);
		expect(await times()).toEqual({ one: START + 3 * DAY });
	});

	it('Git 저장소가 아니거나 커밋이 하나도 없으면 파일이 바뀐 때다', async () => {
		await put('one', '첫째');
		await utimes(fileOf('one'), new Date(START), new Date(START));
		expect(await times()).toEqual({ one: START });
		await git(['init', '-q', '-b', 'main']);
		expect(await times()).toEqual({ one: START });
	});

	it('덱이 몇 개든 Git은 한 번만 부르고, 바뀐 덱이 없으면 부르지 않는다', async () => {
		await git(['init', '-q', '-b', 'main']);
		for (const id of ['a', 'b', 'c', 'd']) await put(id, id);
		await commit(START);
		// 부른 횟수를 세는 git을 길의 맨 앞에 둔다
		const bin = await tempDir('ph-git-count-');
		try {
			const calls = join(bin.dir, 'calls');
			await writeFile(calls, '');
			const real = (await run('/usr/bin/which', ['git'])).stdout.trim();
			await writeFile(join(bin.dir, 'git'), `#!/bin/sh\necho call >> '${calls}'\nexec '${real}' "$@"\n`);
			await chmod(join(bin.dir, 'git'), 0o755);
			vi.stubEnv('PATH', bin.dir + delimiter + process.env.PATH);
			const count = async () => (await run('/bin/cat', [calls])).stdout.split('call').length - 1;
			expect(await times()).toEqual({ a: START, b: START, c: START, d: START });
			expect(await count()).toBe(1);
			await times();
			expect(await count()).toBe(1);
			await put('b', '고침');
			await git(['add', '-A']);
			const before = await count();
			await times();
			expect(await count()).toBe(before + 1);
		} finally {
			await bin.cleanup();
		}
	});

	it('이름을 쓰기 시작한 커밋은 내용을 고쳐도 그대로이고, 내용이 같은 다른 덱이 이름을 이어 쓰면 달라진다', async () => {
		const since = async () => Object.fromEntries(
			(await listSlides({ contentRoot: content.dir, scenes, generation: undefined })).decks.map((deck) => [deck.id, deck.since])
		);
		const move = async (from: string, to: string) => {
			await rm(join(content.dir, 'decks', from), { recursive: true });
			await put(to, '같은 제목');
		};
		await git(['init', '-q', '-b', 'main']);
		await put('one', '같은 제목');
		await put('two', '같은 제목');
		await commit(START);
		const first = await since();
		expect(first.one).toMatch(/^[0-9a-f]{40}$/);
		await put('one', '고친 제목');
		await commit(START + DAY);
		await put('one', '같은 제목');
		await commit(START + 2 * DAY);
		expect(await since()).toEqual(first);
		// 커밋하기 전에도 어느 덱인지는 안다
		await put('one', '고치는 중');
		expect(await since()).toEqual(first);
		await put('one', '같은 제목');
		await move('one', 'archive');
		await commit(START + 3 * DAY);
		await move('two', 'one');
		await commit(START + 4 * DAY);
		const after = await since();
		expect(Object.keys(after).sort()).toEqual(['archive', 'one']);
		expect(after.one).toMatch(/^[0-9a-f]{40}$/);
		expect(after.one).not.toBe(first.one);

		const headNow = async () => (await git(['rev-parse', 'HEAD'])).stdout.trim();
		const same = async (seen = '') => bornIn(content.dir, { id: 'one', since: seen, head: await headNow() });
		expect([await same(after.one), await same(first.one)]).toEqual([true, false]);
		// 이름을 이어 쓰기 전의 커밋으로 돌아가면 그 이름은 다시 앞 덱의 것이다
		await git(['reset', '-q', '--hard', 'HEAD~2']);
		expect([await same(after.one), await same(first.one)]).toEqual([false, true]);
	});

	it('쓰기 검사가 쓰는 목록에는 때를 싣지 않는다', async () => {
		await put('one', '첫째');
		expect((await listDecks({ contentRoot: content.dir, scenes })).decks[0]).not.toHaveProperty('edited');
	});
});
