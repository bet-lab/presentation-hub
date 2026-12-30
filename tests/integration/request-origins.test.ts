/** 요청을 만든 판과 현재 작업 폴더를 실제 Git 이력으로 구별한다. 저장된 요청은 고치지 않는다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { requestApi } from '../../src/apps/requests.server.ts';
import { gitBytes } from '../../src/platform/git.server.ts';
import { describeRequest, readRows } from '../../src/slices/content-landing/command-requests.server.ts';
import { readDeckShape, segmentTitle } from '../../src/slices/deck-editing/index.server.ts';
import { formatReference, latestAsk, markName } from '../../src/slices/requests/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { book, fixture, format, path } from './deck-save-fixture.ts';

const id = '34778f33-a498-412b-aff1-d848138e2ac3';
const file = 'decks/book/requests/' + id + '.json';
const code = 'scenes/card/Scene.svelte';
const region = { x: 10, y: 20, w: 30, h: 40 };
const request = {
	id, at: '2026-12-20T01:02:03Z', status: 'open', target: { segment: 'a', marks: [{ n: 1, region }] }, text: '①을 키워 주세요.'
};

/** 같은 구간에 원본 주소 없는 표시 하나를 남긴다. */
async function marked(files: Record<string, string> = {}, options: { theme?: string; before?: typeof book.segments } = {}) {
	const { root, git, head } = await fixture();
	const card = { ...book.segments[0], scene: 'card', ...(options.before && { part: 'one' }) };
	const deck = { ...book, theme: options.theme ?? book.theme, segments: [...(options.before ?? []), card] };
	await mkdir(join(root, 'scenes/card'), { recursive: true });
	await mkdir(join(root, 'decks/book/requests'));
	await writeFile(join(root, 'scenes/card/scene.ts'), '');
	await writeFile(join(root, code), '<p>처음</p>');
	for (const [name, body] of Object.entries(files)) {
		await mkdir(join(root, dirname(name)), { recursive: true });
		await writeFile(join(root, name), body);
	}
	await writeFile(join(root, path), format(deck));
	await writeFile(join(root, file), format(request));
	const save = async () => {
		await git('add', '-A');
		await git('commit', '-qm', '저장');
	};
	await save();
	const api = requestApi(HUB);
	const row = async () => (await api.folder(null, root, 'HEAD')).rows.find((item) => item.id === id);
	const committed = async () => {
		const revision = await head();
		const read = async (name: string) => ({ path: name, bytes: await gitBytes(root, ['show', revision + ':' + name]) });
		return (await api.read(null, {
			decks: [await read(path)], requests: [await read(file)], library: [], themes: [],
			scenePaths: [...new Set(['scenes/card/scene.ts', code, ...Object.keys(files)])]
		}, { root, head: revision }))[0];
	};
	return { root, git, head, deck, save, row, committed };
}

it('장면 코드만 바꿔도 예전 표시를 숨긴다. 커밋하지 않은 파일과 돌아온 코드도 구별한다', async () => {
	const { root, row, save } = await marked();
	await writeFile(join(root, code), '<p>수정</p>');
	expect((await row())?.place?.samePicture).not.toBe(true);
	await save();
	expect(await row()).toMatchObject({
		request, place: { stop: 0 }, issues: [{ rule: 'request-target', path: '/target/segment', message: expect.stringContaining('파일') }]
	});
	await writeFile(join(root, code), '<p>처음</p>');
	await save();
	expect(await row()).toMatchObject({ request, place: { stop: 0, samePicture: true }, issues: [] });
	expect(await readFile(join(root, file), 'utf8')).toBe(format(request));
});

it('노트와 다른 장면 코드가 바뀌어도 위치를 확인한다. 같은 구간의 자료나 공용 코드가 달라지면 표시하지 않는다', async () => {
	const { deck, root, row, save } = await marked();
	const edit = async (change: object) => writeFile(join(root, path), format({ ...deck, segments: [{ ...deck.segments[0], ...change }] }));
	await edit({ notes: '덧붙인 노트' });
	await mkdir(join(root, 'scenes/other'));
	await writeFile(join(root, 'scenes/other/scene.ts'), '');
	await save();
	expect(await row()).toMatchObject({ request, place: { samePicture: true }, issues: [] });
	await edit({ props: { title: '고친 제목' } });
	expect(await row()).toMatchObject({ request, place: { samePicture: false } });
	await edit({});
	await mkdir(join(root, 'scenes/_shared'));
	await writeFile(join(root, 'scenes/_shared/style.css'), 'p { margin: 0 }');
	await save();
	expect(await row()).toMatchObject({ request, place: { samePicture: false } });
});

