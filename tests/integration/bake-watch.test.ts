import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, linkSync, mkdirSync, renameSync, statSync, symlinkSync, unlinkSync, utimesSync, watch, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { deckTags, watchBakeInputs, type BakeChangeJson } from '../../src/slices/stage-build/bake-watch.server.ts';
import { mediaStamp } from '../../src/slices/stage-build/live-input.server.ts';
import { DEFAULT_WATCH_MODE, type WatchMode } from '../../src/slices/stage-build/tree-watch.server.ts';
import { tempDir } from '../helpers/build.ts';

// 실제 감시 손잡이에 파일 이름 없는 알림과 운영체제 오류를 보낸다.
vi.mock('node:fs', async (importOriginal) => {
	const fs = await importOriginal<typeof import('node:fs')>();
	return { ...fs, watch: vi.fn(fs.watch) };
});

const HASH = 'ab'.repeat(32);
const OTHER = 'ac'.repeat(32);
const FILE = `ab/${HASH}`;
const RELATION = `media/derived/${HASH}/play.v1.${OTHER}.json`;
const META = `media/meta/${FILE}.json`;
const HOMES = ['.git/hub/media/objects', 'media/objects', 'example/media/objects'];
const MEDIA = { kind: 'media', hash: HASH } as const;
const DECK = { kind: 'deck', id: 'demo' } as const;
const RESCAN = { kind: 'rescan' } as const;

/** 실제 폴더와 그 폴더를 가리키는 링크를 함께 쓴다. 두 번 주어진 매체 폴더는 한 번만 알린다. */
async function fixture(watchMode: WatchMode, existing: string[] = [], prepare?: (path: (name: string) => string) => void) {
	const tmp = await tempDir('ph-bake-watch-');
	onTestFinished(tmp.cleanup);
	const contentRoot = join(tmp.dir, 'link');
	const root = join(tmp.dir, 'content');
	mkdirSync(root);
	symlinkSync(root, contentRoot, 'dir');
	/** 쓰는 쪽은 링크를 거치지 않는다. */
	const path = (name: string) => join(root, name);
	/** 한 번의 변경을 동기적으로 끝내 폴더만 생긴 중간에 시험 코드가 알림을 소비하지 않게 한다. */
	const put = (name: string, text = 'first') => {
		mkdirSync(dirname(path(name)), { recursive: true });
		writeFileSync(path(name), text);
	};
	for (const name of existing) put(name);
	prepare?.(path);
	const changes: BakeChangeJson[] = [];
	const errors: unknown[] = [];
	const objectHomes = [...HOMES, HOMES[1]].map((home) => join(contentRoot, home));
	const handle = watchBakeInputs({
		contentRoot, objectHomes, watchMode,
		onChange: (change) => changes.push(change),
		onError: (error) => errors.push(error)
	});
	onTestFinished(() => handle.close());
	/** 지금까지의 변경을 버리고 이번 변경의 모든 알림이 올 때까지 기다린다. */
	const observe = async (act: () => void, ...expected: BakeChangeJson[]) => {
		changes.length = 0;
		act();
		await expect.poll(() => changes, { timeout: 5000 }).toEqual(expect.arrayContaining(expected));
	};
	return { contentRoot, path, put, observe, changes, errors, close: handle.close };
}

