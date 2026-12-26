import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { sourceState } from '../../src/slices/stage-build/source-check.server.ts';
import type { WatchMode } from '../../src/slices/stage-build/tree-watch.server.ts';
import { createGenerationWatch, type WatchChangeJson } from '../../src/slices/stage-build/watch.server.ts';
import { tempDir } from '../helpers/build.ts';

// 운영체제가 알림을 보내지 않는 기기를 흉내 낸다. 감시는 걸리지만 아무 알림도 오지 않고, 시험이 부를 때만 온다.
// 감시의 주기(setInterval)만 시험이 돌리고, 빌더 프로세스와 그 밖의 시계는 실제 것이다. 실제 빌드는 watch.test.ts 가 본다.
type Listener = (event: string, name: string | null) => void;
const handles: { target: string; listener: Listener; closed: boolean }[] = [];
vi.mock('node:fs', async (importOriginal) => {
	const fs = await importOriginal<typeof import('node:fs')>();
	return { ...fs, watch: vi.fn(fs.watch) };
});

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
	handles.length = 0;
	vi.mocked(watch).mockImplementation(((target: string, _options: unknown, listener: Listener) => {
		const handle = { target, listener, closed: false };
		handles.push(handle);
		return Object.assign(new EventEmitter(), { close() { handle.closed = true; } });
	}) as unknown as typeof watch);
});
afterEach(() => {
	vi.useRealTimers();
	vi.mocked(watch).mockReset();
});

const LABEL = 'scenes/one/label.ts';
const CSS = 'themes/plain/theme.css';
/** 빌더가 읽은 내용. 없는 파일은 null 이다 */
type Run = Record<string, string | null>;

/** 첫 빌드와 감시를 건 직후의 대조까지 끝난 감시 빌드. 빌더는 읽은 내용을 적고 빈 거절로 답한다 */
async function fixture(o: { watchMode?: WatchMode; before?(path: (name: string) => string): void } = {}) {
	const tmp = await tempDir('ph-lost-events-');
	onTestFinished(tmp.cleanup);
	const path = (name: string) => join(tmp.dir, 'content', name);
	const put = (name: string, text: string) => {
		mkdirSync(dirname(path(name)), { recursive: true });
		writeFileSync(path(name), text);
	};
	put(LABEL, 'first');
	put(CSS, 'first');
	put('package.json', '{}');
	put('pnpm-lock.yaml', 'first');
	mkdirSync(join(tmp.dir, 'hub/src'), { recursive: true });
	o.before?.(path);
	const log = join(tmp.dir, 'runs');
	const gate = join(tmp.dir, 'gate');
	const builderJs = join(tmp.dir, 'builder.mjs');
	writeFileSync(builderJs, [
		"import { appendFileSync, existsSync, readFileSync } from 'node:fs';",
		`const files = ${JSON.stringify([LABEL, CSS, 'scenes/two/scene.ts', 'package.json', 'pnpm-lock.yaml'].map((name) => [name, path(name)]))};`,
		"process.stdin.resume().on('end', async () => {",
		"\tconst seen = files.map(([name, file]) => [name, existsSync(file) ? readFileSync(file, 'utf8') : null]);",
		`\tappendFileSync(${JSON.stringify(log)}, JSON.stringify(Object.fromEntries(seen)) + '\\n');`,
		`\twhile (existsSync(${JSON.stringify(gate)})) await new Promise((resolve) => setTimeout(resolve, 10));`,
		"\tprocess.stdout.write('{\"ok\":false,\"errors\":[]}\\n');",
		'});'
	].join('\n'));
	const changes: WatchChangeJson[] = [];
	const settings = { hubRoot: join(tmp.dir, 'hub'), contentRoot: path(''), cacheDir: join(tmp.dir, 'cache') };
	const stage = createGenerationWatch({
		settings, builderJs, watchMode: o.watchMode ?? 'native', onBuild() {}, onChange: (change) => changes.push(change)
	});
	onTestFinished(() => stage.generations.close());
	const runs = (): Run[] => existsSync(log)
		? readFileSync(log, 'utf8').trim().split('\n').map((line): Run => JSON.parse(line) as Run) : [];
	/** 감시의 주기만 앞당기고, 그때 부른 빌드가 모두 끝나기를 기다린다 */
	const pass = async (ms: number) => {
		vi.advanceTimersByTime(ms);
		await stage.generations.idle();
	};
	await stage.generations.current();
	await pass(2000);
	const first = runs().length;
	changes.length = 0;
	return {
		path, put, pass, changes, settings, stage,
		/** 첫 빌드 뒤에 돈 빌드들이 읽은 내용 */
		runs: () => runs().slice(first),
		/** 다음 빌드가 원본을 읽은 뒤 답하지 않고 기다리게 한다. 돌려준 것을 부르면 답한다 */
		hold: () => {
			writeFileSync(gate, '');
			return () => rmSync(gate);
		},
		/** 운영체제의 알림이 온다 */
		event: (name: string) => {
			for (const handle of handles) if (!handle.closed && handle.target === settings.contentRoot.replace(/\/$/, '')) handle.listener('change', name);
		}
	};
}

