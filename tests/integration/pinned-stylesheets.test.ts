/**
 * .css 파일의 클래스에는 범위가 붙지 않아 문서 전체에 닿는다. 함께 싣는 장면이 같은 .css 를 다른 내용으로 부르면 한 문서에서 서로를 바꾸므로,
 * 그런 묶은 장면은 싣지 않고 까닭을 적는다.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { withBakeSources } from '../../src/slices/stage-build/builder.server.ts';
import { HUB } from '../helpers/build.ts';
import { deckJson } from '../helpers/decks.ts';
import { built, pinnedRepo, sceneSvelte, sceneTs, segment } from '../helpers/pinned.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const card = (size: number): string => `.card { font-size: ${size}px; }\n`;
const svg = (fill: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="${fill}"/></svg>\n`;
const scene = (id: string, label: string, script = "import './card.css';", style?: string): Record<string, string> => ({
	[`scenes/${id}/scene.ts`]: sceneTs(id), [`scenes/${id}/Scene.svelte`]: sceneSvelte(label, script, style)
});
const deck = (...names: string[]): string =>
	deckJson({ id: 'talk', title: '시험 덱', segments: names.map((name, i) => segment(`s${i}`, { scene: name })) });

/** 같은 장면들을 두 번 커밋한다. 앞의 것이 옛 모습이다 */
async function setup() {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const shared = "import './shared.css';";
	const read = "import a from './a.css?raw'; import b from './b.css?inline'; import c from './c.css?url'; const read = [a, b, c].length;";
	const module = "import styles from './card.module.css'; const read = styles.card;";
	const inStyle = "@import './card.css'; h2 { margin: 0; }";
	const first = await repo.commit({
		'scenes/_shared/tone.css': '.tone { opacity: 1; }\n',
		...scene('same', '옛 글'), 'scenes/same/card.css': card(20), 'scenes/same/unused.css': card(20),
		...scene('scoped', '글', '', 'h2 { margin: 0; font-size: 20px; }'),
		...scene('sized', '글'), 'scenes/sized/card.css': card(20),
		...scene('nested', '글', shared), 'scenes/nested/shared.css': "@import '../_shared/tone.css';\n.nested { opacity: 1; }\n",
		...scene('pictured', '글'), 'scenes/pictured/card.css': '.card { background: url(./mark.svg); }\n', 'scenes/pictured/mark.svg': svg('#111111'),
		...scene('moved', '글'), 'scenes/moved/card.css': card(20),
		...scene('added', '글', ''),
		...scene('noted', '글'), 'scenes/noted/card.css': card(20),
		...scene('read', '{read}', read), 'scenes/read/a.css': card(20), 'scenes/read/b.css': card(20), 'scenes/read/c.css': card(20),
		...scene('module', '{read}', module), 'scenes/module/card.module.css': card(20),
		...scene('leaky', '{read}', module), 'scenes/leaky/card.module.css': '.card :global(.label) { font-size: 20px; }\n',
		...scene('styled', '글', '', inStyle), 'scenes/styled/card.css': card(20),
		...scene('gone', '지운 장면'), 'scenes/gone/card.css': card(20)
	});
	const second = await repo.commit({
		'scenes/_shared/tone.css': '.tone { opacity: 0.5; }\n',
		// 부르지 않는 .css 는 그림에 닿지 않는다
		...scene('same', '새 글'), 'scenes/same/unused.css': card(40),
		...scene('scoped', '글', '', 'h2 { margin: 0; font-size: 40px; }'),
		'scenes/sized/card.css': card(40),
		'scenes/pictured/mark.svg': svg('#222222'),
		...scene('moved', '글', '', '.label { font-size: 20px; }'), 'scenes/moved/card.css': null,
		...scene('added', '글'), 'scenes/added/card.css': card(20),
		'scenes/noted/card.css': '/* 크기만 정한다 */\n.card\n{\n\tfont-size:20px; /* 그대로 */\n}\n',
		'scenes/read/a.css': card(40), 'scenes/read/b.css': card(40), 'scenes/read/c.css': card(40),
		'scenes/module/card.module.css': card(40),
		'scenes/leaky/card.module.css': '.card :global(.label) { font-size: 40px; }\n',
		'scenes/styled/card.css': card(40),
		'scenes/gone/card.css': card(40)
	} as Record<string, string | null>);
	await repo.put({ 'scenes/gone': null });
	return { repo, first, second };
}

