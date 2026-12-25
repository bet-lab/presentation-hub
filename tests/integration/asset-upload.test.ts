/** 애셋 화면의 「파일 올리기」를 빌드한 허브와 실제 Git으로 왕복한다. 두 탭이 함께 저장해도 서로의 항목을 덮어쓰지 않는다. */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, onTestFinished } from 'vitest';
import { checkLibraryMedia } from '../../src/apps/library.server.ts';
import { uploadAsset, type NewAsset } from '../../src/slices/references/asset-upload.client.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import type { Hub } from '../helpers/hub.ts';
import { clip, deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';
import { fixture } from './theme-fixture.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><script>window.opened = true</script>' +
	'<image href="https://outside.example/a.png" width="40" height="20"/><rect width="20" height="20" fill="#0072b2"/></svg>';
const itemPath = (id: string) => 'library/items/' + id + '.json';
const terms = { title: '격자', source: 'https://example.org/grid', rights: 'CC BY 4.0' };
const file = (bytes: Uint8Array | string, name: string) => new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name);

/** 압축되지 않는 화소로 한 조각(512 KiB)보다 큰 PNG를 만든다. */
const picture = (side = 520) => sharp(randomBytes(side * side * 3), { raw: { width: side, height: side, channels: 3 } }).png().toBuffer();

/** 브라우저가 붙이는 절대 주소와 출처를 채운다. before 는 저장 요청이 나가기 직전에 다른 탭이 하는 일이다. */
function tab(hub: Hub, o: { origin?: string; before?: () => Promise<unknown> } = {}) {
	const answers: string[] = [];
	const send: typeof fetch = async (url, init) => {
		const headers = new Headers(init?.headers);
		headers.set('origin', o.origin ?? hub.url);
		const save = headers.get('content-type') === 'application/json';
		if (save) await o.before?.();
		const response = await fetch(new URL(String(url), hub.url), { ...init, headers });
		answers.push((save ? '저장 ' : init?.method === 'DELETE' ? '취소 ' : '조각 ') + response.status);
		return response;
	};
	const upload = (asset: NewAsset) => uploadAsset('/api/library', asset, AbortSignal.timeout(60_000), send);
	return { upload, answers, send };
}

async function opened() {
	const repo = await fixture();
	const hub = await repo.start();
	const item = async (id: string) => JSON.parse(await repo.git('show', 'HEAD:' + itemPath(id)));
	return { ...repo, hub, item };
}