it.each<[string, string, (path: string) => void, string | null]>([
	['장면 파일을 고치면', LABEL, (path) => writeFileSync(path, 'saved'), 'saved'],
	['새 장면을 더하면', 'scenes/two/scene.ts', (path) => { mkdirSync(dirname(path)); writeFileSync(path, 'saved'); }, 'saved'],
	['장면 파일을 지우면', LABEL, unlinkSync, null],
	['테마 CSS를 고치면', CSS, (path) => writeFileSync(path, 'saved'), 'saved'],
	['package.json을 고치면', 'package.json', (path) => writeFileSync(path, 'saved'), 'saved'],
	['잠금 파일을 고치면', 'pnpm-lock.yaml', (path) => writeFileSync(path, 'saved'), 'saved']
])('알림이 오지 않아도 %s 한 번 빌드한다', async (_what, name, save, text) => {
	const { path, pass, changes, runs } = await fixture();
	save(path(name));
	await pass(2000);
	expect(runs().map((run) => run[name])).toEqual([text]);
	expect(changes).toEqual([{ base: 'content', path: name, build: true }]);
	// 거절된 빌드를 같은 상태로 되풀이하지 않는다.
	await pass(5000);
	expect(runs()).toHaveLength(1);
	// 거절된 뒤에 고친 파일도 찾는다.
	writeFileSync(path(LABEL), 'fixed');
	await pass(2000);
	expect(runs().map((run) => run[LABEL]).slice(1)).toEqual(['fixed']);
});

it('알림 없이 바뀐 테마는 그 폴더를 가리키는 다른 이름으로도 알린다', async () => {
	const { put, pass, changes, runs } = await fixture({
		before: (path) => symlinkSync(path('themes/plain'), path('themes/alias'), 'dir')
	});
	put(CSS, 'saved');
	await pass(2000);
	expect(runs()).toHaveLength(1);
	expect(changes.map((change) => change.path).sort()).toEqual(['themes/alias', CSS]);
});

it('파일을 자른 뒤 늦게 내용을 쓰면 빈 파일을 빌드하지 않는다', async () => {
	const { put, pass, runs } = await fixture();
	put(LABEL, '');
	await pass(1000);
	put(LABEL, 'whole');
	await pass(1000);
	expect(runs()).toEqual([]);
	await pass(1000);
	expect(runs().map((run) => run[LABEL])).toEqual(['whole']);
});

it('알림이 제때 온 저장과 빌드가 시작된 뒤 늦게 온 알림은 저장마다 한 번만 빌드한다', async () => {
	const { put, event, pass, changes, runs } = await fixture();
	put(LABEL, 'on time');
	await pass(500);
	event(LABEL);
	await pass(5000);
	expect(runs().map((run) => run[LABEL])).toEqual(['on time']);

	put(LABEL, 'late');
	await pass(2000);
	changes.length = 0;
	event(LABEL);
	await pass(5000);
	expect(runs().map((run) => run[LABEL])).toEqual(['on time', 'late']);
	// 자동 굽기에는 여전히 알린다.
	expect(changes.map((change) => change.path)).toEqual([LABEL]);

	// 먼저 찾은 적이 있는 이름이어도 새 저장의 알림은 바로 빌드한다.
	put(LABEL, 'again');
	event(LABEL);
	await pass(0);
	expect(runs().map((run) => run[LABEL])).toEqual(['on time', 'late', 'again']);
});

