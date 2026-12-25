/** 편집 화면에 주는 세대의 커밋. 그 세대의 장면 코드와 내용이 모두 같은 커밋만 주고, 틀릴 수 있으면 주지 않는다. */
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createGenerations, editorScreen, type BuildEventJson } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER } from '../helpers/build.ts';
import { deckJson } from '../helpers/decks.ts';
import { pinnedRepo, sceneSvelte, sceneTs, segment } from '../helpers/pinned.ts';
import { themeCss } from '../helpers/theme.ts';

it('장면을 커밋한 그대로 지은 세대에만 커밋을 주고, 커밋하지 않은 장면 변경이 있으면 null 이다', async () => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const deck = (scene: string) => deckJson({ id: 'talk', title: '시험 덱', segments: [segment('one', { scene })] });
	const first = await repo.commit({
		'scenes/title/scene.ts': sceneTs('title'), 'scenes/title/Scene.svelte': sceneSvelte('제목'), 'decks/talk/deck.json': deck('title')
	});
	const events: BuildEventJson[] = [];
	const generations = createGenerations({ settings: repo.request, builderJs: BUILDER, onBuild: (event) => events.push(event) });
	onTestFinished(() => generations.close());
	const commit = async () => (await generations.withCommit()).commit;
	const rebuilt = (count: number) => vi.waitFor(() => expect(events).toHaveLength(count), { timeout: 45_000 });

	expect(await commit()).toBe(first);
	expect(editorScreen(await generations.withCommit(), () => null)?.generation).toMatchObject({ commit: first, failedPins: [] });

	// 덱만 저장하는 동안에는 장면을 마지막으로 바꾼 커밋 그대로다
	await repo.commit({ 'decks/talk/deck.json': deck('none') });
	expect(await commit()).toBe(first);

	// 고친 바로 뒤에는 세대가 아직 옛 코드이고, 다시 지은 뒤에는 그 코드의 커밋이 없다
	await repo.put({ 'scenes/title/Scene.svelte': sceneSvelte('고친 제목') });
	expect(await commit()).toBeNull();
	await rebuilt(2);
	expect(await commit()).toBeNull();
	// 커밋하면 다시 짓지 않아도 그 커밋이 된다
	const second = await repo.commit();
	expect(await commit()).toBe(second);
	expect(events).toHaveLength(2);

	// 장면이 아닌 파일의 변경은 장면 코드를 바꾸지 않는다
	await repo.put({ 'themes/ink/theme.css': themeCss('ink') });
	expect(await commit()).toBe(second);
	await rebuilt(3);
	expect(await commit()).toBe(second);

	// 커밋에 없는 파일이 하나라도 있으면 같은 장면 코드가 아니다
	await repo.put({ 'scenes/_shared/new.ts': 'export {};\n' });
	expect(await commit()).toBeNull();
	await rebuilt(4);
	expect(await commit()).toBeNull();
	await repo.put({ 'scenes/_shared': null });
	await rebuilt(5);
	expect(await commit()).toBe(second);
	// 링크가 가리키는 파일은 커밋에 없을 수 있다
	await symlink('../title/Scene.svelte', join(repo.root, 'scenes/title/linked.svelte'));
	await repo.commit();
	await rebuilt(6);
	expect(await commit()).toBeNull();
}, 240_000);