describe.each(['native', 'poll'] as const)('자동 굽기 %s 감시', (mode) => {
	it('뿌리 링크 뒤의 ..를 먼저 접으면 다른 폴더가 있어도 실제 덱·메타·관계와 세 매체 폴더를 감시한다', async () => {
		const roots = ['decks', 'media/meta', 'media/derived', ...HOMES];
		const files = ['demo/deck.json', FILE + '.json', RELATION.slice('media/derived/'.length), ...HOMES.map(() => FILE)];
		const paths = files.map((file, i) => `archive/data${i}/${file}`);
		const { put, changes, observe, errors } = await fixture(mode, paths, (at) => {
			mkdirSync(at('archive/parts'));
			symlinkSync(at('archive/parts'), at('components'), 'dir');
			roots.forEach((root, i) => {
				mkdirSync(dirname(at(root)), { recursive: true });
				mkdirSync(at('data' + i));
				symlinkSync(at('components') + '/../data' + i, at(root), 'dir');
			});
		});
		// 재귀 감시를 설치한 직후의 전체 대조를 지난 뒤 일반 파일에 쓴다.
		await delay(600);
		for (const [i, file] of paths.entries()) {
			const change = i === 0 ? DECK : MEDIA;
			await observe(() => put(file, 'second'), change);
			expect(changes).toEqual([change]);
		}
		expect(errors).toEqual([]);
	});

	it.each(['폴더', '파일'])('%s 링크가 같은 파일을 뿌리 밖에서 읽게 되면 그 해시만 거두고 복구도 알린다', async (kind) => {
		const home = HOMES[1];
		const source = kind === '폴더' ? 'ab' : 'source';
		const target = `${home}/${source}`;
		const sibling = 'ab' + '0'.repeat(62);
		const { path, observe, changes, errors } = await fixture(mode, [
			`${target}/${HASH}`, `${home}/kept`, `${home}/ac/${OTHER}`
		], (at) => {
			mkdirSync(at(home + '/ab'), { recursive: true });
			if (kind === '파일') symlinkSync(at(target + '/' + HASH), at(home + '/' + FILE));
			// 같은 두 글자 폴더를 거쳐도 최종 파일이 안에 남으면 이 매체는 계속 쓸 수 있다.
			symlinkSync(at(home + '/kept'), at(home + '/ab/' + sibling));
		});
		const stamp = (hash: string) => mediaStamp(path('.'), [path(home)], [hash]);
		const before = stamp(HASH);
		const kept = stamp(sibling);
		const ino = statSync(path(home + '/' + FILE)).ino;
		await delay(600);
		await observe(() => {
			renameSync(path(target), path('outside'));
			symlinkSync(path('outside'), path(target), 'dir');
		}, MEDIA);
		expect(changes).toEqual([MEDIA]);
		expect(statSync(path(home + '/' + FILE)).ino).toBe(ino);
		expect(stamp(HASH)).not.toBe(before);
		expect(stamp(sibling)).toBe(kept);
		await observe(() => {
			unlinkSync(path(target));
			renameSync(path('outside'), path(target));
		}, MEDIA);
		expect(changes).toEqual([MEDIA]);
		expect(stamp(HASH)).toBe(before);
		expect(errors).toEqual([]);
	});

	it('대문자로 저장된 매체도 소문자 해시 경로로 읽히는 기기에서만 알린다', async () => {
		const files = [`media/objects/${FILE.toUpperCase()}`, `media/meta/${FILE.toUpperCase()}.JSON`,
			RELATION.replace(HASH, HASH.toUpperCase())];
		const { put, observe, path, changes, errors } = await fixture(mode, files);
		await delay(600);
		for (const file of files) {
			const readable = statSync(path(file.toLowerCase()), { throwIfNoEntry: false });
			if (readable) {
				await observe(() => put(file, 'changed'), MEDIA);
				expect(changes).toEqual([MEDIA]);
			} else {
				put(file, 'unrelated');
				await delay(500);
				expect(changes).toEqual([]);
			}
		}
		expect(errors).toEqual([]);
	});

	it('처음에 없는 덱의 생성, 연속 교체, 제자리 저장, 이름 변경 양쪽, 삭제와 복구를 알린다', async () => {
		const { path, put, observe, errors } = await fixture(mode);
		const deck = 'decks/demo/deck.json';
		await observe(() => put(deck), DECK);
		for (const text of ['second', 'third']) {
			await observe(() => {
				put('decks/demo/.tmp', text);
				renameSync(path('decks/demo/.tmp'), path(deck));
			}, DECK);
		}
		await observe(() => put(deck, 'fourth'), DECK);
		await observe(() => unlinkSync(path(deck)), DECK);
		await observe(() => put(deck), DECK);
		await observe(() => renameSync(path('decks/demo'), path('decks/new-id')), DECK, { kind: 'deck', id: 'new-id' });
		expect(errors).toEqual([]);
	});

	it.each(['폴더', '파일'])('%s 링크의 대상이 뒤늦게 생기거나 교체·삭제·복구돼도 해당 덱만 알린다', async (kind) => {
		const folder = kind === '폴더';
		const link = folder ? 'decks/demo' : 'decks/demo/deck.json';
		const target = folder ? 'outside/deck.json' : 'outside.json';
		const other = folder ? 'next/deck.json' : 'next.json';
		const { path, put, observe, changes, errors } = await fixture(mode, ['decks/direct/deck.json', other], (at) => {
			if (!folder) mkdirSync(at('decks/demo'));
			symlinkSync(at(folder ? 'outside' : target), at(link), folder ? 'dir' : 'file');
		});
		await observe(() => put(target), DECK);
		await observe(() => put(target, 'saved'), DECK);
		await observe(() => {
			put('incoming', 'replacement');
			renameSync(path('incoming'), path(target));
		}, DECK);
		await observe(() => unlinkSync(path(target)), DECK);
		await observe(() => put(target, 'restored'), DECK);
		await observe(() => {
			symlinkSync(path(folder ? 'next' : other), path('incoming'), folder ? 'dir' : 'file');
			renameSync(path('incoming'), path(link));
		}, DECK);
		await observe(() => put(other, 'retargeted'), DECK);
		expect(changes).toEqual([DECK]);
		expect(errors).toEqual([]);
	});

	it.each(['decks/demo', 'decks/demo/deck.json'])('%s를 옮기고 그 자리에 옮긴 것을 가리키는 링크를 두어도 알린다', async (name) => {
		const { path, observe } = await fixture(mode, ['decks/demo/deck.json']);
		await observe(() => {
			renameSync(path(name), path('moved'));
			symlinkSync(path('moved'), path(name));
		}, DECK);
	});

	it('일반 덱이 파일 링크로 바뀌면 새 대상을 읽고 닫은 뒤에는 알리지 않는다', async () => {
		const file = 'decks/demo/deck.json';
		const { path, put, observe, changes, close } = await fixture(mode, [file, 'target']);
		await observe(() => {
			symlinkSync(path('target'), path('incoming'));
			renameSync(path('incoming'), path(file));
		}, DECK);
		await observe(() => put('target', 'saved'), DECK);
		changes.length = 0;
		const later: BakeChangeJson[] = [];
		const next = watchBakeInputs({
			contentRoot: path('.'), objectHomes: [], watchMode: mode, onChange: (event) => later.push(event)
		});
		onTestFinished(next.close);
		close();
		put('target', 'after');
		await expect.poll(() => later, { timeout: 5000 }).toEqual([DECK]);
		expect(changes).toEqual([]);
	});

	it('같은 해시 이름과 길이로 바이트를 바꾸고 시각을 되돌려도 기기·내용·예제 각각에서 알린다', async () => {
		const files = HOMES.map((home) => `${home}/${FILE}`);
		const { path, put, observe, changes, errors } = await fixture(mode, files);
		for (const file of files) {
			const { atime, mtime } = statSync(path(file));
			await observe(() => {
				put(file, 'other');
				utimesSync(path(file), atime, mtime);
			}, MEDIA);
			expect(changes).toEqual([MEDIA]);
			await observe(() => {
				put('tmp', 'again');
				renameSync(path('tmp'), path(file));
			}, MEDIA);
			await observe(() => unlinkSync(path(file)), MEDIA);
			await observe(() => put(file), MEDIA);
		}
		expect(errors).toEqual([]);
	});

	it('메타와 관계 파일은 원본 해시로 알리고 이름을 바꾸면 사라진 관계도 찾는다', async () => {
		const { put, path, observe, changes } = await fixture(mode);
		for (const file of [META, RELATION]) {
			await observe(() => put(file), MEDIA);
			await observe(() => put(file, 'second'), MEDIA);
			await observe(() => renameSync(path(file), path('side')), MEDIA);
			await observe(() => renameSync(path('side'), path(file)), MEDIA);
		}
		await observe(() => renameSync(path(`media/derived/${HASH}`), path(`media/derived/${OTHER}`)),
			MEDIA, { kind: 'media', hash: OTHER });
		expect(changes).not.toContainEqual(RESCAN);
	});

	it('기기 매체의 상위 폴더가 통째로 빠졌다 돌아와도 그 뒤의 저장을 놓치지 않는다', async () => {
		const { put, path, observe, errors } = await fixture(mode);
		const file = `${HOMES[0]}/${FILE}`;
		await observe(() => put(file), MEDIA);
		await observe(() => renameSync(path('.git/hub'), path('outside')), MEDIA);
		await observe(() => renameSync(path('outside'), path('.git/hub')), MEDIA);
		await observe(() => put(file, 'after'), MEDIA);
		await observe(() => renameSync(path(`${HOMES[0]}/ab`), path('old')), MEDIA);
		await observe(() => put(file, 'new'), MEDIA);
		expect(errors).toEqual([]);
	});

	it('무관한 저장은 무시하고 참조 여부를 모르는 매체는 해당 해시만 알린다', async () => {
		const { put, observe, changes, errors } = await fixture(mode, ['decks/demo/deck.json', META, RELATION, `media/objects/${FILE}`]);
		await observe(() => {
			for (const name of [
				'.git/index', '.git/objects/ab/other', '.git/hub/media/tmp/file', 'scenes/demo/scene.ts',
				'themes/demo/theme.css', 'decks/demo/notes', 'decks/demo/inner/deck.json', 'decks/.tmp/deck.json',
				`${META}.tmp`, `${RELATION}.tmp`, `media/objects/ab/${OTHER}`, `media/objects/${FILE}.tmp`
			]) put(name);
			put(`media/objects/ac/${OTHER}`);
		}, { kind: 'media', hash: OTHER });
		expect(changes).toEqual([{ kind: 'media', hash: OTHER }]);
		expect(errors).toEqual([]);
	});

	it('뿌리를 읽을 수 없게 되면 대조를 청하고 다른 뿌리의 감시와 오류 복구를 이어 간다', async () => {
		const { put, path, observe, errors } = await fixture(mode);
		await observe(() => symlinkSync('decks', path('decks')), RESCAN);
		await observe(() => put(META), MEDIA);
		expect(errors).toHaveLength(1);
		await observe(() => {
			unlinkSync(path('decks'));
			put('decks/demo/deck.json');
		}, RESCAN, DECK);
		await observe(() => put('decks/demo/deck.json', 'after'), DECK);
	});

	it('같은 폴더의 한 매체를 읽지 못해도 그 옆 매체의 저장은 알린다', async () => {
		const file = `media/objects/${FILE}`;
		const { put, path, observe, errors } = await fixture(mode, [file]);
		const broken = `ab${'0'.repeat(62)}`;
		const link = path(`media/objects/ab/${broken}`);
		await observe(() => symlinkSync(broken, link), RESCAN);
		await observe(() => put(file, 'changed'), MEDIA);
		expect(errors).toHaveLength(1);
		await observe(() => unlinkSync(link), RESCAN);
	});

	it('닫은 뒤에는 같은 변경을 새 감시만 받는다', async () => {
		const { path, put, changes, close } = await fixture(mode, ['decks/demo/deck.json']);
		const later: BakeChangeJson[] = [];
		const next = watchBakeInputs({
			contentRoot: path('.'), objectHomes: [], watchMode: mode, onChange: (event) => later.push(event)
		});
		onTestFinished(() => next.close());
		put('decks/demo/deck.json', 'last');
		close();
		close();
		await expect.poll(() => later, { timeout: 5000 }).toContainEqual(DECK);
		expect(changes).toEqual([]);
	});
});

