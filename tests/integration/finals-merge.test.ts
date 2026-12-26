/**
 * 최종본은 폴더째 합쳐야 한다. 파일마다 합치면 한쪽이 지운 최종본의 기록만 남는다. Git이 지운 덱과 새 최종본을 이름이 바뀐 파일로 짝지으면, 한쪽을
 * 고를 때 최종본의 파일까지 없어진다.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { abortCatchup, inspectCatchup, resolveCatchup, saveCatchup, startCatchup } from '../../src/slices/content-landing/catchup.server.ts';
import { finalDeck, listFinals, openStored } from '../../src/slices/content-landing/final-store.server.ts';
import { mergeCommits } from '../../src/slices/content-landing/land-merge.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { origin, syncService } from '../helpers/sync-service.ts';
import { deck, segment } from './changes-fixture.ts';
import { format } from './deck-save-fixture.ts';

vi.setConfig({ testTimeout: 120_000 });

/** 커밋 하나에 든 파일 모두다. */
type Files = Record<string, string>;
const page = '<!doctype html><title>구운 덱</title>';
const [spring, autumn] = ['2026-12-28-1a2b3c4d', '2026-12-29-5e6f7a8b'];
const at = (id: string, file: string) => 'finals/' + id + '/' + file;
const path = 'decks/talk/deck.json';
/** 최종본의 deck.json도 이 글이라, 덱을 지우면 Git이 최종본의 것과 짝짓는다. */
const talk = (title = '첫 글') => format({ ...deck(segment('a', title), segment('b'), segment('c'), segment('d')), id: 'talk' });
const final = (id: string, name: string, html = page): Files => ({
	[at(id, 'final.json')]: JSON.stringify({
		v: 1, id, name, made: id.slice(0, 10) + 'T05:12:33.000Z', deck: { id: 'talk', title: '발표' }, commit: 'a'.repeat(40),
		html: { sha256: createHash('sha256').update(html).digest('hex'), size: Buffer.byteLength(html) }, slides: 4, stops: 4
	}, null, '\t') + '\n',
	[at(id, 'deck.html')]: html, [at(id, 'deck.json')]: talk()
});
const article = { 'article.txt': '글\n' };

/** 갈라진 두 커밋을 만든다. crossed는 두 기기가 엇갈려 합친 이력으로, 엇갈리기 전의 두 쪽과 그 둘을 합친 것이 차례로 든다. */
async function fork(base: Files, ours: Files, theirs: Files, crossed?: [Files, Files, Files]) {
	const { dir, cleanup } = await tempDir('hub-finals-merge-');
	onTestFinished(cleanup);
	const root = join(dir, 'live');
	await mkdir(root);
	const git = async (...args: string[]) => (await gitIn(root)(...args)).trim();
	await git('init', '-q', '-b', 'main');
	const commit = async (files: Files, ...parents: string[]) => {
		await git('rm', '-rqf', '--cached', '--ignore-unmatch', '.');
		for (const name of ['decks', 'finals', 'article.txt']) await rm(join(root, name), { recursive: true, force: true });
		for (const [name, text] of Object.entries({ ...article, ...files })) {
			await mkdir(dirname(join(root, name)), { recursive: true });
			await writeFile(join(root, name), text);
		}
		await git('add', '-A');
		return git('commit-tree', await git('write-tree'), ...parents.flatMap((id) => ['-p', id]), '-m', '저장');
	};
	const from = await commit(base);
	const parents = [from, from];
	if (crossed) {
		const [first, second] = [await commit(crossed[0], from), await commit(crossed[1], from)];
		parents.splice(0, 2, await commit(crossed[2], first, second), await commit(crossed[2], second, first));
	}
	const commits = { ours: await commit(ours, parents[0]), theirs: await commit(theirs, parents[1]) };
	expect((await git('merge-base', '--all', commits.ours, commits.theirs)).split('\n')).toHaveLength(crossed ? 2 : 1);
	const list = (name: string) => git('ls-tree', '-r', name);
	return { dir, root, git, commit, commits, list, expected: async (files: Files) => list(await commit(files)) };
}

/** 두 방향으로 합쳐 본다. */
async function merged(...sides: Parameters<typeof fork>) {
	const f = await fork(...sides);
	const { ours, theirs } = f.commits;
	const results = [await mergeCommits({ root: f.root, ours, theirs }), await mergeCommits({ root: f.root, ours: theirs, theirs: ours })];
	return { ...f, results };
}