it('다른 장면에서 불러온 부품도 대조한다. 주석과 문자열에 든 경로는 뺀다', async () => {
	const part = 'scenes/part/Part.svelte';
	const value = 'scenes/values/text.ts';
	const { root, row, save, committed } = await marked({
		[code]: `<!-- <script>import '../other/unused.ts'</script> -->
			<script>import Part from '../part/Part.svelte';</script><Part />`,
		'scenes/other/unused.ts': 'export const unused = 0;',
		'scenes/part/scene.ts': '',
		[part]: `<script>import { text } from './lib/text.ts';</script><b>{text}</b>`,
		'scenes/part/lib/text.ts': `/* import '../../other/unused.ts' */
			const example = "import '../../other/unused.ts'";
			export { text } from '../../values/text.ts';`,
		[value]: 'export const text = "처음";'
	});
	await writeFile(join(root, 'scenes/other/unused.ts'), 'export const unused = 1;');
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: true }, issues: [] });
	await writeFile(join(root, part), '<b>수정</b>');
	expect((await row())?.place?.samePicture).not.toBe(true);
	expect(await committed()).toMatchObject({ place: { samePicture: true } });
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: false } });
	expect(await committed()).toMatchObject({ place: { samePicture: false } });
});

it('상대 경로로 다른 폴더를 거쳐 가져온 원본도 바뀌면 표시하지 않는다', async () => {
	const { root, row, save } = await marked({
		[code]: `<script>import { text } from '../part/lib/content.ts';</script><b>{text}</b>`,
		'scenes/part/lib/content.ts': "export { text } from '../../values/text.ts';",
		'scenes/values/text.ts': 'export const text = "처음";'
	});
	expect(await row()).toMatchObject({ place: { samePicture: true } });
	await writeFile(join(root, 'scenes/values/text.ts'), 'export const text = "수정";');
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: false } });
});

it('장면의 CSS가 읽은 파일과 화면에 적은 경로를 구별한다', async () => {
	const { root, row, save } = await marked({
		[code]: `<style>@import "../layout/heading.css"; p::after { content: "../other/name.css"; }</style><p>제목</p>`,
		'scenes/layout/heading.css': 'p { margin: 0 }',
		'scenes/other/name.css': 'p { margin: 0 }'
	});
	await writeFile(join(root, 'scenes/other/name.css'), 'p { margin: 5px }');
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: true } });
	await writeFile(join(root, 'scenes/layout/heading.css'), 'p { margin: 5px }');
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: false } });
});

it('테마의 판정과 쓰지 않는 견본은 그림을 바꾸지 않는다. 테마 CSS는 그림에 든다', async () => {
	const { root, row, save } = await marked({
		'themes/plain/theme.css': ':root{}', 'themes/plain/theme.json': '{"status":"experimental"}'
	}, { theme: 'plain' });
	await writeFile(join(root, 'themes/plain/theme.json'), '{"status":"adopted"}');
	await writeFile(join(root, 'scenes/card/preview.json'), '{}');
	expect(await row()).toMatchObject({ place: { samePicture: true }, issues: [] });
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: true }, issues: [] });
	await writeFile(join(root, 'themes/plain/theme.css'), ':root{color:red}');
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: false } });
});

it('직접 가져와 그리는 견본은 그림에 든다', async () => {
	const { root, row, save } = await marked({
		[code]: `<script>import item from './preview.json';</script><b>{item.title}</b>`,
		'scenes/card/preview.json': '{"title":"처음"}'
	});
	expect(await row()).toMatchObject({ place: { samePicture: true } });
	await writeFile(join(root, 'scenes/card/preview.json'), '{"title":"수정"}');
	expect((await row())?.place?.samePicture).not.toBe(true);
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: false } });
});

