/** 커밋에 묶은 장면을 새 장면으로 꺼내면, 제자리에서 고칠 수 있는 폴더에 그때와 같은 그림의 코드가 있다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyScene } from '../../src/slices/stage-build/index.server.ts';
import { deckJson } from '../helpers/decks.ts';
import { built, pinnedRepo, sceneSvelte, sceneTs, segment, type PinnedRepo } from '../helpers/pinned.ts';

const script = `import { label } from '../_shared/label';
	import { mark } from '../_shared/mark.ts';
	import Badge from './_shared/Badge.svelte';
	import type { Tone } from '../_shared/label.ts';
	const tone: Tone = 'calm';`;
const style = "@import '../_shared/frame.css'; h2 { background: url('../_shared/art/dot.svg'); }";
const dot = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg"><circle r="4" fill="${color}"/></svg>`;

describe('장면 꺼내기', () => {
	let repo: PinnedRepo;
	let first: string;

	beforeAll(async () => {
		repo = await pinnedRepo();
		first = await repo.commit({
			'scenes/_shared/label.ts': "import { deep } from './deep.ts';\nimport { mark } from './mark.ts';\nexport type Tone = 'calm';\nexport const label = '옛 글' + deep + mark;\n",
			'scenes/_shared/deep.ts': "export const deep = '깊은 옛 글';\n",
			'scenes/_shared/mark.ts': "export const mark = '그대로인 글';\n",
			'scenes/_shared/frame.css': ".label { outline: 3px solid; background: url('./art/dot.svg'); }\n",
			'scenes/_shared/art/dot.svg': dot('red'),
			'scenes/card/scene.ts': sceneTs('card'),
			'scenes/card/Scene.svelte': sceneSvelte('{label}{mark}{tone}<Badge />', script, style),
			'scenes/card/_shared/Badge.svelte': '<b>장면의 배지</b>\n',
			'scenes/card/preview.json': '{ "title": "보기" }\n',
			'scenes/wide/scene.ts': sceneTs('wide'),
			'scenes/wide/Scene.svelte': sceneSvelte('{all}', "const all = Object.keys(import.meta.glob('../_shared/*.ts')).length;"),
			'scenes/lost/scene.ts': sceneTs('lost'),
			'scenes/lost/Scene.svelte': sceneSvelte('{a}', "import { a } from '../_shared/nowhere.ts';")
		});
		await repo.commit({
			// label.ts 는 그대로이고 그것이 부르는 deep.ts 만 달라졌다
			'scenes/_shared/deep.ts': "export const deep = '깊은 새 글';\n",
			'scenes/_shared/art/dot.svg': dot('blue'),
			'scenes/card/Scene.svelte': sceneSvelte('지금 그림'),
			'scenes/card/_shared': null
		});
	}, 60_000);
	afterAll(() => repo?.cleanup());

	const copy = (wanted: string, id: string) => copyScene(repo.root, repo.request.hubRoot, wanted, id);
	const copied = async (wanted: string, id: string) => {
		const done = await copy(wanted, id);
		if ('problem' in done) throw new Error(done.problem);
		return { ...done, text: Object.fromEntries(done.files.map(({ path, bytes }) => [path, bytes.toString('utf8')])) };
	};

	it('그때와 다른 함께 쓰는 파일만 가져오고, 지금도 같은 것은 그대로 부른다', async () => {
		const { text, brought, shared, commit } = await copied(`card@${first.slice(0, 10)}`, 'card--old');
		expect(commit).toBe(first);
		expect(brought).toEqual(['_shared/art/dot.svg', '_shared/deep.ts', '_shared/frame.css', '_shared/label.ts']);
		expect(shared).toEqual(['_shared/mark.ts']);
		// 장면에 _shared 가 이미 있어 다른 폴더에 둔다
		expect(Object.keys(text).sort()).toEqual([
			'Scene.svelte', '_copied/_shared/art/dot.svg', '_copied/_shared/deep.ts', '_copied/_shared/frame.css', '_copied/_shared/label.ts',
			'_shared/Badge.svelte', 'preview.json', 'scene.ts'
		]);
		expect(text['Scene.svelte']).toBe(sceneSvelte('{label}{mark}{tone}<Badge />', script
			.replace("'../_shared/label'", "'./_copied/_shared/label'").replace("'../_shared/label.ts'", "'./_copied/_shared/label.ts'"),
		style.replaceAll('../_shared', './_copied/_shared')));
		expect(text['_copied/_shared/label.ts']).toContain("import { deep } from './deep.ts';\nimport { mark } from '../../../_shared/mark.ts';");
		expect(text['scene.ts']).toBe(sceneTs('card').replace("id: 'card'", "id: 'card--old', variantOf: 'card'"));
	});

	it('꺼낸 장면이 지어지고, 묶은 장면과 같은 코드와 스타일이다', async () => {
		const { files } = await copied(`card@${first}`, 'card--same');
		await repo.put({
			...Object.fromEntries(files.map(({ path, bytes }) => [`scenes/card--same/${path}`, bytes.toString('utf8')])),
			'scenes/wide/Scene.svelte': sceneSvelte('쓰지 않는 장면'), 'scenes/lost/Scene.svelte': sceneSvelte('쓰지 않는 장면'),
			'decks/talk/deck.json': deckJson({ id: 'talk', title: '시험 덱', segments: [segment('old', { scene: `card@${first}` })] })
		});
		const reply = built(await repo.build());
		const drawn = async (id: string) => {
			const scene = reply.manifest.scenes[id];
			if (!scene) throw new Error(`${id} 이 세대에 없다`);
			const read = (file: string) => readFile(join(reply.dir, file), 'utf8');
			const css = (await Promise.all(scene.css.map(read))).join('\n');
			const js = await read(scene.js);
			// 부르는 청크까지 읽는다. 이름에 든 해시와 장면의 이름, 소스의 자리만 서로 다르다
			const chunks = await Promise.all([...js.matchAll(/from\s*["'](\.[^"']+)["']/g)].map(([, file = '']) => read(join(scene.js, '..', file))));
			return { css: css.replace(/svelte-[\w-]+/g, 'svelte').replace(/ph-scene-[\w-]+/g, 'layer'), text: [js, ...chunks].join('\n') };
		};
		const [pinned, own] = [await drawn(`card@${first}`), await drawn('card--same')];
		expect(own.css).toBe(pinned.css);
		expect(own.css).toContain('red');
		for (const words of ['깊은 옛 글', '그대로인 글', '장면의 배지', '옛 글']) {
			expect(pinned.text).toContain(words);
			expect(own.text).toContain(words);
		}
		expect(own.text).not.toContain('깊은 새 글');
		expect(reply.manifest.scenes['card--same']?.meta).toMatchObject({ id: 'card--same', variantOf: 'card' });
	}, 120_000);

	it('커밋을 적지 않으면 저장하지 않은 지금 파일을 그대로 복사하고 이름만 바꾼다', async () => {
		await repo.put({ 'scenes/card/Scene.svelte': sceneSvelte('{mark}', "import { mark } from '../_shared/mark.ts';") });
		const { text, brought, shared } = await copied('card', 'poster');
		expect({ brought, shared }).toEqual({ brought: [], shared: [] });
		expect(text['Scene.svelte']).toBe(sceneSvelte('{mark}', "import { mark } from '../_shared/mark.ts';"));
		expect(text['scene.ts']).toBe(sceneTs('poster').replace("name: 'poster'", "name: 'card'"));
	});

	it('이름이 있거나 규칙과 다르거나, 옮기면 달라질 장면이면 까닭을 말한다', async () => {
		await repo.put({ 'scenes/taken/scene.ts': sceneTs('taken') });
		for (const [wanted, id, reason] of [
			['card', 'taken', '이미 있습니다'], ['card', 'Card', '이름으로 쓸 수 없습니다'], ['card', 'map--old', 'map 장면의 변형 이름입니다'],
			['nothing', 'other', 'scenes/에 없습니다'], [`nothing@${first}`, 'other', '커밋에 nothing 장면이 없습니다'],
			['card@ffffffff', 'other', '커밋을 찾지 못했습니다'], ['card@HEAD', 'other', '장면의 이름이 아닙니다'],
			[`wide@${first}`, 'other', '한꺼번에 부르고'], [`lost@${first}`, 'other', '그 커밋에 없습니다']
		] as const) {
			expect(await copy(wanted, id), `${wanted} ${id}`).toEqual({ problem: expect.stringContaining(reason) });
		}
	});
});