/** 최종본을 두 쪽이 다르게 바꾸지 않았으면 사람이 고를 것이 없다. */
const settled: [string, Files, Files, Files, Files][] = [
	['한쪽이 최종본을 보관하는 동안 다른 쪽이 그 덱을 고침',
		{ [path]: talk() }, { [path]: talk(), ...final(autumn, '봄 학회') }, { [path]: talk('고친 글') },
		{ [path]: talk('고친 글'), ...final(autumn, '봄 학회') }],
	['두 쪽이 같은 덱을 저마다 보관하고 지움',
		{ [path]: talk() }, final(autumn, '가을 학회'), final(spring, '봄 학회'), { ...final(spring, '봄 학회'), ...final(autumn, '가을 학회') }],
	['한쪽이 보관하고 덱을 지우는 동안 다른 쪽이 그 덱의 폴더에 파일을 더함',
		{ [path]: talk() }, final(autumn, '가을 학회'), { [path]: talk(), 'decks/talk/notes/new.md': '메모\n' },
		{ 'decks/talk/notes/new.md': '메모\n', ...final(autumn, '가을 학회') }],
	['한쪽이 이름을 고치는 동안 다른 쪽이 다른 최종본을 지움',
		{ ...final(spring, '봄 학회'), ...final(autumn, '가을 학회') }, { ...final(spring, '봄 학회 (최종)'), ...final(autumn, '가을 학회') },
		final(spring, '봄 학회'), final(spring, '봄 학회 (최종)')],
	['두 쪽이 같은 이름으로 고침',
		final(spring, '봄 학회'), { ...final(spring, '봄 학회 (최종)'), [path]: talk() }, final(spring, '봄 학회 (최종)'),
		{ ...final(spring, '봄 학회 (최종)'), [path]: talk() }]
];
/** 두 쪽이 다르게 바꾼 최종본은 폴더 하나로, 덱의 충돌은 덱의 이름으로 알린다. */
const crossed: [string, Files, Files, Files, string[]][] = [
	['이름을 고친 최종본을 다른 쪽이 지움', final(spring, '봄 학회'), final(spring, '봄 학회 (최종)'), {}, ['finals/' + spring]],
	['이름을 서로 다르게 고침', final(spring, '봄 학회'), final(spring, '봄 학회 1'), final(spring, '봄 학회 2'), ['finals/' + spring]],
	['한쪽은 기록을, 다른 쪽은 구운 파일을 고침',
		final(spring, '봄 학회'), final(spring, '봄 학회 (최종)'), { ...final(spring, '봄 학회'), [at(spring, 'deck.html')]: page + '\n' }, ['finals/' + spring]],
	['덱을 고치는 동안 다른 쪽이 그 덱을 보관하고 지움',
		{ [path]: talk() }, { [path]: talk('고친 글') }, final(autumn, '가을 학회'), [path]],
	['덱과 최종본을 모두 다르게 고침',
		{ [path]: talk(), ...final(spring, '봄 학회') }, { [path]: talk('라이브의 글'), ...final(spring, '봄 학회 (최종)') }, { [path]: talk('실험의 글') },
		[path, 'finals/' + spring]]
];