it('같은 part에서 앞 장면의 기본 이동 시간을 썼을 때만 그 장면의 선언도 견준다', async () => {
	const earlier = (id: string, part: string, dur?: number) => ({
		...book.segments[0], id, scene: id, part, beats: [{ at: 0.8, ...(dur && { dur }) }]
	});
	const before = [earlier('from-default', 'one'), earlier('explicit', 'one', 400), earlier('another', 'two')];
	const files = Object.fromEntries(before.flatMap(({ scene }) => [
		['scenes/' + scene + '/Scene.svelte', '<p>앞 장면</p>'],
		['scenes/' + scene + '/scene.ts', 'export const beatDur = 400;']
	]));
	const { root, row, save } = await marked(files, { before });
	const change = (id: string) => writeFile(join(root, 'scenes', id, 'scene.ts'), 'export const beatDur = 800;');
	await change('explicit');
	await change('another');
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: true }, issues: [] });
	await change('from-default');
	await save();
	expect(await row()).toMatchObject({ place: { samePicture: false } });
});

it('명령은 확인하지 못한 옛 좌표와 현재의 구간 자료를 구분하고 확인한 그림에만 장면 좌표를 계산한다', async () => {
	const { root, deck, save } = await marked();
	const ports = {
		folder: requestApi(HUB).folder, readDeckShape, segmentTitle, formatReference, latestAsk, markName, scanScenes,
		hubScenes: join(HUB, 'src/scenes')
	};
	const inspect = async () => {
		const { rows } = await readRows(root, process.env, ports);
		return describeRequest(rows[0], root, ports);
	};
	await writeFile(join(root, file), format({ ...request, at: '2026-12-21T01:02:03Z' }));
	await writeFile(join(root, path), format({ ...deck, segments: [{ ...deck.segments[0], canvas: { w: 1280, h: 800 } }] }));
	const unknown = await inspect();
	expect(unknown.lines.join('\n')).toContain('그림을 확인할 수 없습니다');
	expect(unknown.lines.join('\n')).not.toContain('장면 안의 영역');
	expect(unknown.json).toMatchObject({ target: request.target, issues: [{ path: '/target/marks' }] });
	await writeFile(join(root, file), format(request));
	await save();
	const changed = await inspect();
	expect(changed.lines.join('\n')).toContain('그림이 바뀌었습니다');
	expect(changed.lines.join('\n')).not.toContain('장면 안의 영역');
	expect(changed.json).toMatchObject({ target: request.target, issues: [{ path: '/target/marks' }] });
});

it('요청과 무관한 512개 커밋은 건너뛰고, 요청 이력 한도를 넘기면 같은 그림으로 간주하지 않는다', async () => {
	const { root, row, head, git } = await marked();
	/** 요청 본문은 그대로 두고 경로별로 긴 역사를 한 번에 쓴다. */
	const append = async (name: string) => {
		const base = await head();
		const input = Array.from({ length: 512 }, (_, i) => [
			'commit refs/heads/main', 'committer test <test@example.invalid> ' + (1800000000 + i) + ' +0000', 'data 1', 'a',
			...(i ? [] : ['from ' + base]), 'M 100644 inline ' + name, 'data 1', String(i % 2), ''
		].join('\n')).join('\n');
		await gitBytes(root, ['fast-import', '--quiet'], { input });
	};
	const withdraw = async () => {
		await git('rm', '-q', file);
		await git('commit', '-qm', '거두기', '--', file);
	};
	const restore = async (subject: string) => {
		await mkdir(join(root, dirname(file)), { recursive: true });
		await writeFile(join(root, file), format(request));
		await git('add', file);
		await git('commit', '-qm', subject, '--', file);
	};
	await withdraw();
	await restore('요청 거두기 되돌리기 ' + id);
	await append('notes.txt');
	expect(await row()).toMatchObject({ request, place: { samePicture: true }, issues: [] });
	await append('decks/article/requests/other.json');
	expect(await row()).toMatchObject({ request, place: { stop: 0 }, issues: [] });
	expect((await row())?.place?.samePicture).toBeUndefined();
	await withdraw();
	await restore('되돌리기');
	expect((await row())?.place?.samePicture).toBeUndefined();
	await withdraw();
	await append('decks/article/requests/other.json');
	await restore('요청 거두기 되돌리기 ' + id);
	expect((await row())?.place?.samePicture).toBeUndefined();
});
