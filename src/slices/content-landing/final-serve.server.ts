/**
 * 보관한 HTML과 그림을 내준다. 쓰기 차례와 복구를 기다리지 않고 지금 HEAD에서 읽어, 라이브의 저장이 멈춰 있어도 발표할 수 있다.
 * 이 HTML의 스크립트는 허브의 출처에서 돈다. 라이브의 커밋에 든 것만 주므로 같은 리포지토리의 장면 코드와 같은 신뢰 수준이다.
 */
import { createHash } from 'node:crypto';
import { finalFolder, findFinal, openStored } from './final-store.server.ts';
import { coverType, FINAL_FILES, isFinalId } from './final.wire.ts';
import type { FinalPorts } from './ports.ts';

/** 지운 최종본이 앞서 연 브라우저에서 계속 열리지 않게 매번 묻게 한다. 파일은 바뀌지 않으므로 답은 대개 304다. 중간에서 줄이거나 바꾸지 못하게도 한다. */
const CHECKED = 'no-cache, no-transform';

/** 새 탭에서 여는 주소이므로 까닭을 글로 보인다. */
const plain = (status: number, message: string) => new Response(message, {
	status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
});
const missing = () => plain(404, '최종본을 찾지 못했습니다. 삭제됐거나 주소가 다릅니다.');
const unreadable = () => plain(503, '최종본을 읽지 못했습니다. 잠시 뒤 다시 열어 주세요.');

/** 한글은 그대로 두고, 파일 이름에 쓸 수 없는 글자와 글의 방향을 바꾸는 글자, 이름 앞의 점만 바꾼다. */
export function downloadName(name: string): string {
	return name.toWellFormed().replace(/[\\/:*?"<>|\p{Cc}\p{Bidi_Control}]/gu, '-').replace(/^\./, '-') + '.html';
}

/** filename*을 모르는 옛 프로그램에는 id를 이름으로 준다. */
function attachment(id: string, name: string): string {
	const encoded = encodeURIComponent(downloadName(name)).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase());
	return 'attachment; filename="' + id + '.html"; filename*=UTF-8\'\'' + encoded;
}

function body(request: Request, bytes: Uint8Array, headers: Record<string, string>): Response {
	const tag = '"' + createHash('sha256').update(bytes).digest('hex') + '"';
	const shared = { 'cache-control': CHECKED, etag: tag, 'x-content-type-options': 'nosniff', ...headers };
	if (request.headers.get('if-none-match') === tag) return new Response(null, { status: 304, headers: shared });
	return new Response(Buffer.from(bytes), { headers: { ...shared, 'content-length': String(bytes.length) } });
}

/** withoutNotes는 구운 HTML에서 발표자 노트를 뺀 파일을 주고, 뺄 수 없는 꼴이면 null을 준다. */
export function createFinalFiles(root: string, withoutNotes?: FinalPorts['withoutNotes']) {
	/** 발표자 보기의 창과 그 안의 두 화면도 같은 주소를 다시 읽는다. 내려받은 파일의 이름은 바뀔 수 있어 저장해 두지 않게 한다. */
	async function html(request: Request, id: string): Promise<Response> {
		const files = await openStored(root, [finalFolder(id)]);
		const final = await findFinal(files, id);
		if (!final) return missing();
		if (!('record' in final)) return plain(409, '이 최종본을 열 수 없습니다. ' + final.message);
		const [bytes] = await files.read([finalFolder(id) + '/' + FINAL_FILES.html]);
		const { name, html } = final.record;
		if (!bytes || createHash('sha256').update(bytes).digest('hex') !== html.sha256) {
			return plain(409, '구운 파일이 보관할 때의 것과 달라 열지 않았습니다. 내용 저장소의 이력에서 ' + finalFolder(id) + ' 를 확인해 주세요.');
		}
		const type = { 'content-type': 'text/html; charset=utf-8' };
		const query = new URL(request.url).searchParams;
		if (!query.has('download')) return body(request, bytes, type);
		// 보관한 파일은 그대로 두고 받는 사본에서만 뺀다.
		const given = query.get('notes') === 'off' ? await withoutNotes?.(bytes) ?? null : bytes;
		if (!given) return plain(409, '이 최종본에서는 발표자 노트를 뺄 수 없습니다. 이 최종본으로 새 덱을 만들어 받아 주세요.');
		return body(request, given, { ...type, 'cache-control': 'private, no-store, no-transform', 'content-disposition': attachment(id, name) });
	}

	async function picture(request: Request, id: string): Promise<Response> {
		const files = await openStored(root, [finalFolder(id)]);
		const folder = finalFolder(id) + '/';
		for (const path of files.sizes.keys()) {
			const type = coverType(path.slice(folder.length));
			const [bytes] = type ? await files.read([path]) : [];
			if (type && bytes) return body(request, bytes, { 'content-type': type });
		}
		return missing();
	}

	const serve = (read: typeof html) => async (request: Request, { id }: { id: string }) =>
		isFinalId(id) ? read(request, id).catch(unreadable) : missing();
	return { open: serve(html), cover: serve(picture) };
}