describe('두 커밋을 합칠 때', () => {
	it.each(settled)('%s: 두 쪽의 것이 폴더째 모두 들어간다', async (_, base, ours, theirs, expected) => {
		const { results, list, expected: files } = await merged(base, ours, theirs);
		for (const { commit, problem } of results) {
			expect(problem).toBeNull();
			expect(await list(commit ?? '')).toBe(await files(expected));
		}
	});

	it.each(crossed)('%s: 고를 것을 폴더나 덱으로 알린다', async (_, base, ours, theirs, paths) => {
		for (const result of (await merged(base, ours, theirs)).results) expect(result).toMatchObject({ commit: null, problem: 'merge', paths });
	});

	it('덱의 고침이 다른 버전에 붙으면, 최종본이 함께 바뀌었어도 그 덱을 짚는다', async () => {
		const cells = (id: 'A' | 'B', sub: string) =>
			({ scene: 'title', sceneVersion: 1, seed: 1, props: { title: '가-' + id, kicker: '머리', place: '광주', sub }, beats: [] });
		const versions = (used: 'A' | 'B', sub = '부제') => format({
			...deck(segment('a', '', {
				...cells(used, sub),
				takes: (['A', 'B'] as const).map((id) => ({ id, name: id, ...id === used ? { use: true } : cells(id, '부제') }))
			}), segment('b'), segment('c')), id: 'talk'
		});
		const f = await merged(
			{ [path]: versions('A'), ...final(spring, '봄 학회') }, { [path]: versions('B'), ...final(spring, '봄 학회 (최종)') },
			{ [path]: versions('A', '고침'), ...final(spring, '봄 학회'), ...final(autumn, '가을 학회') }
		);
		for (const result of f.results) {
			expect(result).toMatchObject({ commit: null, problem: 'merge', paths: [path], strays: [{ path, segments: ['a'], unread: false }] });
		}
		const { commit } = await mergeCommits({ root: f.root, ...f.commits, decks: 'lines' });
		const finals = { ...final(spring, '봄 학회 (최종)'), ...final(autumn, '가을 학회') };
		expect(await f.git('ls-tree', '-r', commit ?? '', 'finals/')).toBe(await f.git('ls-tree', '-r', await f.commit(finals), 'finals/'));
	});

	it('엇갈려 합친 이력에서는, 지웠다가 되살린 최종본을 다시 지우지 않는다', async () => {
		const [kept, gone] = [final(spring, '봄 학회'), { [path]: talk('고친 글') }];
		const { results, list, expected } = await merged(
			{ [path]: talk(), ...kept }, { ...gone, ...kept }, { ...gone, 'decks/talk/notes/new.md': '메모\n' },
			[{ [path]: talk() }, { ...gone, ...kept }, gone]
		);
		for (const { commit, problem } of results) {
			expect(problem).toBeNull();
			expect(await list(commit ?? '')).toBe(await expected({ ...gone, ...kept, 'decks/talk/notes/new.md': '메모\n' }));
		}
	});

	it('두 기기가 이름을 다르게 고친 뒤 엇갈려 합친 이력에서는, 한쪽이 지운 최종본을 되살리지 않고 묻는다', async () => {
		const [one, two] = [final(spring, '봄 학회 1'), final(spring, '봄 학회 2')];
		const history: [Files, Files, Files] = [one, two, one];
		const gone = await merged(final(spring, '봄 학회'), {}, { ...one, [path]: talk() }, history);
		for (const result of gone.results) expect(result).toMatchObject({ commit: null, problem: 'merge', paths: ['finals/' + spring] });

		const same = await merged(final(spring, '봄 학회'), one, { ...one, [path]: talk() }, history);
		for (const { commit, problem } of same.results) {
			expect(problem).toBeNull();
			expect(await same.list(commit ?? '')).toBe(await same.expected({ ...one, [path]: talk() }));
		}
	});

	it('이어지지 않는 두 이력을 저마다 합쳐 시작한 두 기기도 합친다', async () => {
		const f = await fork({}, {}, {});
		const roots = [await f.commit(final(spring, '봄 학회')), await f.commit({ [path]: talk() })];
		const both = { ...final(spring, '봄 학회'), [path]: talk() };
		const [here, there] = [await f.commit(both, ...roots), await f.commit(both, ...roots.toReversed())];
		const ours = await f.commit({ ...both, ...final(spring, '봄 학회 (최종)') }, here);
		const theirs = await f.commit({ ...both, [path]: talk('고친 글') }, there);
		const { commit } = await mergeCommits({ root: f.root, ours, theirs });
		expect(await f.list(commit ?? '')).toBe(await f.expected({ ...final(spring, '봄 학회 (최종)'), [path]: talk('고친 글') }));
	});

	it.each([
		['대신한 글자가 든 이름', Buffer.from('메모\uFFFD.txt')],
		['UTF-8이 아닌 이름', Buffer.from([0x6d, 0xff, 0x2e, 0x74, 0x78, 0x74])]
	])('%s의 파일이 곁에 있어도 최종본은 폴더째 합치고 그 파일은 그대로 둔다', async (_, name) => {
		const f = await fork(final(spring, '봄 학회'), {}, final(spring, '봄 학회 (최종)'));
		const direct = (args: string[], input?: Buffer) => execFileSync('git', args, { cwd: f.root, input });
		const beside = async (files: Files, ...parents: string[]) => {
			const plain = await f.commit(files);
			const entry = Buffer.concat([Buffer.from('100644 blob ' + await f.git('rev-parse', plain + ':article.txt') + '\t'), name, Buffer.from([0])]);
			const tree = direct(['mktree', '-z'], Buffer.concat([direct(['ls-tree', '-z', plain]), entry])).toString().trim();
			return f.git('commit-tree', tree, ...parents.flatMap((id) => ['-p', id]), '-m', '저장');
		};
		const raw = (commit: string) => direct(['ls-tree', '-r', '-z', commit]);
		const base = await beside(final(spring, '봄 학회'));
		const [gone, renamed] = [await beside({}, base), await beside(final(spring, '봄 학회 (최종)'), base)];
		const more = await beside({ ...final(spring, '봄 학회'), ...final(autumn, '가을 학회') }, base);
		expect(await mergeCommits({ root: f.root, ours: gone, theirs: renamed })).toMatchObject({ problem: 'merge', paths: ['finals/' + spring] });
		const { commit } = await mergeCommits({ root: f.root, ours: more, theirs: renamed });
		expect(raw(commit ?? '')).toEqual(raw(await beside({ ...final(spring, '봄 학회 (최종)'), ...final(autumn, '가을 학회') })));
	});

	it('merge-tree --write-tree가 없는 Git에서도 같은 답을 낸다', async () => {
		const real = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
		const f = await fork(settled[1][1], settled[1][2], settled[1][3]);
		const both = await fork(...sidesOf(crossed[4]));
		const bin = join(f.dir, 'bin');
		await mkdir(bin);
		await writeFile(join(bin, 'git'), `#!/bin/sh
case " $* " in
  *" merge-tree -h "*) echo "usage: git merge-tree <base-tree> <branch1> <branch2>" >&2; exit 129 ;;
  *" merge-tree "*) exit 128 ;;
esac
exec '${real}' "$@"
`, { mode: 0o755 });
		vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
		onTestFinished(() => { vi.unstubAllEnvs(); });
		const { commit } = await mergeCommits({ root: f.root, ...f.commits });
		expect(await f.list(commit ?? '')).toBe(await f.expected(settled[1][4]));
		expect(await mergeCommits({ root: both.root, ...both.commits })).toMatchObject({ problem: 'merge', paths: crossed[4][4] });
	});
});

