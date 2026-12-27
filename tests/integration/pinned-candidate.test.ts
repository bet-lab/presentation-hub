/** 저장과 반영의 후보 검사는 .git 이 없는 사본에서 짓는다. 묶은 장면의 커밋은 원래 저장소에서 찾고, 그 커밋이 후보의 이력에 있는지 본다. */
import { ChildProcess } from 'node:child_process';
import { expect, it, onTestFinished, vi } from 'vitest';
import { validateWriteCandidate, withValidatedWriteCandidate } from '../../src/apps/hub-server/validate-write.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import type { BuildMemory } from '../../src/slices/stage-build/build-memory.server.ts';
import { checkCandidate, type CandidatePorts, type CheckedCandidate } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { deckJson } from '../helpers/decks.ts';
import { pinnedRepo, sceneSvelte, sceneTs, segment, withTake } from '../helpers/pinned.ts';

const DECK = 'decks/talk/deck.json';
const deck = (...segments: object[]): string => deckJson({ id: 'talk', title: '시험 덱', segments });

/** 장면 둘 가운데 edited 만 제자리에서 고친 내용 리포와, 후보 검사에 넘길 입력 */
async function setup() {
	const repo = await pinnedRepo();
	onTestFinished(async () => {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
		await repo.cleanup();
	});
	vi.stubEnv('pnpm_config_offline', 'true');
	const spawn = vi.spyOn(ChildProcess.prototype as unknown as { spawn(o: { args?: string[] }): unknown }, 'spawn');
	const builds = () => spawn.mock.calls.filter(([{ args }]) => args?.some((arg) => arg.includes('/build/builder.js'))).length;
	const memory: BuildMemory = new Map();
	const issues: string[] = [];
	const input = (commit: string) => {
		issues.length = 0;
		return {
			hubRoot: HUB, contentRoot: repo.root, commit, testResources: false, memory, report: (line: string) => { issues.push(line); }
		};
	};
	const first = await repo.commit({
		'scenes/edited/scene.ts': sceneTs('edited'), 'scenes/edited/Scene.svelte': sceneSvelte('고치기 전'),
		'scenes/quiet/scene.ts': sceneTs('quiet'), 'scenes/quiet/Scene.svelte': sceneSvelte('늘 같은 장면')
	});
	const second = await repo.commit({
		'scenes/edited/Scene.svelte': sceneSvelte('고친 뒤'), [DECK]: deck(segment('one', { scene: 'edited' }))
	});
	const manifests = () => [...memory.values()].map(({ manifest }) => manifest);
	return { repo, builds, manifests, issues, input, first, second };
}

it('저장이 부르는 묶은 장면을 저장소에서 꺼내 짓고, 필요한 것이 늘지 않은 저장은 다시 짓지 않는다', async () => {
	const { repo, builds, manifests, issues, input, first, second } = await setup();
	const drawn: string[][] = [];
	// 버전이 있는 덱의 꼴은 덱을 읽는 쪽이 본다. 여기서는 그 덱이 부르는 장면만 본다
	const ports: CandidatePorts = {
		readCheckout, listScenes: scanScenes,
		listDecks: async () => ({ decks: [{ id: 'talk', theme: 'default' }], unreadable: [] }),
		checkMedia: async () => ({ missing: [], derived: [], unreadable: [], decks: 1, media: 0 }),
		checkScenes: async ({ scenes }) => {
			drawn.push(scenes);
			return { ok: true, failures: [], skipped: [] };
		}
	};
	const save = async (text: string) => {
		const commit = await repo.commit({ [DECK]: text });
		return checkCandidate({ ...input(commit), base: commit + '^1' }, ports);
	};

	expect(await save(deck(withTake('one', 'edited', { scene: 'edited', at: first }))), issues.join()).toBe(true);
	expect(builds()).toBe(1);
	expect(Object.keys(manifests()[0]?.scenes ?? {})).toContain(`edited@${first}`);
	expect(manifests()[0]?.failedPins).toBeUndefined();

	// 버전을 바꾼 저장, 코드가 같은 모습을 남긴 저장, 버전을 지운 저장은 앞의 답을 다시 쓴다
	for (const segments of [
		[withTake('one', `edited@${first}`, { scene: 'edited', at: second })],
		[segment('one', { scene: `edited@${first}` }), withTake('two', 'quiet', { scene: 'quiet', at: first })],
		[segment('one', { scene: 'edited' })]
	]) expect(await save(deck(...segments)), issues.join()).toBe(true);
	expect(builds()).toBe(1);

	// 새 묶음은 새로 짓는다
	expect(await save(deck(segment('one', { scene: `quiet@${second}` }))), issues.join()).toBe(true);
	expect(builds()).toBe(2);
	expect(drawn).toEqual([]);

	// 장면을 고친 저장은 지금 장면만 그려 본다. 묶은 장면은 들어올 때 검사를 받았다
	await repo.put({ 'scenes/quiet/Scene.svelte': sceneSvelte('고친 조용한 장면') });
	expect(await save(deck(segment('one', { scene: `quiet@${second}` }))), issues.join()).toBe(true);
	expect(drawn.map((scenes) => scenes.toSorted())).toEqual([['edited', 'quiet']]);
}, 240_000);

