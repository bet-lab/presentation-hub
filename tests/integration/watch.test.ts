import { writeFileSync } from 'node:fs';
import { chmod, cp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createGenerations,
	type BuildEventJson,
	type WatchChangeJson,
	type WatchMode
} from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, fakeHub, HUB, tempDir } from '../helpers/build.ts';
import { builderBarrier, type BuilderBarrier } from '../helpers/builder-barrier.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { themeCss, themeRoot } from '../helpers/theme.ts';

// 서버 없이 감시와 빌드만 본다. 내용은 리포 밖 복사본이고, 세대 캐시도 시험마다 새 임시 폴더다.

type Generations = ReturnType<typeof createGenerations>;
type Watch = {
	gens: Generations;
	events: BuildEventJson[];
	/** 감시가 받은 변화와 그 판단. 받은 차례대로다 */
	changes: WatchChangeJson[];
	/** 지금까지 온 알림의 수. 바꾸기 전에 적어 두고, 그 뒤에 온 알림만 본다 */
	mark(): number;
	/** from 뒤에 온 알림 가운데 조건에 맞는 첫 알림 */
	next(from: number, match?: (e: BuildEventJson) => boolean): Promise<BuildEventJson>;
	/**
	 * 빌드를 부르지 않는 파일(내용 뿌리의 . 으로 시작하는 파일)을 하나 쓰고, 감시가 그 변화를 받을 때까지 기다린다.
	 * 감시는 변화를 일어난 차례대로 받으므로, 돌아오면 그 앞의 변화도 다 받았다. 재귀 감시의 알림이 빠지면 다시 쓰고 참을 준다
	 */
	fence(): Promise<boolean>;
	/** 감시가 내용 뿌리의 path 가 바뀌었다고 처음 알릴 때, 그 알림 안에서 run 을 한 번 부른다 */
	onceChanged(path: string, run: () => void): void;
	/** 기다리는 빌드도 도는 빌드도 없을 때까지 기다린다. 감시가 아직 받지 못한 변화는 모른다(그것까지 보려면 settled) */
	idle(): Promise<void>;
	/**
	 * 지금까지의 변화가 부른 빌드가 다 끝나 그 알림까지 온 뒤에 돌아온다. 감시가 지금까지의 변화를 다 받고(fence), 그 변화로
	 * 기다리는 빌드도 도는 빌드도 없을 때다(idle). 그 뒤로는 내용을 다시 바꾸기 전까지 알림이 오지 않는다.
	 * 알림이 얼마 동안 없었는지는 보지 않는다. 느린 빌드는 그동안에도 돌고, 그 알림은 다음에 적어 둔 자리(mark) 뒤로 온다
	 */
	settled(): Promise<void>;
	close(): Promise<void>;
};

const WAIT_MS = 45_000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function watch(o: {
	contentRoot: string;
	hubRoot?: string;
	builderJs?: string;
	cacheDir?: string;
	watchMode?: WatchMode;
	retryMs?: readonly number[];
}): Promise<Watch> {
	const cache = await tempDir('ph-watch-cache-');
	const events: BuildEventJson[] = [];
	const changes: WatchChangeJson[] = [];
	const hooks: { path: string; run(): void }[] = [];
	let gens: Generations;
	try {
		gens = createGenerations({
			settings: { hubRoot: o.hubRoot ?? HUB, contentRoot: o.contentRoot, cacheDir: o.cacheDir ?? cache.dir },
			builderJs: o.builderJs ?? BUILDER,
			onBuild: (event) => events.push(event),
			onChange: (change) => {
				changes.push(change);
				if (change.base !== 'content') return;
				const at = hooks.findIndex((hook) => hook.path === change.path);
				if (at !== -1) hooks.splice(at, 1)[0]?.run();
			},
			watchMode: o.watchMode,
			retryMs: o.retryMs
		});
	} catch (error) {
		await cache.cleanup();
		throw error;
	}
	const until = async <T>(what: string, find: () => T | undefined): Promise<T> => {
		const deadline = Date.now() + WAIT_MS;
		for (;;) {
			const found = find();
			if (found !== undefined) return found;
			if (Date.now() > deadline) throw new Error(`${what}을 기다리다 시간이 지났다`);
			await sleep(20);
		}
	};
	const next = (from: number, match: (e: BuildEventJson) => boolean = () => true): Promise<BuildEventJson> =>
		until(`알림(${JSON.stringify(events.slice(from))} 뒤)`, () => events.slice(from).find(match));
	let fences = 0;
	/**
	 * 내용 뿌리에 표지 파일을 쓰고 감시가 그 변화를 받을 때까지 기다린다. 내용 뿌리의 감시만 보므로, 허브 소스 쪽
	 * 감시가 앞서 쓴 변화를 받았는지는 말하지 않는다. 표지의 알림이 한 번이라도 빠졌으면 참이다
	 */
	const fence = async (): Promise<boolean> => {
		fences += 1;
		const name = `.ph-fence-${fences}`;
		const from = changes.length;
		await writeFile(join(o.contentRoot, name), '');
		let again = Date.now() + LOST_MS;
		let lost = false;
		await until(`감시가 ${name} 을 받기`, () => {
			const found = changes.slice(from).find((c) => c.path === name);
			if (!found && Date.now() > again) {
				// 세대에 들지 않는 파일의 알림이 빠지면 허브도 찾지 않는다. 다시 써서 알림을 부른다
				writeFileSync(join(o.contentRoot, name), '');
				again = Date.now() + LOST_MS;
				lost = true;
			}
			return found;
		});
		await rm(join(o.contentRoot, name), { force: true });
		return lost;
	};
	const idle = async (): Promise<void> => {
		let done = false;
		void gens.idle().then(() => {
			done = true;
		});
		await until('빌드가 다 끝나는 것', () => (done ? true : undefined));
	};
	const settled = async (): Promise<void> => {
		const lost = await fence();
		await idle();
		if (!lost) return;
		// 앞선 변화의 알림도 빠졌을 수 있다. 허브가 그 변화를 스스로 찾아 빌드할 때까지 기다린다
		await sleep(LOST_MS);
		await idle();
	};
	return {
		gens,
		events,
		changes,
		mark: () => events.length,
		next,
		fence,
		onceChanged: (path, run) => {
			hooks.push({ path, run });
		},
		idle,
		settled,
		close: async () => {
			await gens.close();
			await cache.cleanup();
		}
	};
}

