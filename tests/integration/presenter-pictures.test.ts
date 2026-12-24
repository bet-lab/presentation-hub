import { afterAll, beforeAll, expect, it } from 'vitest';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 발표자 보기 문서에 실린 그림 주소를 실제 허브에 그대로 청한다. 문서를 연 뒤 덱이 바뀌면 같은 주소가 새 판의 그림 대신 409 를 내야 한다.

const deck = (first: string) => deckJson({
	id: 'talk', title: '발표',
	segments: [first, '둘째'].map((title, i) => ({ id: `page-${i}`, scene: 'title', sceneVersion: 1, seed: 1, beats: [], props: { title } }))
});

let content: ContentRepo;
let draft: string;
let hub: Hub;
beforeAll(async () => {
	content = await contentRepo();
	draft = await content.addWorktree('draft', 'draft');
	await putDeck(content.root, 'talk', deck('라이브'));
	await putDeck(draft, 'talk', deck('작업 공간'));
	hub = await startHub({ content: content.root });
}, 120_000);
afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

/** 지금 여는 발표자 보기 문서가 받을 그림의 주소 */
async function pictureOf(base: string, at: number): Promise<string> {
	const html = await (await fetch(`${hub.url}${base}/decks/talk/presenter`)).text();
	const boot = JSON.parse(/id="ph-boot">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}');
	return hub.url + String(boot.pictures).replace('{at}', String(at));
}

async function get(address: string) {
	const response = await fetch(address);
	const bytes = Buffer.from(await response.arrayBuffer());
	return { status: response.status, type: response.headers.get('content-type'), bytes };
}

it.for([['라이브', ''], ['작업 공간', '/w/draft']] as const)('%s 발표자 보기의 그림 주소는 그 문서의 판만 내고, 자리 수가 같은 덱으로 바뀌면 409 다', { timeout: 120_000 }, async ([, base]) => {
	const address = await pictureOf(base, 1);
	expect(new URL(address).pathname).toBe(`${base}/decks/talk/thumbnails/1`);
	const first = await get(address);
	expect([first.status, first.type], hub.output()).toEqual([200, 'image/png']);
	const root = base === '' ? content.root : draft;
	await putDeck(root, 'talk', deck('고친 제목'));
	// 바뀌지 않은 둘째 자리도 옛 문서에는 내지 않는다. 번호가 같아도 같은 자리인지 알 수 없다
	await expect.poll(async () => (await get(address)).status, { timeout: 30_000 }).toBe(409);
	const reopened = await pictureOf(base, 1);
	expect(reopened).not.toBe(address);
	expect((await get(reopened)).status, hub.output()).toBe(200);
	expect((await get(`${reopened.replace('/thumbnails/1', '/thumbnails/9')}`)).status).toBe(404);
});