describe('애셋에 파일 올리기', { timeout: 120_000 }, () => {
	it('그림과 SVG를 출처를 적은 원본 항목과 함께 한 커밋씩 저장하고, 다른 탭이 고친 항목을 그대로 둔다', async () => {
		const { root, git, hub, initial, item } = await opened();
		const other = tab(hub);
		const favorite = async () => {
			const current = await other.send('/api/library/items/site-paper');
			const saved = await other.send('/api/library/items/site-paper', {
				method: 'PUT', body: '{"favorite":true}', headers: { 'content-type': 'application/json', 'if-match': current.headers.get('etag') ?? '' }
			});
			expect(saved.status).toBe(204);
		};
		const bytes = await picture();
		expect(bytes.length).toBeGreaterThan(512 * 1024);
		const mine = tab(hub, { before: favorite });
		expect(await mine.upload({ ...terms, id: 'asset-grid', file: file(bytes, '격자 무늬.png') }), hub.output()).toBeNull();
		expect(mine.answers).toEqual(['조각 204', '조각 204', '저장 201']);
		expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('2');
		expect((await item('site-paper')).favorite).toBe(true);

		const hash = sha256(bytes);
		const asset = await item('asset-grid');
		expect(asset).toMatchObject({
			kind: 'asset', title: '격자', url: terms.source, rights: { note: terms.rights }, collected: { how: '파일 올리기' },
			media: ['media:' + hash], detail: { kind: 'image', value: 'media:' + hash }
		});
		expect(await item(asset.from)).toMatchObject({
			kind: 'site', title: '격자', url: terms.source, rights: { note: terms.rights }, detail: { captures: ['media:' + hash] }
		});
		const files = (await git('diff', '--name-only', 'HEAD^', 'HEAD')).trim().split('\n');
		expect(files).toEqual(expect.arrayContaining([itemPath('asset-grid'), itemPath(asset.from), metaPath(hash)]));
		expect(files.some((path) => path.startsWith('media/objects/'))).toBe(false);
		expect((await readFile(objectAt(deviceMedia(root), hash))).equals(bytes)).toBe(true);

		const drawing = { ...terms, id: 'asset-drawing', title: '도형', source: ' 연구실에서 그림 ', file: file(SVG, 'shape.svg') };
		expect(await tab(hub).upload(drawing), hub.output()).toBeNull();
		const svg = await item('asset-drawing');
		expect(svg).toMatchObject({ detail: { kind: 'svg', value: 'media:' + sha256(Buffer.from(SVG)) }, collected: { how: '파일 올리기 · 연구실에서 그림' } });
		expect(svg.url).toBeUndefined();
		expect((await item(svg.from)).detail).toBeUndefined();
		// 원문은 그대로 두되, 주소로 바로 열어도 스크립트와 바깥 자원을 막는 응답으로만 내준다.
		const served = await fetch(hub.url + '/media/' + sha256(Buffer.from(SVG)));
		expect(await served.text()).toBe(SVG);
		expect(served.headers.get('content-type')).toBe('image/svg+xml');
		expect(served.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
		expect((await checkLibraryMedia({ hubRoot: HUB, contentRoot: root }, { readCheckout })).issues).toEqual([]);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('두 탭이 같은 이름으로 함께 올리면 먼저 저장한 것만 남고, 진 탭은 이름만 바꿔 같은 파일을 다시 올린다', async () => {
		const { git, hub, initial, item } = await opened();
		const [first, second] = [await picture(8), await picture(9)];
		const winner = tab(hub);
		const loser = tab(hub, { before: async () => {
			expect(await winner.upload({ ...terms, id: 'asset-map', file: file(first, 'map.png') })).toBeNull();
		} });
		const again: NewAsset = { ...terms, id: 'asset-map', title: '둘째 지도', file: file(second, 'map.png') };
		expect(await loser.upload(again)).toContain('같은 이름의 애셋이 이미 있습니다');
		expect(loser.answers).toEqual(['조각 204', '저장 412']);
		expect((await item('asset-map')).detail.value).toBe('media:' + sha256(first));
		expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('1');
		// 이미 있는 이름이면 첫 조각에서 알린다.
		const late = tab(hub);
		expect(await late.upload(again)).toContain('같은 이름의 애셋이 이미 있습니다');
		expect(late.answers).toEqual(['조각 412']);
		expect(await late.upload({ ...again, id: 'asset-map-2' })).toBeNull();
		expect((await item('asset-map-2')).detail.value).toBe('media:' + sha256(second));

		const both = await Promise.all(['asset-left', 'asset-right'].map((id) => tab(hub).upload({ ...terms, id, file: file(first, id + '.png') })));
		expect(both).toEqual([null, null]);
		expect((await item('asset-left')).from).not.toBe((await item('asset-right')).from);
	});

	it('그림이 아닌 파일, 빈 출처와 다른 출처의 요청은 아무것도 저장하지 않는다', async () => {
		const { root, git, hub, head, initial } = await opened();
		const dir = await mkdtemp(join(tmpdir(), 'ph-asset-upload-'));
		onTestFinished(() => rm(dir, { recursive: true, force: true }));
		const image = await picture(8);
		const id = 'asset-trial';
		const inputs: [string, Uint8Array | string][] = [
			['영상', await clip(dir, ['red'])], ['글', '그림이 아니다'], ['HTML', '<!DOCTYPE html><svg></svg>'], ['잘린 그림', image.subarray(0, 40)]
		];
		for (const [name, bytes] of inputs) {
			const { upload, answers } = tab(hub);
			expect(await upload({ ...terms, id, file: file(bytes, name + '.png') }), name).toContain('그림이나 SVG 파일만 올릴 수 있습니다');
			expect(answers, name).toContain('저장 422');
		}
		for (const change of [{ title: ' ' }, { source: '' }, { rights: '\n' }, { source: 'https://user:word@example.org/' }]) {
			expect(await tab(hub).upload({ ...terms, ...change, id, file: file(image, 'a.png') })).toContain('출처와 이용 조건을 확인해 주세요');
		}
		const stranger = tab(hub, { origin: 'http://127.0.0.1:1' });
		expect(await stranger.upload({ ...terms, id, file: file(image, 'a.png') })).toContain('같은 출처에서만');
		// 보낸 해시와 다른 바이트, 모르는 전송 번호, 덱처럼 태그를 붙인 요청도 받지 않는다.
		const { send } = tab(hub);
		const chunk = (headers: Record<string, string>, name = id) => send('/api/assets/' + name + '/media', { method: 'POST', body: new Uint8Array(image), headers: {
			'content-type': 'application/octet-stream', 'content-range': `bytes 0-${image.length - 1}/${image.length}`,
			'x-file-name': 'a.png', 'x-file-sha256': 'a'.repeat(64), ...headers
		} });
		const save = (key: string) => send('/api/assets/' + id, {
			method: 'POST', body: JSON.stringify(terms), headers: { 'content-type': 'application/json', 'if-none-match': '*', 'x-deck-media': key }
		});
		const key = (await chunk({ 'if-none-match': '*' })).headers.get('x-deck-media') ?? '';
		expect((await save(key)).status).toBe(400);
		expect((await save(key)).status).toBe(409);
		expect((await save('b'.repeat(32))).status).toBe(409);
		expect((await chunk({ 'if-match': '"' + 'a'.repeat(64) + '"' })).status).toBe(428);
		expect((await chunk({ 'if-none-match': '*' }, 'site-paper')).status).toBe(404);
		expect(await head()).toBe(initial);
		expect(existsSync(join(root, itemPath(id)))).toBe(false);
		expect(await git('status', '--porcelain')).toBe('');
	});
});
