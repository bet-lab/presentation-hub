/** 저장 큐 안에서 원본 자료와 발표가 본 그림을 차례로 확인하고 확인 값은 파일에 쓰지 않는다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { requestApi } from '../../src/apps/requests.server.ts';
import { createWriteService, requestPictures, savedPicture } from '../../src/slices/content-landing/index.server.ts';
import { deckReviewApi } from '../../src/slices/deck-editing/index.server.ts';
import { scenePathKey } from '../../src/slices/stage-build/scene-source.server.ts';
import { sourceState } from '../../src/slices/stage-build/source-check.server.ts';
import { createGenerationWatch } from '../../src/slices/stage-build/watch.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { book, fixture, format, path } from './deck-save-fixture.ts';

const origin = 'https://hub.example';
const mark = { n: 1, region: { x: 80, y: 80, w: 240, h: 200 } };
const input = { deck: 'book', text: '① 둘레를 비워 주세요.', target: { segment: 'a', marks: [mark] } };
/** 같은 코드로 그린 구간을 다른 장면이나 테마로 바꿔 쓰지 않는다. */
const drawing = { of: (scene: string, theme: string) => scene + '/' + theme, beatDur: () => 600 };

it('다른 장면을 고치는 중에는 이전 세대를 쓰고 같은 장면이나 테마의 파일이 달라졌을 때만 보류한다', async () => {
	const repo = await fixture();
	const settings = { hubRoot: repo.dir, contentRoot: repo.root, cacheDir: join(repo.dir, 'cache') };
	const paths = ['scenes/other/Scene.svelte', 'scenes/title/Scene.svelte', 'themes/ink/theme.css'];
	for (const path of paths) {
		await mkdir(join(repo.root, path, '..'), { recursive: true });
		await writeFile(join(repo.root, path), '처음');
	}
	// 빌더와 알림을 멈춰 둔다. 발표를 그린 직후 원본만 바뀐 상황이다.
	const watch = createGenerationWatch({ settings, builderJs: '', onBuild() {} }, true);
	const { generations } = watch;
	repo.close.push(generations.close);
	await generations.idle();
	const title = { scenes: ['title'], theme: 'default' };
	expect(generations.settled(title)).toBe(false);
	watch.adopt({
		dir: repo.dir, themeErrors: [],
		manifest: {
			id: 'a'.repeat(16), player: { html: '', js: '', css: [] }, themes: {}, scenes: {},
			sceneInputs: paths.slice(0, 2).map((path) => [scenePathKey('content', path), [path.split('/')[1]]])
		}
	}, { live: sourceState(settings), folders: [] });
	expect(generations.settled(title)).toBe(true);
	await writeFile(join(repo.root, paths[0]), '다른 장면을 바꿨다');
	await writeFile(join(repo.root, paths[2]), '다른 테마를 바꿨다');
	expect(generations.settled(title)).toBe(true);
	expect(generations.settled({ ...title, theme: 'ink' })).toBe(false);
	expect(generations.settled({ ...title, scenes: ['title', 'other'] })).toBe(false);
	await writeFile(join(repo.root, paths[1]), '제목을 바꿨다');
	expect(generations.settled(title)).toBe(false);
});

it('새 요청·노트·뒤쪽 장만 바뀌면 받고, 표시한 그림이나 코드가 달라지면 커밋하지 않는다', async () => {
	const repo = await fixture();
	const shown = { ...book, pageFrame: true };
	const first = shown.segments[0];
	const saved = { ...shown, segments: [{ ...first, notes: '발표자만 보는 글' }, { ...first, id: 'b' }] };
	await writeFile(join(repo.root, path), format(saved));
	await repo.git('commit', '-qam', '노트와 뒤쪽 장을 더했다');
	const review = deckReviewApi(async () => ({ scenes: [] }));
	const service = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
		readCheckout, validate: async () => true,
		requests: {
			...requestApi(HUB), changed() {}, workspaceChanged() {}, workspaceListChanged() {},
			picture: savedPicture({ deck: review.deck, live: async () => drawing, workspace: async () => null })
		}
	}, { testResources: false });
	repo.close.push(service.close);
	await service.ready;
	/** 실제 새 요청 주소로 받은 본문을 읽어 임시 Git에 저장한다. */
	const post = (body: object) => service.requests(new Request(origin + '/api/requests', {
		method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body)
	}), {});
	const picture = requestPictures({ ok: true, deck: shown }, drawing)?.a;
	expect(picture).toMatch(/^[0-9a-f]{64}$/);
	for (const body of [input, { ...input, picture }, { ...input, picture }]) {
		const response = await post(body);
		expect(response.status).toBe(201);
		const result = await response.json();
		const file = JSON.parse(await readFile(join(repo.root, 'decks/book/requests', result.id + '.json'), 'utf8'));
		expect(file).toEqual(result);
		expect(file).not.toHaveProperty('picture');
		expect(file.target).toEqual(input.target);
	}
	const head = await repo.head();
	const moved = { ...shown, segments: [{ ...first, props: { title: '다른 글' } }] };
	const old = requestPictures({ ok: true, deck: moved }, drawing)?.a;
	const previous = requestPictures({ ok: true, deck: shown }, { ...drawing, of: () => '이전 코드' });
	for (const picture of [old, previous?.a, requestPictures({ ok: true, deck: saved }, drawing)?.b]) {
		const stale = await post({ ...input, picture });
		expect(stale.status).toBe(409);
		expect(await stale.json()).toMatchObject({
			message: '발표를 연 뒤 그림이 바뀌었습니다. 발표를 다시 열고 대상을 다시 가리켜 주세요.',
			issues: [{ path: '/picture', rule: 'request-picture', message: '발표를 연 뒤 그림이 바뀌었습니다.' }]
		});
	}
	const object = { name: '글', from: '/title', data: { text: '다른 글' } };
	const changed = await post({ ...input, picture: old, target: { segment: 'a', marks: [{ ...mark, object }] } });
	expect(changed.status).toBe(422);
	expect((await changed.json()).issues[0].path).toBe('/target/marks/0/object/from');
	expect(await repo.head()).toBe(head);
});
