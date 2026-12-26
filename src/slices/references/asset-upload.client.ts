/** 파일 하나를 조각으로 보낸 뒤 애셋으로 저장한다. 어디에서 실패해도 고른 파일과 쓰던 글은 화면이 그대로 쥐고 있다. */
import { readItems } from './item.wire.ts';
import { errorMessage, readTag } from './screen.wire.ts';

const CHUNK = 512 * 1024;
/** 서버가 파일 하나에 거는 한도(매체 슬라이스의 MEDIA_FILE_LIMIT)와 같다. */
const LIMIT = 100 * 1024 * 1024;
const TICKET = 'x-deck-media';
const UNCERTAIN = '저장 결과를 확인할 수 없습니다. 목록에서 확인하세요.';

export type NewAsset = { id: string; title: string; source: string; rights: string; file: File };

/** 고른 즉시 알 수 있는 문제만 본다. 형식의 최종 판정은 서버가 바이트로 한다. */
export function fileProblem(file: Pick<File, 'name' | 'size' | 'type'>): string | null {
	if (!file.size) return '빈 파일입니다. 다른 파일을 고르세요.';
	if (file.size > LIMIT) return '100 MiB 이하의 파일을 고르세요.';
	if (file.type && !file.type.startsWith('image/')) return '그림이나 SVG 파일을 고르세요.';
	if (!file.name || file.name === '.' || file.name === '..' || /[/\\\p{Cc}\p{Zl}\p{Zp}]/u.test(file.name) ||
		new TextEncoder().encode(file.name).length > 255) return '파일 이름을 짧고 평범한 글자로 바꾼 뒤 고르세요.';
	return null;
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** 저장했으면 null, 아니면 화면에 보일 글이다. 같은 이름이 있으면 덮어쓰지 않는다. */
export async function uploadAsset(api: string, { file, id, ...fields }: NewAsset, signal: AbortSignal, send: typeof fetch = fetch) {
	const url = api.slice(0, -'/library'.length) + '/assets/' + encodeURIComponent(id);
	const problem = async (response: Response) => response.status === 412
		? '같은 이름의 애셋이 이미 있습니다. 목록을 확인하거나 파일 이름을 다르게 정하세요.'
		: errorMessage(await response.json().catch(() => null), '애셋을 저장하지 못했습니다.');
	const upload = new Headers({
		'if-none-match': '*', 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name),
		'x-file-sha256': hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
	});
	let key: string | null = null;
	try {
		for (let start = 0; start < file.size; start += CHUNK) {
			signal.throwIfAborted();
			const end = Math.min(start + CHUNK, file.size);
			upload.set('content-range', `bytes ${start}-${end - 1}/${file.size}`);
			const response = await send(url + '/media', { method: 'POST', body: file.slice(start, end), headers: new Headers(upload), signal });
			if (!response.ok) return await problem(response);
			key = response.headers.get(TICKET);
			if (!key) return '파일 전송을 확인하지 못했습니다. 다시 시도하세요.';
			upload.set(TICKET, key);
		}
		if (!key) return '빈 파일입니다. 다른 파일을 고르세요.';
		const response = await send(url, {
			method: 'POST', signal, headers: { 'content-type': 'application/json', 'if-none-match': '*', [TICKET]: key }, body: JSON.stringify(fields)
		});
		if (response.status !== 201) return await problem(response);
		key = null;
		const raw: unknown = await response.json();
		const from = raw && typeof raw === 'object' && 'from' in raw && typeof raw.from === 'string' ? [raw.from] : [];
		const checked = readItems([{ file: 'library/items/' + id + '.json', raw }], null, from);
		return checked.ok && checked.value[0].kind === 'asset' && readTag(response.headers.get('etag')) ? null : UNCERTAIN;
	} finally {
		// 서버가 넘겨받은 묶음은 지워지지 않는다. 연결이 끊겨도 서버가 2분 뒤에 버린다.
		if (key) void send(url + '/media', {
			method: 'DELETE', signal: AbortSignal.timeout(5000), headers: { 'if-none-match': '*', 'content-type': 'application/octet-stream', [TICKET]: key }
		}).catch(() => {});
	}
}
