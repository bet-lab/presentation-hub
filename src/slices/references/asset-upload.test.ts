/** 올리기 전의 확인, 조각의 차례와 실패한 뒤의 정리, 바이트에서 지은 두 항목을 본다. */
import { expect, it, vi } from 'vitest';
import { fileProblem, uploadAsset as send } from './asset-upload.client.ts';
import { uploadAsset } from './asset-upload.server.ts';
import { readUploadRequest } from './asset.wire.ts';
import { decodeFile } from './files.wire.ts';
import { readItems } from './item.wire.ts';

const terms = { title: '격자', source: 'https://example.org/grid', rights: '직접 제작' };
const MiB = 1024 * 1024;
/** 화소가 하나인 그림이다. */
const PNG = Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
const GIF = Uint8Array.fromBase64('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();

it('빈 파일, 큰 파일과 그림이 아닌 파일은 보내기 전에 알리고, 형식을 모르는 파일은 서버에 맡긴다', () => {
	const file = { name: 'a.png', size: 10, type: 'image/png' };
	expect(fileProblem(file)).toBeNull();
	expect(fileProblem({ ...file, type: '' })).toBeNull();
	expect(fileProblem({ ...file, size: 128 * MiB })).toBeNull();
	expect(fileProblem({ ...file, size: 0 })).toContain('빈 파일');
	expect(fileProblem({ ...file, size: 128 * MiB + 1 })).toContain('128 MiB');
	expect(fileProblem({ ...file, type: 'video/mp4' })).toContain('그림이나 SVG');
	for (const name of ['', '..', 'a/b.png', '가'.repeat(86)]) expect(fileProblem({ ...file, name })).toContain('파일 이름');
});

it('파일을 512 KiB씩 차례로 보내고, 저장이 거절되면 보낸 조각을 버리고 이유를 돌려준다', async () => {
	const bytes = new Uint8Array(MiB + 1).fill(7);
	const input = { ...terms, id: 'asset-grid', file: new File([bytes], '격자.png') };
	const calls: string[] = [];
	const answer = (status: number, body?: object) => vi.fn<typeof fetch>(async (url, init) => {
		const headers = new Headers(init?.headers);
		calls.push([init?.method, String(url), headers.get('content-range') ?? headers.get('x-deck-media')].join(' '));
		expect(headers.get('if-none-match')).toBe('*');
		if (!String(url).endsWith('/media')) return Response.json(body ?? {}, { status });
		if (init?.method === 'POST') expect(headers.get('x-file-sha256')).toBe(await sha256(bytes));
		return new Response(null, { status: 204, headers: { 'x-deck-media': 'ticket' } });
	});
	const signal = new AbortController().signal;
	expect(await send('/api/w/paper/library', input, signal, answer(422, { message: '그림이 아니다' }))).toBe('그림이 아니다');
	const base = '/api/w/paper/assets/asset-grid';
	expect(calls).toEqual([
		`POST ${base}/media bytes 0-524287/1048577`, `POST ${base}/media bytes 524288-1048575/1048577`,
		`POST ${base}/media bytes 1048576-1048576/1048577`, `POST ${base} ticket`, `DELETE ${base}/media ticket`
	]);
	expect(await send('/api/library', input, signal, answer(412))).toContain('같은 이름의 애셋이 이미 있습니다');
	expect(await send('/api/library', input, signal, answer(201, { id: 'asset-grid' }))).toContain('저장 결과를 확인할 수 없습니다');
});

it('제목, 출처와 이용 조건만 받고, 하나라도 비거나 출처 주소에 로그인 정보가 들었으면 거절한다', () => {
	expect(readUploadRequest(terms)).toEqual(terms);
	for (const change of [
		{ title: ' ' }, { source: '' }, { rights: '\n' }, { rights: { note: '공개' } }, { url: 'https://example.org' }, { source: 'https://user:word@example.org/' }
	]) expect(readUploadRequest({ ...terms, ...change })).toBeNull();
});

it.each([
	['image/png', 'https://example.org/grid', { url: 'https://example.org/grid', how: '파일 올리기', kind: 'image' }],
	['image/svg+xml', 'https://example.org 를 보고 그림', { url: undefined, how: '파일 올리기 · https://example.org 를 보고 그림', kind: 'svg' }],
	['image/gif', 'javascript:alert(1)', { url: undefined, how: '파일 올리기 · javascript:alert(1)', kind: 'image' }]
])('%s 파일의 출처 “%s”를 원본 항목과 애셋에 똑같이 적는다', async (type, source, expected) => {
	const bytes = type === 'image/svg+xml' ? new TextEncoder().encode('<svg/>') : type === 'image/gif' ? GIF : PNG;
	const ref = 'media:' + await sha256(bytes);
	const prepare = vi.fn(async () => ({ added: [{ name: 'a', ref, type, size: bytes.length }], files: [] }));
	const input = { ...terms, id: 'asset-grid', source, file: { name: 'a', bytes } };
	const result = await uploadAsset('/content', input, { type: () => type, prepare });
	const raws = (result?.files ?? []).map(({ path, bytes }) => {
		const decoded = decodeFile(path, bytes);
		return { file: path, raw: decoded.ok ? decoded.value : null };
	});
	const read = readItems(raws, null);
	if (!read.ok) throw new Error('지은 항목을 읽지 못했다');
	const [original, asset] = read.value;
	expect(result?.asset.path).toBe('library/items/asset-grid.json');
	expect(asset).toMatchObject({ kind: 'asset', from: original.id, detail: { kind: expected.kind, value: ref }, media: [ref] });
	for (const item of [original, asset]) {
		expect(item).toMatchObject({ title: '격자', rights: { note: '직접 제작' }, collected: { how: expected.how } });
		expect(item.url).toBe(expected.url);
	}
	expect(original.detail).toEqual(expected.kind === 'svg' ? undefined : { captures: [ref] });
});

it('그림이 아니거나 끝까지 읽히지 않는 바이트는 기기에 놓지 않는다', async () => {
	const prepare = vi.fn();
	const upload = (type: string | null, bytes: Uint8Array) =>
		uploadAsset('/content', { ...terms, id: 'asset-grid', file: { name: 'a.png', bytes } }, { type: () => type, prepare });
	for (const type of ['video/mp4', null]) expect(await upload(type, PNG)).toBeNull();
	for (const length of [40, PNG.length - 20]) expect(await upload('image/png', PNG.subarray(0, length)), length + '바이트').toBeNull();
	expect(prepare).not.toHaveBeenCalled();
});