it.each<[string, string[], (path: (name: string) => string) => void]>([
	['지운 파일', [LABEL], (path) => unlinkSync(path(LABEL))],
	['임시 파일에 쓰고 이름을 바꾼 저장', [LABEL + '.tmp.1', LABEL], (path) => {
		writeFileSync(path(LABEL + '.tmp.1'), 'saved');
		renameSync(path(LABEL + '.tmp.1'), path(LABEL));
	}],
	['새 장면 폴더', ['scenes/two', 'scenes/two/scene.ts'], (path) => {
		mkdirSync(path('scenes/two'));
		writeFileSync(path('scenes/two/scene.ts'), 'saved');
	}],
	['폴더째 지운 장면', [LABEL, 'scenes/one'], (path) => rmSync(path('scenes/one'), { recursive: true })],
	['테마 링크', ['themes/alias'], (path) => symlinkSync(path('themes/plain'), path('themes/alias'), 'dir')],
	['끊긴 테마 링크', ['themes/broken'], (path) => symlinkSync('nowhere', path('themes/broken'))],
	['링크로 바꾼 테마 뿌리', ['themes'], (path) => {
		renameSync(path('themes'), path('../themes'));
		symlinkSync(path('../themes'), path('themes'), 'dir');
	}]
])('빌드가 시작된 뒤 늦게 온 %s의 알림은 다시 빌드하지 않는다', async (_what, names, save) => {
	const { path, event, pass, changes, runs } = await fixture();
	save(path);
	await sleep(50);
	await pass(2000);
	expect(runs()).toHaveLength(1);
	changes.length = 0;
	for (const name of names) event(name);
	await pass(5000);
	expect(runs()).toHaveLength(1);
	// 자동 굽기에는 여전히 알린다.
	expect(changes.map((change) => change.path)).toEqual(names);
});

it.each<[string, string, (path: (name: string) => string) => void]>([
	['생겼다 사라진 파일', LABEL + '.tmp.1', (path) => {
		writeFileSync(path(LABEL + '.tmp.1'), 'gone');
		unlinkSync(path(LABEL + '.tmp.1'));
	}],
	['옮겼다 되돌린 폴더', 'scenes/one', (path) => {
		renameSync(path('scenes/one'), path('away'));
		renameSync(path('away'), path('scenes/one'));
	}],
	['안에 빈 폴더가 생긴 폴더', 'scenes/one', (path) => mkdirSync(path('scenes/one/empty'))]
])('빌드가 도는 사이 %s의 알림은 그 빌드가 끝난 뒤에 와도 빌드한다', async (_what, name, touch) => {
	const { path, put, event, pass, stage, hold, runs } = await fixture();
	put(LABEL, 'one');
	await sleep(50);
	const release = hold();
	vi.advanceTimersByTime(2000);
	await expect.poll(() => runs().length, { timeout: 20_000 }).toBe(1);
	// 빌더가 이 사이를 읽었을 수 있는데, 끝난 뒤의 파일은 크기와 시각이 빌드 앞과 같다.
	touch(path);
	release();
	await stage.generations.idle();
	event(name);
	await pass(0);
	expect(runs()).toHaveLength(2);
});

it.each<[string, (path: (name: string) => string) => void, (path: (name: string) => string) => void]>([
	['끊겼다 돌아온', (path) => symlinkSync(path('themes/plain'), path('../middle'), 'dir'), (path) => unlinkSync(path('../middle'))],
	['이어졌다 다시 끊긴', () => {}, (path) => symlinkSync(path('themes/plain'), path('../middle'), 'dir')]
])('빌드가 도는 사이 감시 밖의 중간 링크가 %s 테마 링크는 그 빌드가 끝난 뒤 다시 빌드한다', async (_what, before, during) => {
	const { path, put, pass, changes, stage, hold, runs } = await fixture({
		before: (path) => {
			before(path);
			symlinkSync(path('../middle'), path('themes/alias'), 'dir');
		}
	});
	put(LABEL, 'one');
	await sleep(50);
	const release = hold();
	vi.advanceTimersByTime(2000);
	await expect.poll(() => runs().length, { timeout: 20_000 }).toBe(1);
	changes.length = 0;
	// 빌더가 이 사이를 읽었을 수 있는데, 링크 자신과 테마 폴더의 시각은 그대로다.
	during(path);
	vi.advanceTimersByTime(250);
	rmSync(path('../middle'), { force: true });
	before(path);
	vi.advanceTimersByTime(250);
	release();
	await stage.generations.idle();
	expect(changes.map((change) => change.path)).toEqual(['themes/alias', 'themes/alias']);
	await pass(5000);
	expect(runs()).toHaveLength(2);
});

it('폴더의 알림은 안의 파일이 그대로여도 빌드한다', async () => {
	const { path, event, pass, runs } = await fixture();
	mkdirSync(path('scenes/empty'));
	event('scenes/empty');
	await pass(0);
	// 옮긴 사이에 빌더가 읽었을 수 있다. 되돌린 뒤에도 안의 파일은 크기와 시각이 같다.
	renameSync(path('scenes/one'), path('away'));
	renameSync(path('away'), path('scenes/one'));
	event('scenes/one');
	await pass(0);
	expect(runs()).toHaveLength(2);
});

