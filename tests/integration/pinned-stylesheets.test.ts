/**
 * .css 파일의 클래스에는 범위가 붙지 않아 문서 전체에 닿는다. 지금 장면과 묶은 장면이 다른 .css 를 부르면 한 문서에서 서로를 바꾸므로,
 * 그런 묶은 장면은 싣지 않고 까닭을 적는다.
 */
import { join } from 'node:path';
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
	const first = await repo.commit({
		'scenes/_shared/tone.css': '.tone { opacity: 1; }\n',
		...scene('same', '옛 글'), 'scenes/same/card.css': card(20), 'scenes/same/unused.css': card(20),
		...scene('scoped', '글', '', 'h2 { margin: 0; font-size: 20px; }'),
		...scene('sized', '글'), 'scenes/sized/card.css': card(20),
		...scene('nested', '글', shared), 'scenes/nested/shared.css': "@import '../_shared/tone.css';\n.nested { opacity: 1; }\n",
		...scene('pictured', '글'), 'scenes/pictured/card.css': '.card { background: url(./mark.svg); }\n', 'scenes/pictured/mark.svg': svg('#111111'),
		...scene('moved', '글'), 'scenes/moved/card.css': card(20),
		...scene('added', '글', ''),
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
		'scenes/gone/card.css': card(40)
	} as Record<string, string | null>);
	await repo.put({ 'scenes/gone': null });
	return { repo, first, second };
}

it('부르는 .css 파일이 지금 장면과 다른 묶은 장면만 빼고 까닭을 적는다', async () => {
	const { repo, first, second } = await setup();
	const old = ['same', 'scoped', 'sized', 'nested', 'pictured', 'moved', 'added'].map((id) => `${id}@${first}`);
	const gone = [first, second].map((at) => `gone@${at}`).sort();
	await repo.put({ 'decks/talk/deck.json': deck(...old, ...gone) });
	const { manifest } = built(await repo.build());
	// 지운 장면은 지금 모습이 없으므로 이름이 앞선 것을 기준으로 삼는다
	const failed = ['sized', 'nested', 'pictured', 'moved', 'added'].map((id) => `${id}@${first}`).concat(gone[1]).sort();
	expect(manifest.failedPins?.map(({ name }) => name)).toEqual(failed);
	expect(Object.keys(manifest.scenes).filter((name) => name.includes('@'))).toEqual([gone[0], `same@${first}`, `scoped@${first}`].sort());
	for (const { name, message } of manifest.failedPins ?? []) {
		expect(message, name).toContain(name.startsWith('gone') ? '같은 이름의 다른 묶은 장면' : '지금 장면');
		expect(message, name).toMatch(/\.css 파일이 .*다릅니다\..*<style>/);
	}
	expect(built(await repo.build()).manifest).toEqual(manifest);

	// 기준이던 버전을 덱에서 지우면 남은 버전은 겹칠 것이 없다
	await repo.put({ 'decks/talk/deck.json': deck(gone[1]) });
	const { manifest: later } = built(await repo.build());
	expect(later.failedPins).toBeUndefined();
	expect(Object.keys(later.scenes)).toContain(gone[1]);
}, 60_000);

it('한 파일로 구울 때는 함께 싣는 두 모습의 .css 가 다르면 거절한다', async () => {
	const { repo, first } = await setup();
	const [sized, same] = [`sized@${first}`, `same@${first}`];
	await repo.put({ 'decks/talk/deck.json': deck('sized', sized, 'same', same) });
	const bake = (...sceneIds: string[]) => withBakeSources(
		{ ...repo.request, hubRoot: repo.request.hubRoot }, scanScenes, HUB_THEME_CONTRACT,
		(source) => source.build({ sceneIds, entry: join(HUB, 'src/apps/player/baked.ts') }, ['cut']), [sized, same]
	);
	expect(await bake('same', same)).toMatchObject({ ok: true });
	expect(await bake('sized', sized)).toMatchObject({
		ok: false, errors: [{ rule: 'compile-failed', scene: sized, message: expect.stringContaining('.css') as string }]
	});
}, 60_000);