const okId = (event: BuildEventJson): string => {
	if (!event.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(event.errors)}`);
	return event.generation;
};

/** 빌드가 성공했는지 본다. 거절됐으면 그 알림 전체를 실패 글에 남긴다 */
const expectBuilt = (event: BuildEventJson): void => {
	expect(event.ok, `빌드가 거절됐다: ${JSON.stringify(event)}`).toBe(true);
};

const currentId = async (gens: Generations): Promise<string | null> =>
	(await gens.current()).generation?.manifest.id ?? null;

const SAMPLE = 'scenes/sample-card/Scene.svelte';

/** 재귀 감시의 알림이 빠졌다고 보기까지. 허브가 빠진 알림을 스스로 찾는 시간(lost-changes.server.ts, 1.5초)보다 길다 */
const LOST_MS = 3000;

/** 프로세스에 신호 0 을 보낸 결과. 보낼 수 있으면 'sent', 아니면 오류 코드 */
const probe = (pid: number): string => {
	try {
		process.kill(pid, 0);
		return 'sent';
	} catch (error) {
		return error instanceof Error && 'code' in error ? String(error.code) : 'unknown';
	}
};

// 빌더가 끝난 뒤(또는 끝내라고 한 뒤) 그 프로세스 그룹이 비어야 하는 기한. child-json.server.ts 와 같다
const GROUP_DEADLINE_MS = 5000;

type Lingering = {
	w: Watch;
	/** 감시하는 내용 뿌리 */
	content: string;
	/** 빌더가 시작한 때들 */
	starts(): Promise<number[]>;
	/** 이제부터 그룹이 비었다고 답한다 */
	release(): void;
	/** 지금까지 프로세스 그룹에 신호 0 을 보낸 수 */
	probes(): number;
	cleanup(): Promise<void>;
};

/**
 * 그룹을 늦게 거두는 운영체제를 흉내 낸다. release() 전까지는 프로세스 그룹에 보낸 신호 0 에 '아직 있다' 로 답하고,
 * 그 밖의 신호는 그대로 보낸다. 빌더는 요청을 다 읽으면 시작한 때를 적고 빈 거절로 답한 뒤 바로 끝나므로 실제 그룹은 비어 있다
 */
async function lingeringSetup(): Promise<Lingering> {
	const content = await tempDir('ph-watch-linger-');
	const ctl = await tempDir('ph-watch-linger-ctl-');
	const startsFile = join(ctl.dir, 'starts');
	const builder = join(ctl.dir, 'builder.mjs');
	let held = true;
	const kill = process.kill.bind(process);
	const spy = vi
		.spyOn(process, 'kill')
		.mockImplementation((pid: number, signal?: string | number) => (held && pid < 0 && signal === 0 ? true : kill(pid, signal)));
	const undo = async (): Promise<void> => {
		spy.mockRestore();
		await ctl.cleanup();
		await content.cleanup();
	};
	let w: Watch;
	try {
		await writeFile(
			builder,
			[
				"import { appendFileSync } from 'node:fs';",
				'process.stdin.resume();',
				"process.stdin.on('end', () => {",
				`\tappendFileSync(${JSON.stringify(startsFile)}, \`\${Date.now()}\\n\`);`,
				"\tprocess.stdout.write('{\"ok\":false,\"errors\":[]}\\n', () => process.exit(0));",
				'});',
				''
			].join('\n')
		);
		w = await watch({ contentRoot: content.dir, builderJs: builder });
	} catch (error) {
		await undo();
		throw error;
	}
	return {
		w,
		content: content.dir,
		starts: async () =>
			(await readFile(startsFile, 'utf8').catch(() => ''))
				.split('\n')
				.filter((line) => line !== '')
				.map(Number),
		release: () => {
			held = false;
		},
		probes: () => spy.mock.calls.filter(([pid, signal]) => pid < 0 && signal === 0).length,
		cleanup: async () => {
			await w.close();
			await undo();
		}
	};
}

// 기본은 이 기기의 감시다(macOS 와 Windows 는 운영체제의 재귀 감시, 그 밖은 훑어 견주기). poll 은 어느 기기에서도 훑어
// 견주기를 고른다. 그래서 macOS 에서도 Linux 의 길을 같은 시험으로 본다
/** 이 기기에서 실제로 쓰는 감시(tree-watch.server.ts 의 기본과 같다) */
const effectiveMode = (mode: WatchMode | undefined): WatchMode =>
	mode ?? (process.platform === 'darwin' || process.platform === 'win32' ? 'native' : 'poll');

const MODES: readonly { name: string; mode: WatchMode | undefined }[] = [
	{ name: '기본', mode: undefined },
	{ name: '훑어 견주는 감시', mode: 'poll' }
];

