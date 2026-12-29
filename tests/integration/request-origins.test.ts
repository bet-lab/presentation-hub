/** 요청을 만든 판과 현재 작업 폴더를 실제 Git 이력으로 구별한다. 저장된 요청은 고치지 않는다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
async function marked() {
	const { root, git, head } = await fixture();
	const deck = { ...book, segments: [{ ...book.segments[0], scene: 'card' }] };
	await mkdir(join(root, 'scenes/card'), { recursive: true });
	await mkdir(join(root, 'decks/book/requests'));
	await writeFile(join(root, 'scenes/card/scene.ts'), '');
	await writeFile(join(root, code), '<p>처음</p>');
	await writeFile(join(root, path), format(deck));
	await writeFile(join(root, file), format(request));
	const save = async () => {
		await git('add', '-A');
		await git('commit', '-qm', '저장');
	};
	await save();
	const api = requestApi(HUB);
	const row = async () => (await api.folder(null, root, 'HEAD')).rows.find((item) => item.id === id);
	return { root, git, head, deck, save, row };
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
	const { root, row, head } = await marked();
	/** 요청 본문은 그대로 두고 경로별로 긴 역사를 한 번에 쓴다. */
	const append = async (name: string) => {
		const base = await head();
		const input = Array.from({ length: 512 }, (_, i) => [
			'commit refs/heads/main', 'committer test <test@example.invalid> ' + (1800000000 + i) + ' +0000', 'data 1', 'a',
			...(i ? [] : ['from ' + base]), 'M 100644 inline ' + name, 'data 1', String(i % 2), ''
		].join('\n')).join('\n');
		await gitBytes(root, ['fast-import', '--quiet'], { input });
	};
	await append('notes.txt');
	expect(await row()).toMatchObject({ request, place: { samePicture: true }, issues: [] });
	await append('decks/article/requests/other.json');
	expect(await row()).toMatchObject({ request, place: { stop: 0 }, issues: [] });
	expect((await row())?.place?.samePicture).toBeUndefined();
});