/** 운영체제의 첫 알림 누락이나 감시 중단을 실제로 열린 마지막 감시에 일으킨다. */
function lastWatch() {
	const last = vi.mocked(watch).mock.results.at(-1);
	if (last?.type !== 'return') throw new Error('운영체제 감시가 없다');
	return last.value;
}

it('감시를 거는 중 첫 알림이 누락돼도 첫 저장을 찾는다', async () => {
	const { observe, put } = await fixture('native', ['decks/demo/deck.json']);
	lastWatch().removeAllListeners('change');
	await observe(() => put('decks/demo/deck.json', 'first save'), DECK);
});

it('같은 매체 뿌리를 옮겨 연결하면 새 경로에 감시를 걸고 알림이 빠진 첫 저장도 찾는다', async () => {
	vi.useFakeTimers();
	onTestFinished(() => { vi.useRealTimers(); });
	const home = HOMES[1];
	const { path, put, changes } = await fixture('native', [home + '/' + FILE]);
	const previous = lastWatch();
	vi.advanceTimersByTime(500);
	renameSync(path(home), path('moved'));
	symlinkSync(path('moved'), path(home), 'dir');
	vi.advanceTimersByTime(250);
	const handle = lastWatch();
	expect(handle).not.toBe(previous);
	expect(changes).toEqual([]);
	// 운영체제 알림이 들어올 틈 없이 감시의 눈금만 앞당긴다.
	put('moved/' + FILE, 'first save');
	vi.advanceTimersByTime(250);
	expect(changes).toEqual([MEDIA]);
	if (DEFAULT_WATCH_MODE === 'native') {
		put('moved/' + FILE, 'after');
		vi.advanceTimersByTime(750);
		expect(changes).toEqual([MEDIA]);
		handle.emit('change', 'change', FILE);
		expect(changes).toEqual([MEDIA, MEDIA]);
	}
});

