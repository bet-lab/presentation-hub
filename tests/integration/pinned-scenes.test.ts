/** 덱이 앞 커밋의 장면을 가리키면 그 커밋의 코드를 지금 장면과 한 세대에 짓는다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { listFiles } from '../helpers/build.ts';
import { deckJson } from '../helpers/decks.ts';
import { built, pinnedRepo, sceneSvelte, sceneTs, segment, withTake, type PinnedRepo } from '../helpers/pinned.ts';

const MISSING = 'f'.repeat(40);
const motion = `@layer base { .label { color: var(--color-text-primary); } }
	.label { animation: pulse 1s infinite; }
	@keyframes pulse { to { opacity: 0.5; } }`;

describe('커밋에 묶은 장면', () => {
	let repo: PinnedRepo;
	let first: string;
	let reply: Extract<BuildJson, { ok: true }>;

	const read = (file: string): Promise<string> => readFile(join(reply.dir, file), 'utf8');
	const textOf = async (scene: string): Promise<{ js: string; css: string }> => {
		const files = reply.manifest.scenes[scene];
		if (!files) throw new Error(`${scene} 이 세대에 없다`);
		return { js: await read(files.js), css: (await Promise.all(files.css.map(read))).join('\n') };
	};

	beforeAll(async () => {
		repo = await pinnedRepo();
		first = await repo.commit({
			'scenes/_shared/label.ts': "export const label = '함께 쓰는 옛 글';\n",
			'scenes/_shared/mark.ts': "export const mark = '그대로인 글';\n",
			'scenes/_shared/other.ts': 'export const other = 1;\n',
			'scenes/edited/scene.ts': sceneTs('edited'),
			'scenes/edited/Scene.svelte': sceneSvelte('고치기 전', '', motion),
			'scenes/quiet/scene.ts': sceneTs('quiet'),
			'scenes/quiet/Scene.svelte': sceneSvelte('늘 같은 장면'),
			'scenes/still/scene.ts': sceneTs('still'),
			'scenes/still/Scene.svelte': sceneSvelte('{mark}', "import { mark } from '../_shared/mark.ts';"),
			'scenes/linked/scene.ts': sceneTs('linked'),
			'scenes/linked/Scene.svelte': sceneSvelte('{label}', "import { label } from '../_shared/label.ts';"),
			'scenes/gone/scene.ts': sceneTs('gone'),
			'scenes/gone/Scene.svelte': sceneSvelte('지운 장면'),
			'scenes/rough/scene.ts': sceneTs('rough'),
			'scenes/rough/Scene.svelte': sceneSvelte('{label}', "import { label } from './nowhere.ts';"),
			'scenes/clocky/scene.ts': sceneTs('clocky'),
			'scenes/clocky/Scene.svelte': sceneSvelte('{n}', 'const n = Math.random();'),
			'scenes/moody/scene.ts': sceneTs('moody', "if (Object.keys({}).length === 0) throw new Error('선언을 읽을 수 없다');"),
			'scenes/moody/Scene.svelte': sceneSvelte('평가되지 않는 장면')
		});
		await repo.commit({
			'scenes/_shared/label.ts': "export const label = '함께 쓰는 새 글';\n",
			'scenes/_shared/other.ts': 'export const other = 2;\n',
			'scenes/edited/Scene.svelte': sceneSvelte('고친 뒤', '', motion),
			'scenes/gone': null,
			'scenes/rough/Scene.svelte': sceneSvelte('고친 장면'),
			'scenes/clocky/Scene.svelte': sceneSvelte('고친 장면'),
			'scenes/moody/scene.ts': sceneTs('moody'),
			'decks/talk/deck.json': deckJson({
				id: 'talk', title: '시험 덱', segments: [
					withTake('edited', 'edited', { scene: 'edited', at: first }),
					withTake('quiet', 'quiet', { scene: 'quiet', at: first }),
					withTake('still', 'still', { scene: 'still', at: first }),
					withTake('linked', 'linked', { scene: 'linked', at: first }),
					withTake('gone', 'quiet', { scene: 'gone', at: first }),
					withTake('rough', 'rough', { scene: 'rough', at: first }),
					withTake('moody', 'moody', { scene: 'moody', at: first }),
					segment('clocky', { scene: `clocky@${first}` }),
					segment('lost', { scene: `quiet@${MISSING}` }),
					segment('never', { scene: `never@${first}` })
				]
			}),
			'library/items/saved.json': JSON.stringify({ v: 1, segment: segment('saved', { scene: `still@${first}` }) })
		});
		reply = built(await repo.build());
	}, 180_000);
	afterAll(() => repo?.cleanup());

	it('제자리에서 고친 장면의 옛 모습을 지금 모습과 함께 짓는다', async () => {
		expect((await textOf('edited')).js).toContain('고친 뒤');
		const pinned = await textOf(`edited@${first}`);
		expect(pinned.js).toContain('고치기 전');
		expect(pinned.js).not.toContain('고친 뒤');
		expect(reply.manifest.scenes[`edited@${first}`]).toMatchObject({ preview: null, meta: { id: `edited@${first}`, name: 'edited' } });
	});

	it('클래스·레이어·키프레임의 이름이 지금 장면과 겹치지 않는다', async () => {
		const names = (css: string, pattern: RegExp): Set<string> => new Set([...css.matchAll(pattern)].map(([name]) => name));
		const [now, then] = [(await textOf('edited')).css, (await textOf(`edited@${first}`)).css];
		for (const pattern of [/svelte-[0-9a-z]{6,}/g, /@keyframes [\w-]+/g, /@layer ph-scene-[\w-]+/g]) {
			const [a, b] = [names(now, pattern), names(then, pattern)];
			expect(a.size, String(pattern)).toBeGreaterThan(0);
			expect(b.size, String(pattern)).toBeGreaterThan(0);
			expect([...a].filter((name) => b.has(name)), String(pattern)).toEqual([]);
		}
	});

	it('그때와 코드가 같은 장면은 묶지 않는다', () => {
		expect(Object.keys(reply.manifest.scenes)).not.toContain(`quiet@${first}`);
		expect(reply.manifest.samePins ?? []).not.toContain(`quiet@${first}`);
		// 라이브러리는 이름에 커밋을 적었으므로 코드가 같아도 그 이름으로 싣는다
		expect(Object.keys(reply.manifest.scenes)).toContain(`still@${first}`);
	});

	it('닿는 공용 파일이 바뀐 장면과 지금은 지운 장면을 그 커밋의 코드로 짓는다', async () => {
		expect(Object.keys(reply.manifest.scenes)).toContain(`linked@${first}`);
		const chunks = (await listFiles(reply.dir)).filter((file) => file.endsWith('.js'));
		const code = (await Promise.all(chunks.map(read))).join('\n');
		expect(code).toContain('함께 쓰는 옛 글');
		expect(code).toContain('함께 쓰는 새 글');
		expect(Object.hasOwn(reply.manifest.scenes, 'gone')).toBe(false);
		expect((await textOf(`gone@${first}`)).js).toContain('지운 장면');
	});

	it('짓지 못한 것은 그것만 빼고 까닭을 적는다', () => {
		const failed = new Map(reply.manifest.failedPins?.map(({ name, message }) => [name, message]));
		expect([...failed.keys()].sort()).toEqual(
			[`clocky@${first}`, `moody@${first}`, `never@${first}`, `quiet@${MISSING}`, `rough@${first}`].sort()
		);
		expect(failed.get(`quiet@${MISSING}`)).toMatch(/커밋 f{12} 을 저장소에서 찾지 못했습니다/);
		expect(failed.get(`never@${first}`)).toMatch(/에 없는 슬라이드 코드입니다: never$/);
		expect(failed.get(`clocky@${first}`)).toContain('Math.random');
		expect(failed.get(`moody@${first}`)).toContain('선언을 읽을 수 없다');
		expect(failed.get(`rough@${first}`)).toContain('nowhere');
		// 까닭에는 이 기기의 경로를 싣지 않는다
		for (const message of failed.values()) expect(message).not.toContain(repo.dir);
		for (const name of failed.keys()) expect(Object.hasOwn(reply.manifest.scenes, name)).toBe(false);
	});
});

describe('쓰지 않는 공용 파일만 바뀐 장면', () => {
	it('지어 본 뒤 지금 장면과 같으면 뺀다. 이름에 커밋을 적은 것은 싣고, 둘은 다른 세대다', async ({ onTestFinished }) => {
		const repo = await pinnedRepo();
		onTestFinished(repo.cleanup);
		const at = await repo.commit({
			'scenes/_shared/mark.ts': "export const mark = '그대로인 글';\n",
			'scenes/_shared/other.ts': 'export const other = 1;\n',
			'scenes/still/scene.ts': sceneTs('still'),
			'scenes/still/Scene.svelte': sceneSvelte('{mark}', "import { mark } from '../_shared/mark.ts';")
		});
		await repo.put({
			'scenes/_shared/other.ts': 'export const other = 2;\n',
			'decks/talk/deck.json': deckJson({ id: 'talk', title: '덱', segments: [withTake('still', 'still', { scene: 'still', at })] })
		});
		const kept = built(await repo.build()).manifest;
		expect(kept.samePins).toEqual([`still@${at}`]);
		expect(kept.failedPins).toBeUndefined();
		expect(Object.keys(kept.scenes)).toEqual(['still']);
		expect(built(await repo.build()).manifest).toEqual(kept);

		await repo.put({
			'decks/talk/deck.json': deckJson({ id: 'talk', title: '덱', segments: [segment('still', { scene: `still@${at}` })] })
		});
		const written = built(await repo.build()).manifest;
		expect(written.id).not.toBe(kept.id);
		expect(written.samePins).toBeUndefined();
		expect(Object.keys(written.scenes)).toEqual(['still', `still@${at}`]);
	}, 120_000);
});

describe('무시한 파일이 있는 내용', () => {
	it('쓰지 않는 것은 견주지 않고, 지금 장면이 쓰면 그 커밋의 모습을 따로 싣는다', async ({ onTestFinished }) => {
		const repo = await pinnedRepo();
		onTestFinished(repo.cleanup);
		const glob = "const words = Object.values(import.meta.glob<string>('./data/*.ts', { eager: true, import: 'word' })).join();";
		const first = await repo.commit({
			'.gitignore': 'node_modules/\n*~\n',
			'scenes/plain/scene.ts': sceneTs('plain'), 'scenes/plain/Scene.svelte': sceneSvelte('글'),
			'scenes/named/scene.ts': sceneTs('named'), 'scenes/named/Scene.svelte': sceneSvelte('{word}', "import { word } from './given';"),
			'scenes/named/given.ts': "export const word = '가';\n"
		});
		const deck = (at: string, ...ids: string[]) => deckJson({
			id: 'talk', title: '시험 덱', segments: ids.map((id) => withTake(id, id, { scene: id, at }))
		});
		await repo.put({ 'scenes/plain/Scene.svelte~': sceneSvelte('편집기가 남긴 앞 글'), 'decks/talk/deck.json': deck(first, 'plain', 'named') });
		expect(built(await repo.build()).manifest).not.toHaveProperty('pins');

		// 확장자를 적지 않은 부름에서는 given.js 가 given.ts 보다 앞선다
		await repo.put({ '.gitignore': 'node_modules/\n*~\n*.js\n', 'scenes/named/given.js': "export const word = '나';\n" });
		const named = built(await repo.build()).manifest;
		expect([named.pins, Object.keys(named.scenes)]).toEqual([[`named@${first}:at`], ['named', 'plain', `named@${first}`]]);

		// glob 이 부르는 파일은 글에 이름이 없다
		await repo.put({ 'scenes/named/given.js': null });
		const second = await repo.commit({
			'.gitignore': 'node_modules/\n*~\n*.local.ts\n',
			'scenes/globbed/scene.ts': sceneTs('globbed'), 'scenes/globbed/Scene.svelte': sceneSvelte('{words}', glob),
			'scenes/globbed/data/a.ts': "export const word = '가';\n"
		});
		await repo.put({ 'scenes/globbed/data/b.local.ts': "export const word = '나';\n", 'decks/talk/deck.json': deck(second, 'globbed') });
		expect(Object.keys(built(await repo.build()).manifest.scenes)).toContain(`globbed@${second}`);
	}, 120_000);
});