it('빌드가 도는 동안 알림 없이 바뀐 파일도 그 빌드가 끝난 뒤 찾는다', async () => {
	const { put, event, pass, stage, hold, runs } = await fixture();
	put(LABEL, 'one');
	const release = hold();
	event(LABEL);
	// 기다리는 빌드가 있는 동안 본 상태는 세지 않는다.
	vi.advanceTimersByTime(5000);
	await expect.poll(() => runs().length, { timeout: 20_000 }).toBe(1);
	// 빌더는 읽기를 마쳤고 아직 답하지 않았다.
	put(LABEL, 'two');
	release();
	await stage.generations.idle();
	await pass(2000);
	expect(runs().map((run) => run[LABEL])).toEqual(['one', 'two']);
});

it('반영으로 받아들인 세대의 파일은 다시 빌드하지 않고 그 뒤의 저장은 찾는다', async () => {
	const { put, pass, settings, stage, changes, runs } = await fixture();
	await stage.pause();
	put(LABEL, 'landed');
	// 멈춘 동안에는 알리지 않는다.
	await pass(5000);
	expect(changes).toEqual([]);
	stage.checkpoint();
	// 파일과 덱을 다시 읽느라 받아들이기까지 시간이 걸려도 그사이에 끼어들지 않는다.
	await pass(5000);
	expect(changes).toEqual([]);
	const live = sourceState(settings).map(([base, name, stamp]): [typeof base, string, string, string] => [base, name, stamp, 'digest']);
	const manifest = { id: '0'.repeat(16), sceneInputs: [] } as unknown as Parameters<typeof stage.adopt>[0]['manifest'];
	expect(stage.adopt({ dir: '', manifest, themeErrors: [] }, { live, folders: [] })).toMatchObject({ ok: true });
	stage.resume();
	await pass(5000);
	expect(runs()).toEqual([]);
	put(LABEL, 'saved');
	await pass(2000);
	expect(runs().map((run) => run[LABEL])).toEqual(['saved']);
});

it('반영하지 않고 재개하면 멈춘 동안 알림 없이 바뀐 파일을 찾는다', async () => {
	const { put, pass, stage, runs } = await fixture();
	await stage.pause();
	put(LABEL, 'while paused');
	await pass(5000);
	expect(runs()).toEqual([]);
	stage.resume();
	await pass(2000);
	expect(runs().map((run) => run[LABEL])).toEqual(['while paused']);
});

it('감시를 떼면 타이머도 걷고, 다시 붙이면 하나만 걸고, 닫으면 남기지 않는다', async () => {
	const { put, pass, stage, changes, runs } = await fixture();
	const timers = vi.getTimerCount();
	await stage.pause(true);
	expect(vi.getTimerCount()).toBe(0);
	stage.resume(true);
	await pass(2000);
	expect(vi.getTimerCount()).toBe(timers);
	expect(runs()).toHaveLength(1);
	put(LABEL, 'saved');
	await pass(2000);
	expect(runs().map((run) => run[LABEL])).toEqual(['first', 'saved']);
	changes.length = 0;
	await stage.generations.close();
	expect(vi.getTimerCount()).toBe(0);
	put(LABEL, 'closed');
	await pass(5000);
	expect(changes).toEqual([]);
});

it('주기적으로 훑는 감시에는 이 타이머를 더 걸지 않는다', async () => {
	await fixture({ watchMode: 'poll' });
	// 훑는 것은 허브의 src/ 와 내용 뿌리, 묶은 장면을 적은 덱과 라이브러리다
	expect(vi.getTimerCount()).toBe(4);
});

it('원본을 읽지 못하면 같은 오류를 한 번만 적고, 읽게 되면 이어서 찾는다', async () => {
	const { path, put, pass, runs } = await fixture();
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	onTestFinished(() => log.mockRestore());
	const folder = path('scenes/one');
	chmodSync(folder, 0);
	try {
		await pass(5000);
		expect(log.mock.calls.filter(([text]) => String(text).includes('원본 상태'))).toHaveLength(1);
	} finally {
		chmodSync(folder, 0o755);
	}
	rmSync(path(LABEL));
	put(LABEL, 'readable');
	await pass(2000);
	expect(runs().at(-1)?.[LABEL]).toBe('readable');
});