it.each(['ENOENT', 'ENOTDIR'])('감시를 거는 틈에 매체 경로가 사라져도 다음 눈금에 다시 건다 (%s)', async (code) => {
	vi.useFakeTimers();
	onTestFinished(() => { vi.useRealTimers(); });
	vi.mocked(watch).mockImplementationOnce(() => { throw Object.assign(new Error('경로 교체 중'), { code }); });
	const file = HOMES[1] + '/' + FILE;
	const { changes, errors, put } = await fixture('native', [file]);
	put(file, 'during replacement');
	vi.advanceTimersByTime(250);
	expect(lastWatch()).toBeDefined();
	expect(changes).toEqual([MEDIA]);
	expect(errors).toEqual([]);
});

it('이름 없는 알림과 운영체제 오류는 대조를 청하고 감시가 끊긴 뒤에도 다시 저장하면 알린다', async () => {
	const { observe, errors, put } = await fixture('native', ['decks/demo/deck.json']);
	const handle = lastWatch();
	await observe(() => handle.emit('change', 'rename', null), RESCAN);
	const failure = new Error('감시 중단');
	await observe(() => handle.emit('error', failure), RESCAN);
	expect(errors).toEqual([failure]);
	await observe(() => put('decks/demo/deck.json', 'again'), DECK);
});

