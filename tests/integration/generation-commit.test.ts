/** 편집 화면에 주는 세대의 커밋. 그 세대의 장면 코드와 내용이 모두 같은 커밋만 주고, 틀릴 수 있으면 주지 않는다. */
import { readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createGenerations, editorScreen, type BuildEventJson } from '../../src/slices/stage-build/index.server.ts';
import { sceneCommit } from '../../src/slices/stage-build/pinned-scenes.server.ts';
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
	expect(editorScreen(await generations.withCommit(), () => null).screen?.generation).toMatchObject({ commit: first, failedPins: [] });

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

it.each([['NFC', 'NFD'], ['NFD', 'NFC']])('한글 이름의 자모를 커밋은 %s 로, 폴더는 %s 로 적었어도 같은 이름으로 견준다', async (...forms) => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const text = "export const words = '글';\n";
	const [committed, kept] = forms.map((form) => 'scenes/title/그림 글.ts'.normalize(form));
	// macOS 의 Git 은 이름을 합쳐 적는다. 다른 기기에서 풀어 적은 채 커밋한 리포도 있다
	const git = (...args: string[]) => repo.git('-c', 'core.precomposeunicode=false', ...args);
	await repo.put({ 'scenes/title/scene.ts': sceneTs('title'), 'scenes/title/Scene.svelte': sceneSvelte('제목'), [committed]: text });
	await git('add', '--all');
	await git('commit', '--quiet', '-m', '내용');
	expect((await git('ls-tree', '-rz', '--name-only', 'HEAD', '--', 'scenes')).split('\0')).toContain(committed);
	await repo.put({ [committed]: null });
	await repo.put({ [kept]: text });
	expect(await readdir(join(repo.root, 'scenes/title'))).toContain(kept.split('/').at(-1));

	expect(await sceneCommit(repo.root)).toBe((await git('rev-parse', 'HEAD')).trim());
	await repo.put({ [kept]: text + '// 고친 글\n' });
	expect(await sceneCommit(repo.root)).toBeNull();
});

it('.gitignore 로 무시한 파일은 견주지 않고, 무시하지 않은 새 파일이 있으면 커밋이 없다', async () => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const commit = await repo.commit({
		'.gitignore': 'node_modules/\n*~\n*.log\n/scenes/title/임시 폴더/\n',
		'scenes/title/scene.ts': sceneTs('title'), 'scenes/title/Scene.svelte': sceneSvelte('제목')
	});
	await repo.put({
		'scenes/title/Scene.svelte~': sceneSvelte('편집기가 남긴 앞 글'), 'scenes/title/notes.log': '적어 둔 글\n',
		'scenes/title/임시 폴더/a.ts': 'export {};\n'
	});
	await symlink('Scene.svelte', join(repo.root, 'scenes/title/last.log'));
	expect(await sceneCommit(repo.root)).toBe(commit);
	await repo.put({ 'scenes/title/new.ts': 'export {};\n' });
	expect(await sceneCommit(repo.root)).toBeNull();
});

it('여러 폴더를 함께 읽어도 마지막 묶음의 변경과 하위 폴더의 링크를 놓치지 않는다', async () => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const files = Array.from({ length: 19 }, (_, i) => [`scenes/card-${i}/data/title.ts`, `export const id = ${i};`]);
	const commit = await repo.commit(Object.fromEntries(files));
	expect(await sceneCommit(repo.root)).toBe(commit);
	const path = 'scenes/card-9/data/title.ts';
	await repo.put({ [path]: 'export const id = 1;' });
	expect(await sceneCommit(repo.root)).toBeNull();
	await repo.put({ [path]: 'export const id = 9;' });
	expect(await sceneCommit(repo.root)).toBe(commit);
	await symlink('title.ts', join(repo.root, 'scenes/card-17/data/link.ts'));
	expect(await sceneCommit(repo.root)).toBeNull();
});

it('무시한 파일이라도 지은 장면이 쓰면 커밋을 주지 않는다', async () => {
	const repo = await pinnedRepo();
	onTestFinished(repo.cleanup);
	const glob = "const words = Object.values(import.meta.glob<string>('./data/*.ts', { eager: true, import: 'word' })).join();";
	const commit = await repo.commit({
		'.gitignore': 'node_modules/\n*.local.ts\n', 'scenes/title/scene.ts': sceneTs('title'),
		'scenes/title/Scene.svelte': sceneSvelte('{words}', glob), 'scenes/title/data/a.ts': "export const word = '가';\n"
	});
	await repo.put({ 'scenes/title/aside.local.ts': "export const word = '쓰지 않는 글';\n" });
	const read = async () => {
		const generations = createGenerations({ settings: repo.request, builderJs: BUILDER, onBuild: () => {} });
		try {
			return (await generations.withCommit()).commit;
		} finally {
			await generations.close();
		}
	};
	expect(await read()).toBe(commit);
	await repo.put({ 'scenes/title/data/b.local.ts': "export const word = '나';\n" });
	expect(await read()).toBeNull();
}, 120_000);