function sidesOf([, base, ours, theirs]: (typeof crossed)[number]): [Files, Files, Files] {
	return [base, ours, theirs];
}

describe('실험이 라이브를 따라잡을 때', () => {
	/** ours는 실험이고 theirs는 라이브다. 파일을 고르는 화면과 명령이 쓰는 함수를 그대로 부른다. */
	async function catchup(...sides: Parameters<typeof fork>) {
		const f = await fork(...sides);
		const { ours, theirs } = f.commits;
		const root = join(f.dir, 'trial');
		await f.git('worktree', 'add', '-q', '-b', 'trial', root, ours);
		const git = async (...args: string[]) => (await gitIn(root)(...args)).trim();
		const target = { root, commonDir: join(f.root, '.git'), gitDir: await git('rev-parse', '--absolute-git-dir'), branch: 'trial' };
		const report = await inWriteQueue(() => startCatchup(target, ours, theirs));
		const resolve = (path: string, choice: 'ours' | 'theirs') => inWriteQueue(() => resolveCatchup(target, { path, choice }));
		const text = (name: string) => readFile(join(root, name), 'utf8');
		const pick = async (choice: 'ours' | 'theirs') => {
			for (const { path } of report.unresolved) expect((await resolve(path, choice)).problem).toBeNull();
			expect((await inWriteQueue(() => saveCatchup(target))).problem).toBeNull();
			expect(await git('status', '--porcelain')).toBe('');
			return f.list('trial');
		};
		return { ...f, target, trial: git, root, report, text, resolve, pick };
	}

	it.each([
		['이름을 고친 최종본을 라이브가 지움', 'delete', final(spring, '봄 학회 (최종)'), {}],
		['지운 최종본의 이름을 라이브가 고침', 'delete', {}, final(spring, '봄 학회 (최종)')],
		['이름을 서로 다르게 고침', 'rename', final(spring, '봄 학회 1'), final(spring, '봄 학회 2')]
	])('%s: 폴더 하나를 한 번에 고르고, 고르기 전에는 실험의 것을 둔다', async (_, kind, ours, theirs) => {
		for (const choice of ['ours', 'theirs'] as const) {
			const f = await catchup(final(spring, '봄 학회'), ours, theirs);
			expect(f.report).toMatchObject({ problem: null, unresolved: [{ path: at(spring, 'final.json'), kind }] });
			expect(await inspectCatchup(f.target)).toEqual(f.report);
			expect(await f.trial('status', '--porcelain')).toBe('');
			expect(await f.pick(choice)).toBe(await f.expected(choice === 'ours' ? ours : theirs));
		}
	});

	it('엇갈려 합친 이력에서도 고른 쪽의 폴더가 통째로 남는다', async () => {
		const [one, two] = [final(spring, '봄 학회 1'), final(spring, '봄 학회 2')];
		for (const choice of ['ours', 'theirs'] as const) {
			const f = await catchup(final(spring, '봄 학회'), {}, one, [one, two, one]);
			expect(f.report.unresolved).toEqual([{ path: at(spring, 'final.json'), kind: 'delete' }]);
			expect(await f.pick(choice)).toBe(await f.expected(choice === 'ours' ? {} : one));
		}
	});

	it('고르다가 그만두면 실험이 처음 그대로다', async () => {
		const ours = { [path]: talk('실험의 글'), ...final(spring, '봄 학회 (최종)') };
		const f = await catchup({ [path]: talk(), ...final(spring, '봄 학회') }, ours, { [path]: talk('라이브의 글'), ...final(autumn, '가을 학회') });
		expect(f.report.unresolved.map(({ path }) => path)).toEqual([path, at(spring, 'final.json')]);
		expect(await f.text(at(autumn, 'deck.json'))).toBe(talk());
		expect((await f.resolve(at(spring, 'final.json'), 'theirs')).problem).toBeNull();
		expect(existsSync(join(f.root, at(spring, 'deck.html')))).toBe(false);
		expect((await inWriteQueue(() => abortCatchup(f.target))).problem).toBeNull();
		expect(await f.trial('status', '--porcelain')).toBe('');
		expect(await f.list('trial')).toBe(await f.expected(ours));
	});

	it('덱의 충돌은 덱만 고르고, 표시에는 라이브의 커밋을 적는다', async () => {
		const edited = { [path]: talk('실험의 글') };
		const kept = final(autumn, '가을 학회');
		const text = await catchup({ [path]: talk() }, edited, { [path]: talk('라이브의 글'), ...kept });
		expect(text.report.unresolved).toEqual([{ path, kind: 'text' }]);
		expect((await text.text(path)).match(/^(?:<|=|>){7}.*$/gm)).toEqual(['<<<<<<< HEAD', '=======', '>>>>>>> ' + text.commits.theirs]);
		expect(await text.pick('theirs')).toBe(await text.expected({ [path]: talk('라이브의 글'), ...kept }));

		for (const choice of ['ours', 'theirs'] as const) {
			const gone = await catchup({ [path]: talk() }, edited, kept);
			expect(gone.report.unresolved).toEqual([{ path, kind: 'delete' }]);
			expect(await gone.pick(choice)).toBe(await gone.expected(choice === 'ours' ? { ...edited, ...kept } : kept));
		}
	});

	it('구운 파일에 충돌 표시와 같은 줄이 있어도 한쪽을 고를 수 있다', async () => {
		const html = page + '<pre>\n<<<<<<< HEAD\n=======\n</pre>';
		const f = await catchup(final(spring, '봄 학회', html), final(spring, '봄 학회 1', html), final(spring, '봄 학회 2', html));
		expect(await f.pick('theirs')).toBe(await f.expected(final(spring, '봄 학회 2', html)));
	});
});