it('부르는 .css 파일이 지금 장면과 다른 묶은 장면만 빼고 까닭을 적는다', async () => {
	const { repo, first, second } = await setup();
	const kept = ['same', 'scoped', 'noted', 'read', 'module'].map((id) => `${id}@${first}`);
	const lost = ['sized', 'nested', 'pictured', 'moved', 'added', 'leaky', 'styled'].map((id) => `${id}@${first}`);
	const gone = [first, second].map((at) => `gone@${at}`).sort();
	await repo.put({ 'decks/talk/deck.json': deck(...kept, ...lost, ...gone) });
	const { manifest } = built(await repo.build());
	// 지운 장면은 지금 모습이 없으므로 이름이 앞선 것을 기준으로 삼는다
	expect(manifest.failedPins?.map(({ name }) => name)).toEqual([...lost, gone[1]].sort());
	expect(Object.keys(manifest.scenes).filter((name) => name.includes('@'))).toEqual([...kept, gone[0]].sort());
	for (const { name, message } of manifest.failedPins ?? []) {
		expect(message, name).toContain(name.startsWith('gone') ? '같은 이름의 이전 컴포넌트(커밋' : '현재 컴포넌트의 것과');
		expect(message, name).toMatch(/\.css 파일이 .*다릅니다.*<style>/);
		expect(message, name).toContain(name.startsWith('nested') ? '(scenes/_shared/tone.css)' : `(scenes/${name.split('@')[0]}/`);
	}
	expect(manifest.failedPins?.map(({ against }) => against).filter(Boolean)).toEqual([gone[0]]);
	expect(built(await repo.build()).manifest).toEqual(manifest);

	// 기준이던 버전을 덱에서 지우면 남은 버전은 겹칠 것이 없다
	await repo.put({ 'decks/talk/deck.json': deck(gone[1]) });
	const { manifest: later } = built(await repo.build());
	expect(later.failedPins).toBeUndefined();
	expect(Object.keys(later.scenes)).toContain(gone[1]);
}, 60_000);

it('이름이 다른 장면끼리도 함께 부르는 .css 파일의 내용이 다르면 묶은 장면을 뺀다', async () => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const ui = "import '../_shared/ui.css';";
	const first = await repo.commit({
		'scenes/_shared/ui.css': card(20), ...scene('later', '글', ui), ...scene('old', '옛 글', ui), ...scene('own', '제 파일만 부르는 글'),
		'scenes/own/card.css': card(20)
	});
	const second = await repo.commit({ 'scenes/_shared/ui.css': card(40) });
	const [older, own, newer] = [`old@${first}`, `own@${first}`, `later@${second}`];
	const build = async (files: Record<string, string | null>) => {
		await repo.put(files);
		const { manifest } = built(await repo.build());
		return { failed: manifest.failedPins, pinned: Object.keys(manifest.scenes).filter((name) => name.includes('@')) };
	};
	// 지금 장면이 부르는 것이 기준이다. 지금 장면이 부르지 않는 파일은 견주지 않는다
	const now = await build({
		...Object.fromEntries(['later', 'old', 'own'].map((id) => [`scenes/${id}`, null])),
		...scene('now', '지금 글', ui), 'decks/talk/deck.json': deck('now', older, own, newer)
	});
	expect(now.pinned).toEqual([newer, own]);
	expect(now.failed).toEqual([{ name: older, message: expect.stringMatching(/현재 컴포넌트 now의 것과 다릅니다\(scenes\/_shared\/ui\.css\)/) as string }]);

	// 지금 장면이 부르지 않으면 이름이 앞선 묶은 장면이 기준이 되고, 빠진 까닭에 그 이름을 남긴다
	const pins = await build({ 'scenes/now/Scene.svelte': sceneSvelte('지금 글') });
	expect(pins.pinned).toEqual([newer, own]);
	expect(pins.failed).toEqual([{ name: older, against: newer, message: expect.stringContaining('later') as string }]);
	expect(await build({ 'decks/talk/deck.json': deck('now', older, own) })).toEqual({ failed: undefined, pinned: [older, own] });

	// 허브의 장면이 부르는 같은 이름의 파일은 다른 파일이다
	const hubScenes = join(repo.request.hubRoot, 'src/scenes');
	for (const [path, text] of [
		['_shared/ui.css', card(30)], ['basic/scene.ts', sceneTs('basic')], ['basic/Scene.svelte', sceneSvelte('허브 글', ui)]
	] as const) {
		await mkdir(dirname(join(hubScenes, path)), { recursive: true });
		await writeFile(join(hubScenes, path), text);
	}
	expect(await build({})).toEqual({ failed: undefined, pinned: [older, own] });
}, 120_000);

it('한 파일로 구울 때는 함께 싣는 두 모습의 .css 가 다르면 거절한다', async () => {
	const { repo, first } = await setup();
	const [sized, same] = [`sized@${first}`, `same@${first}`];
	// 다른 장면이 부르는 같은 파일도 함께 싣지 못한다
	await repo.put({
		'decks/talk/deck.json': deck('sized', sized, 'same', same), 'scenes/borrows/scene.ts': sceneTs('borrows'),
		'scenes/borrows/Scene.svelte': sceneSvelte('빌려 쓰는 글', "import '../sized/card.css';")
	});
	const bake = (...sceneIds: string[]) => withBakeSources(
		{ ...repo.request, hubRoot: repo.request.hubRoot }, scanScenes, HUB_THEME_CONTRACT,
		(source) => source.build({ sceneIds, entry: join(HUB, 'src/apps/player/baked.ts') }, ['cut']), [sized, same]
	);
	expect(await bake('same', same)).toMatchObject({ ok: true });
	expect(await bake('sized', sized)).toMatchObject({
		ok: false, errors: [{ rule: 'compile-failed', scene: sized, message: expect.stringContaining('.css') as string }]
	});
	expect(await bake('borrows', sized)).toMatchObject({ ok: false, errors: [{ scene: sized }] });
	expect(await bake('borrows', same)).toMatchObject({ ok: true });
}, 60_000);