/** 알림이 하나도 오지 않게 하고 감시의 눈금만 앞당긴다. 감시를 건 직후의 대조는 지난 뒤에 돌려준다. */
async function silent(existing: string[], prepare?: (path: (name: string) => string) => void) {
	vi.useFakeTimers();
	onTestFinished(() => { vi.useRealTimers(); });
	const from = vi.mocked(watch).mock.results.length;
	const made = await fixture('native', existing, prepare);
	for (const { type, value } of vi.mocked(watch).mock.results.slice(from)) if (type === 'return') value.removeAllListeners('change');
	vi.advanceTimersByTime(500);
	return made;
}

it('알림이 오지 않아도 덱의 저장·추가·삭제를 2초 안에 한 번씩 찾는다', async () => {
	const decks = Array.from({ length: 9 }, (_, i) => `decks/deck-${i}/deck.json`);
	const { path, put, changes, errors } = await silent(decks);
	put(decks[8], 'saved');
	put('decks/demo/deck.json', 'new');
	unlinkSync(path(decks[0]));
	vi.advanceTimersByTime(2000);
	expect(changes).toHaveLength(3);
	expect(changes).toEqual(expect.arrayContaining([DECK, { kind: 'deck', id: 'deck-0' }, { kind: 'deck', id: 'deck-8' }]));
	vi.advanceTimersByTime(60_000);
	expect(changes).toHaveLength(3);
	expect(errors).toEqual([]);
});

it('알림이 오지 않아도 매체 본문·메타·관계의 변경과 새 관계를 1분 안에 한 번씩 찾는다', async () => {
	const { put, changes, errors } = await silent([META, RELATION, ...HOMES.map((home) => `${home}/${FILE}`)]);
	for (const file of [META, RELATION, `${HOMES[0]}/${FILE}`, `${HOMES[2]}/${FILE}`]) {
		changes.length = 0;
		put(file, 'changed');
		vi.advanceTimersByTime(60_000);
		expect(changes).toEqual([MEDIA]);
	}
	changes.length = 0;
	put(RELATION.replace(HASH, OTHER));
	vi.advanceTimersByTime(60_000);
	expect(changes).toEqual([{ kind: 'media', hash: OTHER }]);
	expect(errors).toEqual([]);
});

