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
// 묶은 장면은 .css 파일이 지금 것과 다르면 지어지지 않는다. 견줄 스타일은 <style> 에 둔다
const style = "h2 { outline: 3px solid; background: url('../_shared/art/dot.svg'); }";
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
		const { text, brought, shared, sheets, commit } = await copied(`card@${first.slice(0, 10)}`, 'card--old');
		expect({ commit, sheets }).toEqual({ commit: first, sheets: [] });
		expect(brought).toEqual(['_shared/art/dot.svg', '_shared/deep.ts', '_shared/label.ts']);
		expect(shared).toEqual(['_shared/mark.ts']);
		// 장면에 _shared 가 이미 있어 다른 폴더에 둔다
		expect(Object.keys(text).sort()).toEqual([
			'Scene.svelte', '_copied/_shared/art/dot.svg', '_copied/_shared/deep.ts', '_copied/_shared/label.ts', '_shared/Badge.svelte',
			'preview.json', 'scene.ts'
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
		for (const words of ['red', 'outline']) expect(own.css).toContain(words);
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
			['card', 'taken', '이미 있습니다'], ['card', 'Card', '이름으로 쓸 수 없습니다'], ['card', 'map--old', 'map 장면의 변형 이름입니다'], ['card', 'card--big--old', '이름으로 쓸 수 없습니다'],
			['nothing', 'other', 'scenes/에 없습니다'], [`nothing@${first}`, 'other', '커밋에 nothing 장면이 없습니다'],
			['card@ffffffff', 'other', '커밋을 찾지 못했습니다'], ['card@HEAD', 'other', '장면의 이름이 아닙니다'],
			[`wide@${first}`, 'other', '한꺼번에 부르고'], [`lost@${first}`, 'other', '그 커밋에 없습니다']
		] as const) {
			expect(await copy(wanted, id), `${wanted} ${id}`).toEqual({ problem: expect.stringContaining(reason) });
		}
	});
});

describe('꺼내면 그림이 달라질 수 있는 장면', () => {
	let repo: PinnedRepo;
	let first: string;
	const glob = (pattern: string, more = '') => sceneSvelte('{all}', `const all = Object.keys(import.meta.glob('${pattern}')).length;${more}`);
	const changed = "\n\timport '../_shared/changed.ts';";

	beforeAll(async () => {
		repo = await pinnedRepo();
		const scenes: Record<string, string> = {
			sheets: sceneSvelte('글', "import '../_shared/deep.ts';\n\timport names from './names.module.css';\n\timport quoted from './quoted.css?raw';",
				"@import '../_shared/frame.css'; h2 { margin: 0; }"),
			clean: sceneSvelte('글', "import names from './names.module.css';"),
			// 폴더를 통째로 펼친다. 가져온 파일이 새 폴더에 놓이면 그것까지 펼친다
			spread: glob('./**/*.ts', changed), alone: glob('./**/*.ts', "\n\timport '../_shared/same.ts';"),
			chosen: glob('./{parts,_shared}/*.ts', changed), odd: glob('./[_p]*/*.ts', changed), based: sceneSvelte('{all}',
				`const all = import.meta.glob('./*.ts', { base: '_shared' });${changed}`),
			parts: glob('./parts/*.ts', changed), flat: glob('./*.ts', changed), named: glob('./parts/[ab].ts', changed),
			outer: glob('../outer/parts/*.ts'), around: glob('../_shared/s*.ts'), every: glob('../**/*.ts')
		};
		first = await repo.commit({
			...Object.fromEntries(Object.entries(scenes).flatMap(([id, text]) =>
				[[`scenes/${id}/scene.ts`, sceneTs(id)], [`scenes/${id}/Scene.svelte`, text], [`scenes/${id}/parts/a.ts`, 'export const a = 1;\n']])),
			'scenes/_shared/changed.ts': 'export const changed = 1;\n', 'scenes/_shared/same.ts': 'export const same = 1;\n',
			'scenes/_shared/deep.ts': "import './deep.css';\n", 'scenes/_shared/deep.css': '.deep { opacity: 1; }\n',
			'scenes/_shared/frame.css': "@import './tone.css';\n.frame { opacity: 1; }\n", 'scenes/_shared/tone.css': '.tone { opacity: 1; }\n',
			...Object.fromEntries(['sheets', 'clean'].flatMap((id) => [
				[`scenes/${id}/names.module.css`, '.name { opacity: 1; }\n'], [`scenes/${id}/quoted.css`, '.quoted { opacity: 1; }\n']
			]))
		});
		await repo.commit({ 'scenes/_shared/changed.ts': 'export const changed = 2;\n', 'scenes/_shared/tone.css': '.tone { opacity: 0.5; }\n' });
	}, 60_000);
	afterAll(() => repo?.cleanup());

	const copy = (wanted: string, id: string) => copyScene(repo.root, repo.request.hubRoot, wanted, id);

	it('문서 전체에 닿는 .css 파일을 부르면 복사하고 그 파일을 알린다. CSS 모듈과 글로만 읽는 것은 닿지 않는다', async () => {
		const old = await copy(`sheets@${first}`, 'sheets--old');
		expect(old).toMatchObject({
			brought: ['_shared/frame.css', '_shared/tone.css'], shared: ['_shared/deep.css', '_shared/deep.ts'],
			sheets: ['_shared/deep.css', 'sheets--old/_shared/frame.css', 'sheets--old/_shared/tone.css']
		});
		const text = 'files' in old ? old.files.find(({ path }) => path === 'Scene.svelte')?.bytes.toString('utf8') : '';
		expect(text).toContain("@import './_shared/frame.css'; h2 { margin: 0; }");
		expect(await copy('sheets', 'sheets--new')).toMatchObject({
			brought: [], shared: [], sheets: ['_shared/deep.css', '_shared/frame.css', '_shared/tone.css']
		});
		for (const wanted of ['clean', `clean@${first}`]) expect(await copy(wanted, 'clean--new')).toMatchObject({ sheets: [] });
	});

	it('가져올 파일이 장면이 펼치는 꼴에 걸리거나 걸리는지 알 수 없으면 거절한다', async () => {
		for (const scene of ['spread', 'chosen', 'odd', 'based']) {
			expect(await copy(`${scene}@${first}`, `${scene}--old`), scene).toEqual({
				problem: expect.stringMatching(/한꺼번에 부르고.*_shared\/changed\.ts/)
			});
			// 가져올 파일이 없으면 펼치는 것이 그대로다
			expect(await copy(scene, `${scene}--new`), scene).toMatchObject({ brought: [] });
		}
		for (const scene of ['parts', 'flat', 'named']) {
			expect(await copy(`${scene}@${first}`, `${scene}--old`), scene).toMatchObject({ brought: ['_shared/changed.ts'] });
		}
		expect(await copy(`alone@${first}`, 'alone--old')).toMatchObject({ brought: [], shared: ['_shared/same.ts'] });
	});

	it('제 폴더를 바깥 경로로 펼치면 커밋을 적지 않아도 거절한다. 함께 쓰는 폴더를 펼치는 것은 그대로다', async () => {
		for (const scene of ['outer', 'every']) for (const wanted of [scene, `${scene}@${first}`]) {
			expect(await copy(wanted, `${scene}--new`), wanted).toEqual({ problem: expect.stringContaining('한꺼번에 부르고') });
		}
		expect(await copy('around', 'around--new')).toMatchObject({ brought: [], shared: [] });
	});
});