describe.each(MODES)('감시 빌드($name)', ({ mode }) => {
	let content: { root: string; cleanup(): Promise<void> };
	// 시험이 쥐는 빌더. 평소에는 막지 않고, 빌드가 도는 동안을 보는 시험만 막는다
	let barrier: BuilderBarrier;
	let w: Watch;
	let first: string;

	beforeAll(async () => {
		barrier = await builderBarrier();
		content = await copyFixtureContent();
		w = await watch({ contentRoot: content.root, builderJs: barrier.builderJs, watchMode: mode });
		const current = await w.gens.current();
		first = current.generation?.manifest.id ?? '';
		expect(current.lastBuild).toEqual({ ok: true, generation: first, themeErrors: [] });
	}, 120_000);

	afterAll(async () => {
		await w?.close();
		await content?.cleanup();
		await barrier?.cleanup();
	});

	// 시험은 앞 시험이 부른 빌드가 다 끝난 뒤에 시작한다. 앞 시험의 마지막 변화가 부른 빌드가 아직 돌고 있으면, 그 알림이
	// 이 시험이 적어 둔 자리(mark) 뒤로 와서 이 시험의 첫 알림으로 읽힌다
	beforeEach(async () => {
		await w.settled();
	});

	const file = (rel: string): string => join(content.root, rel);

	it('장면 파일을 고치면 onBuild 가 ok:true 와 새 세대 id 로 한 번 불린다', async () => {
		const before = await currentId(w.gens);
		const mark = w.mark();
		const original = await readFile(file(SAMPLE), 'utf8');
		await writeFile(file(SAMPLE), original.replace('<h2>{title}</h2>', '<h2>고침 {title}</h2>'));
		const event = await w.next(mark);
		expectBuilt(event);
		expect(okId(event)).not.toBe(before);
		await w.settled();
		expect(w.events.slice(mark)).toEqual([event]);
		expect(await currentId(w.gens)).toBe(okId(event));
	});

	// 편집기와 writeFile 은 파일을 먼저 자르고(빈 파일) 그 뒤에 내용을 쓴다. 훑어 견주는 감시는 그 사이를 볼 수 있다.
	// 감시가 자른 파일을 알리는 그 알림 안에서 저장을 끝낸다. 그 훑기는 이미 빈 파일을 보았고, 다 쓴 파일은 다음 훑기가 본다.
	// 저장이 어느 빌드보다 먼저 끝나므로, 한 번 돈 빌드는 저장한 내용을 읽는다.
	// 운영체제의 감시는 변화마다 알림을 받아 차례가 묶으므로(build-queue.test.ts) 이 일이 없다
	it.runIf(effectiveMode(mode) === 'poll')(
		'저장이 파일을 자른 뒤 내용을 쓰기 전에 감시가 그 사이를 보아도, 빌드는 저장한 내용으로 한 번만 돈다',
		async () => {
			const before = await currentId(w.gens);
			const original = await readFile(file(SAMPLE), 'utf8');
			const base = await barrier.starts();
			const mark = w.mark();
			let saved = false;
			w.onceChanged(SAMPLE, () => {
				writeFileSync(file(SAMPLE), `${original}<!-- 나눠 저장 -->\n`);
				saved = true;
			});
			await writeFile(file(SAMPLE), '');
			const event = await w.next(mark);
			expect(saved).toBe(true);
			expectBuilt(event);
			expect(okId(event)).not.toBe(before);
			await w.settled();
			expect(w.events.slice(mark)).toEqual([event]);
			expect(await barrier.starts()).toBe(base + 1);
			expect(await currentId(w.gens)).toBe(okId(event));
		}
	);

	it('문법이 깨진 장면을 저장하면 onBuild 가 ok:false 로 불리고, current().generation 은 앞 세대 그대로이며 그 파일을 내준다', async () => {
		const before = await currentId(w.gens);
		if (before === null) throw new Error('앞 세대가 없다');
		const mark = w.mark();
		await writeFile(file(SAMPLE), '<p>깨짐</p>\n</div>\n');
		const event = await w.next(mark);
		if (event.ok) throw new Error('깨진 장면이 빌드됐다');
		expect(event.errors).toContainEqual(expect.objectContaining({ rule: 'compile-failed', scene: 'sample-card' }));
		const text = event.errors.map((e) => e.message).join('\n');
		// 오류의 태그 글은 그대로이고, 경로는 내용 뿌리 기준이다. 임시 폴더의 절대 경로는 없다
		expect(text).toContain('</div>');
		expect(text).toContain('scenes/sample-card/Scene.svelte');
		expect(JSON.stringify(event)).not.toContain(content.root);

		const current = await w.gens.current();
		expect(current.generation?.manifest.id).toBe(before);
		expect(current.lastBuild).toEqual(event);
		const served = await w.gens.file(before, 'player.html');
		expect(served.status).toBe(200);
		expect(await served.text()).toContain('<script');
	});

	it('고치면 onBuild 가 ok:true 로 다시 불린다', async () => {
		const mark = w.mark();
		await writeFile(file(SAMPLE), '<script lang="ts">\n\tlet { props } = $props();\n</script>\n\n<h2>{props.title}</h2>\n');
		const event = await w.next(mark);
		expectBuilt(event);
		expect((await w.gens.current()).lastBuild).toEqual(event);
	});

	it('세대 파일은 세대 폴더 안의 것만 내주고, 밖으로 나가는 경로와 틀린 세대 id 는 404 다', async () => {
		const id = await currentId(w.gens);
		if (id === null) throw new Error('세대가 없다');
		const manifest = await w.gens.file(id, 'manifest.json');
		expect(manifest.status).toBe(200);
		expect(manifest.headers.get('content-type')).toMatch(/^application\/json/);
		const html = await w.gens.file(id, 'player.html');
		expect(html.headers.get('content-type')).toMatch(/^text\/html/);
		for (const [gen, path] of [
			[id, '../manifest.json'],
			[id, 'scenes/../../x'],
			[id, '/etc/passwd'],
			[id, 'missing.js'],
			[id, ''],
			[id, 'scenes'],
			['../generations', 'manifest.json'],
			['ZZZZ', 'player.html']
		] as const) {
			expect((await w.gens.file(gen, path)).status, `${gen} ${path}`).toBe(404);
		}
	});

	it('테마의 글꼴 파일을 세대 파일처럼 내준다(font/woff2, 바뀌지 않는 캐시)', async () => {
		const current = await w.gens.current();
		const id = current.generation?.manifest.id;
		const font = current.generation?.manifest.themes['with-font']?.fonts[0];
		if (id === undefined || font === undefined) throw new Error('with-font 의 글꼴 파일이 세대에 없다');
		const served = await w.gens.file(id, font);
		expect(served.status).toBe(200);
		expect(served.headers.get('content-type')).toBe('font/woff2');
		const css = await w.gens.file(id, current.generation?.manifest.themes['with-font']?.css ?? '');
		expect(served.headers.get('cache-control')).toBe(css.headers.get('cache-control'));
		expect(served.headers.get('cache-control')).toContain('immutable');
		const source = await readFile(file('themes/with-font/fonts/PretendardVariable.subset.91.woff2'));
		expect(Buffer.from(await served.arrayBuffer()).equals(source)).toBe(true);
	});

	it('정적 검사에 걸리는 테마를 넣으면 빌드 알림의 themeErrors 에 실리고, 세대에서 그 테마만 빠진다', async () => {
		// 감시 밖(같은 파일 시스템의 이 시험만의 임시 폴더)에서 테마 폴더를 다 쓴 뒤 rename 으로 넣는다. 그래서 감시가 받는 빌드는
		// 빈 폴더나 쓰는 도중의 theme.css 를 읽지 않는다
		const staged = await tempDir('ph-watch-staged-');
		const mark = w.mark();
		try {
			await mkdir(join(staged.dir, 'no-accent'));
			await writeFile(join(staged.dir, 'no-accent', 'theme.css'), themeCss('no-accent', '', ['--color-accent']));
			await rename(join(staged.dir, 'no-accent'), file('themes/no-accent'));
			const event = await w.next(mark, (e) => !e.ok || e.themeErrors.length > 0);
			if (!event.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(event.errors)}`);
			expect(event.themeErrors.map((e) => [e.theme, e.rule])).toEqual([['no-accent', 'theme-contract']]);
			const current = await w.gens.current();
			expect(current.lastBuild).toEqual(event);
			expect(current.generation?.themeErrors).toEqual(event.themeErrors);
			expect(Object.keys(current.generation?.manifest.themes ?? {})).toEqual(expect.arrayContaining(['plain', 'with-font']));
			expect(Object.hasOwn(current.generation?.manifest.themes ?? {}, 'no-accent')).toBe(false);
		} finally {
			await rm(file('themes/no-accent'), { recursive: true, force: true });
			await staged.cleanup();
		}
		await w.settled();
		expect((await w.gens.current()).lastBuild).toMatchObject({ ok: true, themeErrors: [] });
	});

	// 몇 번, 언제 빌드하는지는 build-queue.test.ts 가 시계를 쥐고 본다. 여기서는 시험이 빌더를 쥐고, 빌드가 도는 동안에 바꾼다
	it('빌드가 도는 동안 온 변화는 모아 두었다가, 그 빌드가 끝난 뒤 한 번만 더 빌드한다', async () => {
		const preview = file('scenes/sample-card/preview.json');
		const base = await barrier.starts();
		const mark = w.mark();
		await barrier.hold();
		try {
			await writeFile(preview, '{ "title": "첫째" }\n');
			// 첫째 변화로 빌드가 시작해 막혀 있다
			await barrier.started(base + 1);
			const from = w.changes.length;
			await writeFile(preview, '{ "title": "둘째" }\n');
			await writeFile(preview, '{ "title": "셋째" }\n');
			// 감시가 두 변화를 다 받았다. 빌드는 한 번에 하나만 돌므로 아직 둘째 빌드는 없다
			await w.fence();
			const fenced = w.changes.length;
			expect(w.changes.slice(from, fenced).some((c) => c.build)).toBe(true);
			expect(await barrier.starts()).toBe(base + 1);
			expect(w.events.slice(mark)).toEqual([]);

			// 첫 빌드를 풀면, 도는 동안 모인 변화로 빌드가 한 번 더 시작한다
			await barrier.release(base + 1);
			await barrier.started(base + 2);
			await barrier.release(base + 2);
			await w.next(mark + 1);

			// 울타리 뒤로 빌드를 부르는 변화가 없었으니 기다리는 빌드도 없다
			await w.fence();
			expect(w.changes.slice(fenced).filter((c) => c.build)).toEqual([]);
			expect(await barrier.starts()).toBe(base + 2);
		} finally {
			await barrier.open();
		}
		expect(w.events.slice(mark).map((e) => e.ok)).toEqual([true, true]);
		const scene = (await w.gens.current()).generation?.manifest.scenes['sample-card'];
		expect(scene?.preview).toEqual({ title: '셋째' });
	});

	// 알림이 한동안 없다는 것은 빌드가 다 끝났다는 뜻이 아니다. 앞의 변화가 부른 빌드가 늦게 끝나면, 그 알림은 그 뒤에
	// 적어 둔 자리(mark) 뒤로 온다. 그래서 시험은 settled() 로 기다린다. 여기서는 시험이 빌더를 쥐어 빌드를 끝나지 않게 두고,
	// 그동안 settled() 가 돌아오지 않는지와 돌아온 때에 그 빌드의 알림이 이미 와 있는지를 본다
	it('빌드가 늦게 끝나도 settled() 는 그 빌드의 알림이 온 뒤에야 돌아온다', async () => {
		const preview = file('scenes/sample-card/preview.json');
		const original = await readFile(preview, 'utf8');
		const base = await barrier.starts();
		let mark = w.mark();
		await barrier.hold();
		try {
			await writeFile(preview, '{ "title": "늦게 끝나는 빌드" }\n');
			let returned = false;
			const waiting = w.settled().then(() => {
				returned = true;
			});
			// 그 변화로 빌드가 시작해 막혀 있다. 감시가 한 바퀴 더 돈 뒤에도(울타리) settled() 는 돌아오지 않았다
			await barrier.started(base + 1);
			await w.fence();
			expect(returned).toBe(false);
			expect(w.events.slice(mark)).toEqual([]);

			// 빌드를 풀면 돌아온다. 돌아온 때에는 그 빌드의 알림이 이미 와 있다
			await barrier.open();
			await waiting;
			expect(w.events.slice(mark).map((e) => e.ok)).toEqual([true]);
			expect(await barrier.starts()).toBe(base + 1);
		} finally {
			await barrier.open();
		}
		mark = w.mark();
		await writeFile(preview, original);
		expectBuilt(await w.next(mark));
	});

	it('node_modules 안과 . 으로 시작하는 자리의 변화는 빌드를 부르지 않는다', async () => {
		const before = await currentId(w.gens);
		const base = await barrier.starts();
		const mark = w.mark();
		const from = w.changes.length;
		await writeFile(file('node_modules/ph-watch-probe.txt'), 'x');
		await mkdir(file('scenes/sample-card/node_modules'), { recursive: true });
		await writeFile(file('scenes/sample-card/node_modules/probe.txt'), 'x');
		await writeFile(file('scenes/.ph-hidden.txt'), 'x');
		// 감시가 만든 것을 받은 뒤에 지우고, 지운 것도 받은 뒤에 판단을 본다(훑어 견주는 감시는 사이에 생겼다 지워진 것을 보지 못한다)
		await w.fence();
		await rm(file('scenes/sample-card/node_modules'), { recursive: true, force: true });
		await rm(file('scenes/.ph-hidden.txt'), { force: true });
		await rm(file('node_modules/ph-watch-probe.txt'), { force: true });
		await w.fence();
		const seen = w.changes.slice(from);
		expect(seen.map((c) => c.path)).toContain('scenes/.ph-hidden.txt');
		if (effectiveMode(mode) === 'poll') {
			// 훑어 견주는 감시는 안에 항목이 생기고 사라진 장면 폴더를 바뀐 것으로 보고 다시 빌드할 수 있다. 세대 id 는 그대로다
			expect(seen.filter((c) => c.build).every((c) => c.path === 'scenes' || c.path === 'scenes/sample-card')).toBe(true);
			await w.settled();
			expect(w.events.slice(mark).every((e) => e.ok && e.generation === before)).toBe(true);
		} else {
			expect(seen.filter((c) => c.build)).toEqual([]);
			expect(await barrier.starts()).toBe(base);
			expect(w.events.slice(mark)).toEqual([]);
		}
	});

	it('내용에 themes 폴더가 없다가 생겨 theme.css 가 들어오면 onBuild 가 새 세대 id 로 불린다', async () => {
		const saved = await readFile(file('themes/plain/theme.css'), 'utf8');
		let mark = w.mark();
		await rm(file('themes'), { recursive: true, force: true });
		const without = okId(await w.next(mark, (e) => e.ok));
		await w.settled();

		mark = w.mark();
		await mkdir(file('themes/plain'), { recursive: true });
		await writeFile(file('themes/plain/theme.css'), saved);
		const event = await w.next(mark, (e) => e.ok && e.generation !== without);
		expect(okId(event)).not.toBe(without);
		expect((await w.gens.current()).generation?.manifest.themes).toHaveProperty('plain');
	});

	it('themes 폴더를 통째로 지웠다가 다시 만들어도 그때마다 빌드가 돈다', async () => {
		// 테마를 맡겨 둘 곳은 이 시험만의 임시 폴더다(같은 기기에서 도는 다른 시험과 이름이 겹치지 않는다)
		const keep = await tempDir('ph-watch-themes-');
		try {
			const saved = join(keep.dir, 'themes');
			await cp(file('themes'), saved, { recursive: true });
			const withThemes = await currentId(w.gens);
			for (let round = 0; round < 2; round++) {
				let mark = w.mark();
				await rm(file('themes'), { recursive: true, force: true });
				const gone = okId(await w.next(mark, (e) => e.ok && e.generation !== withThemes));
				// 내용의 테마가 모두 빠지고 허브의 기본 테마만 남는다
				expect(Object.keys((await w.gens.current()).generation?.manifest.themes ?? {})).toEqual(['default']);
				await w.settled();

				mark = w.mark();
				await cp(saved, file('themes'), { recursive: true });
				const back = okId(await w.next(mark, (e) => e.ok && e.generation !== gone));
				expect(back).toBe(withThemes);
				await w.settled();
			}
		} finally {
			await keep.cleanup();
		}
	});

	it('폴더 이름만 바꾸고 scene.ts 의 id 를 그대로 두면 ok:false(scene-id-mismatch) 이고 앞 세대가 남는다', async () => {
		const before = await currentId(w.gens);
		let mark = w.mark();
		await rename(file('scenes/sample-card'), file('scenes/sample-card-moved'));
		const event = await w.next(mark, (e) => !e.ok);
		expect(!event.ok && event.errors.map((e) => [e.rule, e.scene])).toContainEqual([
			'scene-id-mismatch',
			'sample-card-moved'
		]);
		expect(JSON.stringify(event)).not.toContain(content.root);
		expect(await currentId(w.gens)).toBe(before);

		mark = w.mark();
		await rename(file('scenes/sample-card-moved'), file('scenes/sample-card'));
		expect(okId(await w.next(mark, (e) => e.ok))).toBe(before);
	});

	it('장면 파일을 임시 파일의 이름을 바꾸는 식으로 거듭 저장하고 제자리에서 고쳐도 그때마다 빌드가 돈다', async () => {
		const original = await readFile(file(SAMPLE), 'utf8');
		const saveByRename = async (text: string): Promise<void> => {
			const tmp = file(`scenes/sample-card/.Scene.svelte.${Date.now()}.tmp`);
			await writeFile(tmp, text);
			await rename(tmp, file(SAMPLE));
		};
		const ids: string[] = [];
		for (const [i, save] of [saveByRename, saveByRename, (text: string) => writeFile(file(SAMPLE), text)].entries()) {
			const mark = w.mark();
			// 앞 시험이 남긴 내용과 상관없이 저장마다 다른 내용이 되도록 끝에 주석을 붙인다
			await save(`${original}<!-- 저장 ${i} -->\n`);
			ids.push(okId(await w.next(mark)));
			await w.settled();
		}
		expect(new Set(ids).size).toBe(3);
		const mark = w.mark();
		await writeFile(file(SAMPLE), original);
		expectBuilt(await w.next(mark));
	});

	it('장면 폴더를 같은 이름의 새 폴더로 곧바로 바꿔 넣은 뒤에도 그 안의 파일을 고치면 빌드가 돈다', async () => {
		const dir = file('scenes/sample-card');
		const next = file('scenes/.sample-card-next');
		const preview = file('scenes/sample-card/preview.json');
		const original = await readFile(preview, 'utf8');
		// 지우고 같은 이름으로 다시 만드는 사이를 짧게 둔다(앞 폴더의 감시를 떼기 전에 새 폴더가 생긴다)
		await rm(next, { recursive: true, force: true });
		await cp(dir, next, { recursive: true });
		let mark = w.mark();
		await rm(dir, { recursive: true });
		await rename(next, dir);
		expectBuilt(await w.next(mark));
		await w.settled();
		for (const title of ['바꾼 뒤 1', '바꾼 뒤 2']) {
			mark = w.mark();
			await writeFile(preview, `{ "title": "${title}" }\n`);
			expectBuilt(await w.next(mark));
			await w.settled();
		}
		mark = w.mark();
		await writeFile(preview, original);
		expectBuilt(await w.next(mark));
	});

	it('장면 폴더를 지우고 같은 이름으로 곧바로 다시 만든 뒤에도 그 안의 파일을 고치면 빌드가 돈다', async () => {
		const dir = file('scenes/sample-card');
		const kept = file('scenes/.sample-card-kept');
		const preview = file('scenes/sample-card/preview.json');
		const original = await readFile(preview, 'utf8');
		await rm(kept, { recursive: true, force: true });
		await cp(dir, kept, { recursive: true });
		let mark = w.mark();
		// 지우고 같은 이름의 빈 폴더를 곧바로 만든 뒤 파일을 되돌려 놓는다(Linux 는 같은 inode 를 다시 쓰기도 한다)
		await rm(dir, { recursive: true });
		await mkdir(dir);
		await cp(kept, dir, { recursive: true });
		await rm(kept, { recursive: true, force: true });
		expect((await w.next(mark, (e) => e.ok)).ok).toBe(true);
		await w.settled();
		mark = w.mark();
		await writeFile(preview, '{ "title": "다시 만든 뒤" }\n');
		expectBuilt(await w.next(mark));
		await w.settled();
		mark = w.mark();
		await writeFile(preview, original);
		expectBuilt(await w.next(mark));
	});

	it('내용 뿌리의 링크가 장면 폴더를 가리켜도, 그 링크를 지운 뒤에도 장면 폴더의 파일을 고치면 빌드가 돈다', async () => {
		// 이름이 scenes 보다 먼저 오는 링크
		const alias = file('a-alias');
		const preview = file('scenes/sample-card/preview.json');
		const original = await readFile(preview, 'utf8');
		await symlink('scenes/sample-card', alias);
		await w.settled();
		try {
			for (const title of ['링크가 있을 때', '링크를 지운 뒤']) {
				if (title === '링크를 지운 뒤') {
					await rm(alias);
					await w.settled();
				}
				const mark = w.mark();
				await writeFile(preview, `{ "title": "${title}" }\n`);
				expectBuilt(await w.next(mark));
				await w.settled();
				expect((await w.gens.current()).generation?.manifest.scenes['sample-card']?.preview).toEqual({ title });
			}
		} finally {
			await rm(alias, { force: true });
			await writeFile(preview, original);
		}
	});

	it('장면 폴더를 밖으로 옮겼다가 훑는 사이에 되돌려 놓아도 빌드가 돈다', async () => {
		// 그 사이 빌더가 폴더가 없는 장면 목록을 읽었을 수 있다. 되돌려 놓은 뒤의 상태로 다시 빌드해야 한다
		const dir = file('scenes/sample-card');
		const away = file('.sample-card-away');
		const hidden = file('scenes/sample-card/.index');
		await writeFile(hidden, 'a');
		await w.settled();
		const mark = w.mark();
		await rename(dir, away);
		// 옮긴 사이에 세대에 들지 않는 숨김 파일도 고친다. 그 변화가 폴더를 옮긴 것을 가리면 안 된다
		await writeFile(join(away, '.index'), 'b');
		await rename(away, dir);
		expect((await w.next(mark, (e) => e.ok)).ok).toBe(true);
		await w.settled();
		expect((await w.gens.current()).generation?.manifest.scenes['sample-card']).toBeDefined();
		await rm(hidden, { force: true });
	});

	it('package.json 을 임시 파일의 이름을 바꾸는 식으로 두 번 저장해도 두 번 다 빌드가 돈다', async () => {
		const pkg = file('package.json');
		const original = await readFile(pkg, 'utf8');
		const saveByRename = async (text: string): Promise<void> => {
			const tmp = file(`.package.json.${Date.now()}.tmp`);
			await writeFile(tmp, text);
			await rename(tmp, pkg);
		};
		const before = await currentId(w.gens);

		// 허브가 주는 패키지를 적으면 거절한다
		let mark = w.mark();
		const parsed: unknown = JSON.parse(original);
		const wrong = { ...(typeof parsed === 'object' && parsed !== null ? parsed : {}), devDependencies: { svelte: '5.0.0' } };
		await saveByRename(`${JSON.stringify(wrong, null, '\t')}\n`);
		const rejected = await w.next(mark);
		expect(!rejected.ok && rejected.errors.map((e) => e.rule)).toEqual(['content-declares-hub-package']);

		mark = w.mark();
		await saveByRename(original);
		expect(okId(await w.next(mark))).toBe(before);
	});

	it('내용 package.json 의 의존성만 잘못 고치면 onBuild 가 ok:false(install-failed) 로 불리고, 되돌리면 ok:true 로 불린다', async () => {
		const pkg = file('package.json');
		const original = await readFile(pkg, 'utf8');
		const before = await currentId(w.gens);

		let mark = w.mark();
		await writeFile(pkg, original.replace('"d3-interpolate": "3.0.1"', '"d3-interpolate": "3.0.0"'));
		const failed = await w.next(mark);
		expect(!failed.ok && failed.errors.map((e) => e.rule)).toEqual(['install-failed']);
		expect(JSON.stringify(failed)).not.toContain(content.root);

		mark = w.mark();
		await writeFile(pkg, original);
		expect(okId(await w.next(mark, (e) => e.ok))).toBe(before);
	});

	it('close() 뒤에는 바꿔도 빌드하지 않는다', async () => {
		const other = await watch({ contentRoot: content.root, watchMode: mode });
		await other.gens.current();
		await other.close();
		await w.settled();
		const mark = other.mark();
		const seen = other.changes.length;
		const shared = w.mark();
		await writeFile(file('scenes/sample-card/preview.json'), '{ "title": "닫은 뒤" }\n');
		// 열려 있는 감시는 빌드하고, 닫은 감시는 빌드하지 않는다. 열려 있는 감시가 그 변화를 받아 빌드를 마친 때에도
		// 닫은 감시는 변화를 받지 않았고 알리지도 않았다
		expectBuilt(await w.next(shared));
		await w.settled();
		expect(other.changes.slice(seen)).toEqual([]);
		expect(other.events.slice(mark)).toEqual([]);
	});
});

describe('감시 빌드의 시작과 뿌리', () => {
	it('훑어 견주는 감시는 내용 뿌리를 읽지 못하게 됐다가 다시 읽게 되면 다시 빌드한다', async () => {
		const content = await copyFixtureContent();
		const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const w = await watch({ contentRoot: content.root, watchMode: 'poll' });
		try {
			expect((await w.gens.current()).lastBuild?.ok).toBe(true);
			await w.settled();
			let mark = w.mark();
			await chmod(content.root, 0o000);
			expect((await w.next(mark, (e) => !e.ok)).ok).toBe(false);
			// 뿌리를 읽지 못하는 동안에는 울타리 파일을 쓸 수 없다. 거절된 알림이 감시가 그 변화를 받았다는 증거이므로,
			// 남은 빌드가 없는지만 본다
			await w.idle();
			mark = w.mark();
			await chmod(content.root, 0o755);
			expect((await w.next(mark, (e) => e.ok)).ok).toBe(true);
		} finally {
			await chmod(content.root, 0o755).catch(() => undefined);
			await w.close();
			spy.mockRestore();
			await content.cleanup();
		}
	});

	it('훑어 견주는 감시는 링크한 package.json 을 읽지 못하는 동안 실패한 빌드를, 다시 읽게 되면 고친다', async () => {
		const content = await copyFixtureContent();
		const outside = await tempDir('ph-watch-locked-pkg-');
		const locked = join(outside.dir, 'locked');
		const pkg = join(content.root, 'package.json');
		await mkdir(locked);
		await cp(pkg, join(locked, 'package.json'));
		await rm(pkg);
		await symlink(join(locked, 'package.json'), pkg);
		const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const w = await watch({ contentRoot: content.root, watchMode: 'poll' });
		try {
			expect((await w.gens.current()).lastBuild?.ok).toBe(true);
			await w.settled();
			// 읽지 못하게 막은 동안 장면을 고치면 빌드가 실패한다
			await chmod(locked, 0o000);
			let mark = w.mark();
			await writeFile(join(content.root, 'scenes/sample-card/preview.json'), '{ "title": "막힌 동안" }\n');
			expect((await w.next(mark, (e) => !e.ok)).ok).toBe(false);
			await w.settled();
			// 다시 읽게 하면 다른 변화가 없어도 다시 빌드해 고친다
			mark = w.mark();
			await chmod(locked, 0o755);
			expect((await w.next(mark, (e) => e.ok)).ok).toBe(true);
			expect((await w.gens.current()).generation?.manifest.scenes['sample-card']?.preview).toEqual({ title: '막힌 동안' });
			const problems = spy.mock.calls.filter(([message]) => typeof message === 'string' && message.startsWith('감시 오류'));
			expect(problems.length).toBe(1);
		} finally {
			await chmod(locked, 0o755).catch(() => undefined);
			await w.close();
			spy.mockRestore();
			await content.cleanup();
			await outside.cleanup();
		}
	});

	it.each([
		{ link: 'a-blocked-link', tracked: false },
		{ link: 'scenes/sample-card/blocked-link.txt', tracked: true }
	])('훑어 견주는 감시는 읽지 못하는 대상을 가리키는 링크가 있어도 멈추지 않는다($link)', async ({ link, tracked }) => {
		const content = await copyFixtureContent();
		// 대상 폴더 자체는 훑지 않는 곳에 둔다. 권한 변경을 알아낼 경로는 각 시험의 링크 하나뿐이다.
		const blocked = join(content.root, 'untracked', 'blocked');
		await mkdir(blocked, { recursive: true });
		await writeFile(join(blocked, 'f.txt'), 'x');
		await symlink(join(blocked, 'f.txt'), join(content.root, link));
		const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const linked = await watch({ contentRoot: content.root, watchMode: 'poll' });
		const problems = () => spy.mock.calls.filter(([message]) => String(message).startsWith('감시 오류'));
		const expected = tracked ? [['감시 오류: content', expect.objectContaining({
			message: `훑지 못한 항목: ${link} (EACCES)`,
			cause: expect.objectContaining({ code: 'EACCES' })
		})]] : [];
		const changeAccess = async (mode: number) => {
			const from = linked.changes.length;
			const mark = linked.mark();
			await chmod(blocked, mode);
			await linked.settled();
			const changes = linked.changes.slice(from).filter((c) => !c.path?.startsWith('.ph-fence-'));
			expect(changes).toEqual(tracked ? [{ base: 'content', path: link, build: true }] : []);
			expect(linked.events.slice(mark).map((e) => e.ok)).toEqual(tracked ? [true] : []);
			expect(problems()).toEqual(expected);
		};
		try {
			expect((await linked.gens.current()).lastBuild?.ok).toBe(true);
			await linked.settled();
			expect(problems()).toEqual([]);
			await changeAccess(0o000);
			// 막힌 동안에도 별개 저장은 반영하고 같은 오류를 거듭 알리지 않는다.
			const mark = linked.mark();
			await writeFile(join(content.root, 'scenes/sample-card/preview.json'), '{ "title": "링크가 막혀도" }\n');
			expectBuilt(await linked.next(mark));
			await linked.settled();
			expect((await linked.gens.current()).generation?.manifest.scenes['sample-card']?.preview).toEqual({ title: '링크가 막혀도' });
			expect(problems()).toEqual(expected);
			await changeAccess(0o755);
			expect((await linked.gens.current()).generation?.manifest.scenes['sample-card']?.preview).toEqual({ title: '링크가 막혀도' });
		} finally {
			await linked.close();
			spy.mockRestore();
			await chmod(blocked, 0o755);
			await content.cleanup();
		}
	});

	it('훑어 견주는 감시는 내용의 package.json 이 링크이면 그 대상 파일이 바뀐 것도 찾는다', async () => {
		const content = await copyFixtureContent();
		const outside = await tempDir('ph-watch-linked-pkg-');
		const pkg = join(content.root, 'package.json');
		const target = join(outside.dir, 'package.json');
		const linked = await watch({ contentRoot: content.root, watchMode: 'poll' });
		try {
			await linked.gens.current();
			await cp(pkg, target);
			let mark = linked.mark();
			await rm(pkg);
			await symlink(target, pkg);
			await linked.next(mark);
			await linked.settled();
			// 링크는 그대로 두고 대상만 고친다
			mark = linked.mark();
			const from = linked.changes.length;
			const parsed: unknown = JSON.parse(await readFile(target, 'utf8'));
			const changed = { ...(typeof parsed === 'object' && parsed !== null ? parsed : {}), description: '대상만 고침' };
			await writeFile(target, `${JSON.stringify(changed, null, '\t')}\n`);
			await linked.next(mark);
			expect(linked.changes.slice(from).some((c) => c.path === 'package.json' && c.build)).toBe(true);
		} finally {
			await linked.close();
			await content.cleanup();
			await outside.cleanup();
		}
	});

	it.each(MODES)('첫 빌드가 도는 사이에 고친 장면도 결국 세대에 든다($name)', async ({ mode }) => {
		const content = await copyFixtureContent();
		const preview = join(content.root, 'scenes/sample-card/preview.json');
		const early = await watch({ contentRoot: content.root, watchMode: mode });
		try {
			// 감시를 만든 바로 뒤, 첫 빌드가 끝나기 전에 고친다
			await writeFile(preview, '{ "title": "첫 빌드 사이" }\n');
			await early.gens.current();
			await early.settled();
			expect((await early.gens.current()).generation?.manifest.scenes['sample-card']?.preview).toEqual({ title: '첫 빌드 사이' });
		} finally {
			await early.close();
			await content.cleanup();
		}
	});

	it('처음부터 깨진 내용으로 시작하면 current().generation 이 null 이고 lastBuild 가 ok:false 다', async () => {
		const content = await copyFixtureContent();
		await writeFile(join(content.root, SAMPLE), '<p>{</p>\n');
		const w = await watch({ contentRoot: content.root });
		try {
			const current = await w.gens.current();
			expect(current.generation).toBeNull();
			expect(current.lastBuild?.ok).toBe(false);
			expect(JSON.stringify(current)).not.toContain(content.root);
		} finally {
			await w.close();
			await content.cleanup();
		}
	});

	it('첫 빌드의 빌더가 답하지 못하고 끝나면 파일이 바뀌지 않아도 다시 빌드한다', async () => {
		const content = await copyFixtureContent();
		const tmp = await tempDir('ph-watch-retry-');
		const builderJs = join(tmp.dir, 'builder.mjs');
		// 두 번은 답 없이 죽고, 세 번째부터 진짜 빌더에 넘긴다.
		await writeFile(builderJs, [
			"import { appendFileSync, readFileSync } from 'node:fs';",
			`const runs = ${JSON.stringify(join(tmp.dir, 'runs'))};`,
			"appendFileSync(runs, '.');",
			'if (readFileSync(runs).length < 3) process.exit(3);',
			`await import(${JSON.stringify(pathToFileURL(BUILDER).href)});`,
			''
		].join('\n'));
		// 늦게 온 운영체제의 알림이 다시 빌드한 것이 아님을 보이려고 훑어 견주는 감시를 쓴다.
		const w = await watch({ contentRoot: content.root, builderJs, watchMode: 'poll', retryMs: [50] });
		try {
			expect((await w.gens.current()).generation).toBeNull();
			const event = await w.next(0, ({ ok }) => ok);
			expect((await w.gens.current()).generation?.manifest.id).toBe(okId(event));
			expect(w.events.map(({ ok }) => ok)).toEqual([false, false, true]);
		} finally {
			await w.close();
			await tmp.cleanup();
			await content.cleanup();
		}
	});

	it('내용을 거절한 빌드는 파일을 고칠 때까지 다시 하지 않는다', async () => {
		const content = await copyFixtureContent();
		await writeFile(join(content.root, SAMPLE), '<p>{</p>\n');
		// 운영체제의 감시는 복사할 때의 알림을 늦게 주어 한 번 더 빌드할 수 있다. 훑어 견주는 감시에서는 다시 한 빌드만 는다.
		const w = await watch({ contentRoot: content.root, watchMode: 'poll', retryMs: [0] });
		try {
			expect((await w.gens.current()).lastBuild?.ok).toBe(false);
			await sleep(400);
			await w.settled();
			expect(w.events).toHaveLength(1);
		} finally {
			await w.close();
			await content.cleanup();
		}
	});

	it('내용 경로가 복사본을 가리키는 심볼릭 링크여도 감시가 돈다', async () => {
		const content = await copyFixtureContent();
		const links = await tempDir('ph-watch-link-');
		const link = join(links.dir, 'content');
		await symlink(content.root, link);
		const w = await watch({ contentRoot: link });
		try {
			const first = await currentId(w.gens);
			await w.settled();
			const mark = w.mark();
			await writeFile(join(link, 'scenes/sample-card/preview.json'), '{ "title": "링크" }\n');
			const event = await w.next(mark);
			expect(okId(event)).not.toBe(first);
		} finally {
			await w.close();
			await links.cleanup();
			await content.cleanup();
		}
	});

	it('빌드가 도는 동안 close() 하면 빌더 프로세스가 끝난 뒤에 풀린다', async () => {
		const tmp = await tempDir('ph-watch-hang-');
		// 요청을 읽으면 제 pid 를 적고 답하지 않은 채 머문다
		const hang = join(tmp.dir, 'hang.mjs');
		await writeFile(
			hang,
			[
				"import { writeFileSync } from 'node:fs';",
				"import { join } from 'node:path';",
				"let input = '';",
				"process.stdin.setEncoding('utf8');",
				"process.stdin.on('data', (chunk) => {",
				'\tinput += chunk;',
				"\tif (!input.includes('\\n')) return;",
				"\twriteFileSync(join(JSON.parse(input).cacheDir, 'builder.pid'), String(process.pid));",
				'});',
				'setInterval(() => {}, 1000);',
				''
			].join('\n')
		);
		const w = await watch({ contentRoot: tmp.dir, builderJs: hang, cacheDir: tmp.dir });
		try {
			const pidFile = join(tmp.dir, 'builder.pid');
			const deadline = Date.now() + WAIT_MS;
			let pid = 0;
			while (pid === 0) {
				pid = Number(await readFile(pidFile, 'utf8').catch(() => '0'));
				if (Date.now() > deadline) throw new Error('빌더가 요청을 읽지 않았다');
				if (pid === 0) await sleep(20);
			}
			await w.gens.close();
			// 끝나고 거둔 프로세스에는 신호를 보낼 수 없다(ESRCH). 아직 살아 있거나 거두지 않았으면 보낼 수 있다
			expect(probe(pid)).toBe('ESRCH');
			expect(w.events).toEqual([]);
		} finally {
			await w.close();
			await tmp.cleanup();
		}
	});

	it('빌더가 띄운 자식(설치처럼)이 도는 중에 close() 하면 그 자식도 함께 끝난다', async () => {
		const tmp = await tempDir('ph-watch-tree-');
		// 요청을 읽으면 표준 입출력을 잇는 자식을 하나 띄우고(설치의 pnpm 처럼), 두 pid 를 적은 뒤 머문다
		const tree = join(tmp.dir, 'tree.mjs');
		await writeFile(
			tree,
			[
				"import { spawn } from 'node:child_process';",
				"import { writeFileSync } from 'node:fs';",
				"import { join } from 'node:path';",
				"let input = '';",
				'let started = false;',
				"process.stdin.setEncoding('utf8');",
				"process.stdin.on('data', (chunk) => {",
				'\tinput += chunk;',
				"\tif (started || !input.includes('\\n')) return;",
				'\tstarted = true;',
				"\tconst child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'pipe'] });",
				"\twriteFileSync(join(JSON.parse(input).cacheDir, 'builder.pids'), JSON.stringify([process.pid, child.pid]));",
				'});',
				'setInterval(() => {}, 1000);',
				''
			].join('\n')
		);
		const w = await watch({ contentRoot: tmp.dir, builderJs: tree, cacheDir: tmp.dir });
		let pids: number[] = [];
		try {
			const deadline = Date.now() + WAIT_MS;
			while (pids.length === 0) {
				const text = await readFile(join(tmp.dir, 'builder.pids'), 'utf8').catch(() => '');
				if (text !== '') pids = JSON.parse(text);
				if (Date.now() > deadline) throw new Error('빌더가 요청을 읽지 않았다');
				if (pids.length === 0) await sleep(20);
			}
			expect(pids.map(probe)).toEqual(['sent', 'sent']);
			await w.gens.close();
			expect(pids.map(probe)).toEqual(['ESRCH', 'ESRCH']);
		} finally {
			// 시험이 실패해도 띄운 자식이 남지 않게, 적힌 pid 만 끝낸다
			for (const pid of pids) if (probe(pid) === 'sent') process.kill(pid, 'SIGKILL');
			await w.close();
			await tmp.cleanup();
		}
	});

	it('빌더의 그룹이 기한 안에 비지 않으면 builder-cleanup-failed 를 알리고, 그룹이 빈 뒤에야 기다리던 빌드를 시작한다', async () => {
		const linger = await lingeringSetup();
		try {
			// 첫 빌드는 그룹의 기한(5초)이 지나 치우지 못했다고 알린다. 준비는 그 알림으로 끝나고 막힘을 기다리지 않는다
			const current = await linger.w.gens.current();
			expect(current.lastBuild).toMatchObject({ ok: false, errors: [{ rule: 'builder-cleanup-failed', scene: null }] });
			expect(await linger.starts()).toHaveLength(1);

			// 막힌 동안 빌드를 부르는 변화가 오면, 기다리는 빌드로 남는다
			const mark = linger.w.mark();
			await writeFile(join(linger.content, 'package.json'), '{}\n');
			await linger.w.fence();
			expect(linger.w.changes.some((c) => c.path === 'package.json' && c.build)).toBe(true);
			// 변화가 멈춘 뒤 빌드를 시작하기까지(150ms)를 한참 넘겨도 시작하지 않는다
			await sleep(1500);
			expect(await linger.starts()).toHaveLength(1);
			expect(linger.w.events.slice(mark)).toEqual([]);

			// 그룹이 비면 기다리던 빌드가 시작한다. 그 빌드의 그룹은 바로 빈다
			const released = Date.now();
			linger.release();
			expect(await linger.w.next(mark)).toEqual({ ok: false, errors: [] });
			const starts = await linger.starts();
			expect(starts).toHaveLength(2);
			expect(starts[1]).toBeGreaterThanOrEqual(released);
		} finally {
			await linger.cleanup();
		}
	});

	it('그룹이 비기를 기다리며 막힌 동안 close() 하면 기다리지 않고 풀리고, 남은 그룹을 더 보지 않는다', async () => {
		const linger = await lingeringSetup();
		try {
			expect((await linger.w.gens.current()).lastBuild).toMatchObject({ errors: [{ rule: 'builder-cleanup-failed' }] });
			const closing = Date.now();
			await linger.w.gens.close();
			expect(Date.now() - closing).toBeLessThan(1000);
			// 다시 보는 간격은 2초를 넘지 않으므로, 그보다 오래 그룹에 묻지 않으면 그만둔 것이다
			const asked = linger.probes();
			await sleep(2500);
			expect(linger.probes()).toBe(asked);
		} finally {
			await linger.cleanup();
		}
	});

	it('빌더가 끝나고 그룹이 비기를 기다리는 동안 close() 하면 그룹의 기한 안에 풀리고 알리지 않는다', async () => {
		const linger = await lingeringSetup();
		try {
			// 빌더가 시작해 답을 쓰고 끝날 때까지 기다린 뒤 닫는다
			const deadline = Date.now() + WAIT_MS;
			while ((await linger.starts()).length === 0) {
				if (Date.now() > deadline) throw new Error('빌드가 시작하지 않았다');
				await sleep(20);
			}
			const closing = Date.now();
			await linger.w.gens.close();
			expect(Date.now() - closing).toBeLessThan(GROUP_DEADLINE_MS + 1000);
			expect(linger.w.events).toEqual([]);
		} finally {
			await linger.cleanup();
		}
	});

	it('허브의 테마 파일만 고쳐도 onBuild 가 새 세대 id 로 불린다', async () => {
		const content = await copyFixtureContent();
		const hubTheme = (mark: number): string => themeCss('hub-plain', `${themeRoot('hub-plain')} { --ph-hub: ${mark}; }\n`);
		const hub = await fakeHub({ 'hub-plain': hubTheme(1) });
		const w = await watch({ contentRoot: content.root, hubRoot: hub.root });
		try {
			const first = await currentId(w.gens);
			expect(first).not.toBeNull();
			await w.settled();
			const mark = w.mark();
			await writeFile(join(hub.root, 'src/themes/hub-plain/theme.css'), hubTheme(2));
			const event = await w.next(mark);
			expect(okId(event)).not.toBe(first);
			expect((await w.gens.current()).generation?.manifest.themes).toHaveProperty('hub-plain');
		} finally {
			await w.close();
			await hub.cleanup();
			await content.cleanup();
		}
	});
});