describe('두 기기를 동기화할 때', () => {
	/** 두 기기가 base를 함께 가진 채로, 다른 기기가 먼저 올리고 이 기기가 동기화한다. null은 지운 폴더다. */
	async function devices(base: Files, here: Record<string, string | null>, there: Record<string, string | null>) {
		const f = await syncService();
		const put = async (root: string, files: Record<string, string | null>) => {
			for (const [name, text] of Object.entries(files)) {
				if (text === null) await rm(join(root, name), { recursive: true });
				else {
					await mkdir(dirname(join(root, name)), { recursive: true });
					await writeFile(join(root, name), text);
				}
			}
			await gitIn(root)('add', '-A');
			await gitIn(root)('commit', '-qm', '저장');
		};
		await put(f.first, base);
		await f.a('push', '-q', 'origin', 'main');
		await f.b('pull', '-q', '--ff-only', 'origin', 'main');
		await put(f.first, here);
		await put(f.second, there);
		await f.b('push', '-q', 'origin', 'HEAD:refs/heads/main');
		const server = f.open();
		/** 화면에서 누르는 것과 같은 요청이다. */
		const browse = async (name: string, input?: object) => {
			const get = async () => {
				const response = await server.browserExperiments(new Request(origin + '/api/experiments?name=' + name));
				return { status: response.status, tag: response.headers.get('etag') ?? '', body: await response.json() };
			};
			const seen = await get();
			if (!input) return seen;
			const response = await server.browserExperiments(new Request(origin + '/api/experiments', {
				method: 'POST', headers: { origin, 'content-type': 'application/json', 'if-match': seen.tag }, body: JSON.stringify({ name, ...input })
			}));
			return { status: response.status, tag: '', body: await response.json() };
		};
		const finals = async (root: string) => {
			const { finals, unreadable } = await listFinals(await openStored(root, ['finals', 'decks']));
			expect(unreadable).toEqual([]);
			for (const { record } of finals) expect(await finalDeck(root, 'HEAD', record.id)).toHaveProperty('text', talk());
			return finals.map(({ record }) => record.name);
		};
		return { ...f, server, browse, finals };
	}

	it.each([
		['ours', '실험', []],
		['theirs', '라이브', ['봄 학회 (최종)']]
	] as const)('이름을 고친 최종본을 다른 기기가 지웠으면 이름으로 알리고, %s(%s)를 고른 대로 두 기기에 남는다', async (choice, _, names) => {
		const f = await devices(
			{ [path]: talk(), ...final(spring, '봄 학회') }, { [at(spring, 'final.json')]: final(spring, '봄 학회 (최종)')[at(spring, 'final.json')] },
			{ ['finals/' + spring]: null }
		);
		const { stage, experiment } = await f.server.run();
		expect(stage).toBe('conflict');
		const name = experiment ?? '';
		expect((await f.browse(name, { action: 'catchup' })).status).toBe(200);
		const { body: { items } } = await f.browse(name);
		expect(items).toMatchObject([{ label: '최종본 「봄 학회 (최종)」, 실험에서 삭제함', kind: 'delete' }]);
		for (const input of [{ action: 'resolve', item: items[0].id, choice }, { action: 'finish' }, { action: 'land' }]) {
			expect(await f.browse(name, input), input.action).toMatchObject({ status: 200 });
		}
		expect(await f.finals(f.first)).toEqual(names);
		expect((await f.server.run()).stage).toBe('done');
		await f.b('pull', '-q', '--ff-only', 'origin', 'main');
		expect(await f.finals(f.second)).toEqual(names);
	});

	it('이름을 서로 다르게 고쳤으면 두 이름을 함께 알린다', async () => {
		const renamed = (name: string) => ({ [at(spring, 'final.json')]: final(spring, name)[at(spring, 'final.json')] });
		const f = await devices({ [path]: talk(), ...final(spring, '봄 학회') }, renamed('이 기기의 이름'), renamed('다른 기기의 이름'));
		const { experiment } = await f.server.run();
		await f.browse(experiment ?? '', { action: 'catchup' });
		expect((await f.browse(experiment ?? '')).body.items).toMatchObject([{ label: '최종본 「다른 기기의 이름」, 라이브에서는 「이 기기의 이름」', kind: 'rename' }]);
	});

	it('이 기기가 보관하고 지운 덱을 다른 기기가 고쳤으면, 고친 덱을 골라도 최종본이 그대로 남는다', async () => {
		const f = await devices({ [path]: talk() }, { 'decks/talk': null, ...final(autumn, '가을 학회') }, { [path]: talk('다른 기기의 글') });
		const { experiment } = await f.server.run();
		const name = experiment ?? '';
		await f.browse(name, { action: 'catchup' });
		const { body: { items } } = await f.browse(name);
		expect(items).toMatchObject([{ label: '덱 talk', kind: 'delete' }]);
		for (const input of [{ action: 'resolve', item: items[0].id, choice: 'ours' }, { action: 'finish' }, { action: 'land' }]) {
			expect(await f.browse(name, input), input.action).toMatchObject({ status: 200 });
		}
		expect(await f.finals(f.first)).toEqual(['가을 학회']);
		expect(await readFile(join(f.first, path), 'utf8')).toBe(talk('다른 기기의 글'));
	});
});