it('짓지 못하는 묶은 장면이 있어도 받고, 이력에 없는 커밋은 어느 덱의 어느 구간인지 알리며 거절한다', async () => {
	const { repo, manifests, issues, input, first, second } = await setup();
	const save = async (files: Record<string, string>) => validateWriteCandidate(input(await repo.commit(files)));
	const usable = deck(segment('one', { scene: `edited@${first}` }), segment('two', { scene: `never@${first}` }));
	expect(await save({ [DECK]: usable }), issues.join()).toBe(true);
	expect(manifests().at(-1)?.failedPins?.map(({ name }) => name)).toEqual([`never@${first}`]);

	// 다른 가지의 커밋은 그 가지를 지우면 사라진다
	const tree = (await repo.git('rev-parse', first + '^{tree}')).trim();
	const aside = (await repo.git('commit-tree', tree, '-p', first, '-m', '옆 가지')).trim();
	expect(await save({
		[DECK]: deck(segment('one', { scene: 'edited' }), segment('two', { scene: `edited@${aside}` })),
		'library/items/kept.json': JSON.stringify({ v: 1, segment: { scene: `quiet@${'e'.repeat(40)}` } })
	})).toBe(false);
	expect(issues).toHaveLength(2);
	expect(issues[0]).toMatch(new RegExp(`^덱 talk · 2번 구간 · /scene · 슬라이드 코드의 커밋 ${aside.slice(0, 12)} 이 이 내용의 이력에 없습니다`));
	expect(issues[1]).toMatch(/^library\/items\/kept\.json#\/segment\/scene · 슬라이드 코드의 커밋 e{12} /);

	// 합치면 이력에 든다. 반영 검사는 새로 지은 세대를 넘긴다
	await repo.git('rm', '--quiet', 'library/items/kept.json');
	await repo.git('commit', '--quiet', '-m', '잘못 적은 항목을 지운다');
	await repo.git('merge', '--quiet', '--no-ff', '-m', '합치기', aside);
	const use = vi.fn<(candidate: CheckedCandidate) => Promise<void>>(async () => {});
	const merged = await repo.commit({
		[DECK]: deck(segment('one', { scene: 'edited' }), segment('two', { scene: `edited@${aside}` }), segment('three', { scene: `never@${first}` }))
	});
	expect(await withValidatedWriteCandidate(input(merged), use, undefined, second), issues.join()).toBe(true);
	const { generation: { manifest } = {}, failedPins = [] } = use.mock.calls[0]?.[0] ?? {};
	expect(failedPins.map(({ name }) => name)).toEqual([`never@${first}`]);
	for (const { message } of failedPins) expect(message).not.toContain(repo.root);
	expect(manifest?.pins).toEqual([`edited@${aside}`, `never@${first}:missing`]);
	expect(Object.keys(manifest?.scenes ?? {})).toContain(`edited@${aside}`);
}, 240_000);