/** 250ms 눈금마다 새로 찾은 수 */
const perTick = (changes: BakeChangeJson[], ticks: number) => Array.from({ length: ticks }, () => {
	const before = changes.length;
	vi.advanceTimersByTime(250);
	return changes.length - before;
});

it.skipIf(DEFAULT_WATCH_MODE !== 'native').each<[string, (hash: string) => string]>([
	['메타', (hash) => `media/meta/${hash.slice(0, 2)}/${hash}.json`],
	['본문', (hash) => `${HOMES[1]}/${hash.slice(0, 2)}/${hash}`],
	['파생 관계', (hash) => RELATION.replace(HASH, hash)]
])('재귀 감시의 첫 대조 뒤에는 매체 %s도 한 눈금에 전부 훑지 않고 나눠서 확인한다', async (_what, at) => {
	const files = Array.from({ length: 8 }, (_, i) => at(('a' + i).repeat(32)));
	const { put, changes } = await silent(files);
	for (const file of files) put(file, 'changed');
	const found = perTick(changes, 240);
	expect(changes).toHaveLength(8);
	expect(Math.max(...found)).toBe(1);
});

it.skipIf(DEFAULT_WATCH_MODE !== 'native')('재귀 감시의 첫 대조 뒤에는 링크가 있는 덱을 눈금마다, 나머지 덱을 나눠서 확인한다', async () => {
	const others = Array.from({ length: 8 }, (_, i) => `decks/other-${i}/deck.json`);
	const { path, put, changes } = await silent([...others, 'target'], (at) => {
		mkdirSync(at('decks/demo'));
		symlinkSync(at('target'), at('decks/demo/deck.json'));
	});
	for (const file of others) put(file, 'saved');
	put('target', 'linked');
	const found = perTick(changes, 9);
	expect(changes[0]).toEqual(DECK);
	expect(changes).toHaveLength(9);
	// 한 눈금에 전부 훑지 않는다.
	expect(Math.max(...found)).toBeLessThan(5);
	// 링크를 일반 파일로 바꾼 뒤에도 덱을 찾는다.
	const file = path('decks/demo/deck.json');
	unlinkSync(file);
	writeFileSync(file, 'normal');
	vi.advanceTimersByTime(2000);
	expect(changes.slice(9)).toEqual([DECK]);
});

describe('알림에 싣는 덱의 태그', () => {
	const file = 'decks/demo/deck.json';
	const text = '{"제목":"처음"}';

	it('보통 파일이면 그 원문의 해시이고 없으면 null이며, 바뀐 덱을 모르면 싣지 않는다', async () => {
		const { contentRoot, put } = await fixture('poll');
		put(file, text);
		const tag = '"' + createHash('sha256').update(text).digest('hex') + '"';
		expect(deckTags(contentRoot, ['demo', 'gone'])).toEqual({ tags: { demo: tag, gone: null } });
		expect(deckTags(contentRoot, [])).toEqual({ tags: {} });
		expect(deckTags(contentRoot, null)).toEqual({});
	});

	it.each<[string, (path: (name: string) => string) => void]>([
		['실행 권한이 붙은 파일', (path) => chmodSync(path(file), 0o755)],
		['같은 원문을 가리키는 링크', (path) => { renameSync(path(file), path('else.json')); symlinkSync(path('else.json'), path(file)); }],
		['이름이 둘인 파일', (path) => linkSync(path(file), path('twin.json'))],
		['링크로 바뀐 폴더', (path) => { renameSync(path('decks/demo'), path('moved')); symlinkSync(path('moved'), path('decks/demo'), 'dir'); }],
		['파이프', (path) => { unlinkSync(path(file)); execFileSync('mkfifo', [path(file)]); }],
		['폴더', (path) => { unlinkSync(path(file)); mkdirSync(path(file)); }],
		['읽을 수 없는 파일', (path) => chmodSync(path(file), 0)]
	])('저장이 받아들이지 않는 꼴이면 원문이 같아도 무엇이 바뀌었는지 모른다고 알린다. %s', async (_, change) => {
		const { contentRoot, path, put } = await fixture('poll');
		put(file, text);
		put('decks/other/deck.json', text);
		change(path);
		expect(deckTags(contentRoot, ['other', 'demo'])).toEqual({});
	});
});
