/** 전송 중인 바이트만 제한된 메모리에 둔다. PUT이 쓰기 차례를 얻기 전에는 기기나 내용 폴더에 쓰지 않는다. */
import { randomBytes } from 'node:crypto';
import type { ResourceAccess } from './resource-access.server.ts';
import { checkOrigin, fileTag, limitedBody, refused, responseHeaders, stale, writeTag } from './write-request.server.ts';

// adapter-node 기본 요청 한도에 맞춘다. 비정상 종료나 탭 이탈로 남은 묶음도 회수한다.
const CHUNK = 512 * 1024;
const MAX_BATCH = 128 * 1024 * 1024;
// 매체 슬라이스의 MEDIA_FILE_LIMIT과 같다. 여기서 먼저 거절하면 조각을 모두 받은 뒤에 알리지 않는다.
const MAX_FILE = 100 * 1024 * 1024;
const MAX_BUFFERED = 2 * MAX_BATCH;
const TIMEOUT = 120_000;

/** 이름은 커밋에만 쓴다. bytes는 received까지의 내용만 유효하다. */
type Upload = { name: string; hash: string; bytes: Uint8Array; received: number };
/** 서버가 발급한 번호 하나가 저장 한 번의 모든 원본을 묶는다. */
type Batch = { scope: string; files: Upload[]; size: number; timer: NodeJS.Timeout };
const expired = () => refused(409, '파일 전송을 다시 시작해 주세요.');
const invalid = () => refused(400, '파일의 이름과 전송 범위를 확인해 주세요.');
const full = () => refused(413, '한 번에 파일 64개, 합계 128 MiB까지 저장할 수 있습니다.');
const tooLarge = () => refused(413, '파일 하나는 100 MiB까지 넣을 수 있습니다. 파일을 줄인 뒤 다시 선택해 주세요.');

/** 파일 이름·순번·해시 외의 메타와 경로는 전달받지 않는다. */
function part(headers: Headers) {
	const range = /^bytes (\d{1,9})-(\d{1,9})\/(\d{1,9})$/.exec(headers.get('content-range') ?? '');
	const hash = headers.get('x-file-sha256') ?? '';
	if (!range || !/^[a-f0-9]{64}$/.test(hash)) return invalid();
	const [offset, end, size] = range.slice(1).map(Number);
	if (size > MAX_FILE) return tooLarge();
	if (offset >= size || offset % CHUNK || end !== Math.min(size, offset + CHUNK) - 1) return invalid();
	try {
		const name = decodeURIComponent(headers.get('x-file-name') ?? '');
		if (!name || name === '.' || name === '..' || /[/\\\p{Cc}\p{Zl}\p{Zp}]/u.test(name) ||
			Buffer.byteLength(name) > 255) return invalid();
		return { name, hash, offset, size, length: end - offset + 1 };
	} catch {
		return invalid();
	}
}

/** create면 아직 없는 파일에 딸릴 매체이고, present면 저장하지 않고 발표할 덱의 매체다. */
type Kind = 'save' | 'create' | 'present';

/** 다른 덱·사본이나 바뀐 파일 태그의 요청으로 바이트를 섞을 수 없다. */
function scope(path: string, name: string | undefined, tag: string, kind: Kind) {
	return JSON.stringify([path, name, tag, kind === 'present']);
}

/** 서버 인스턴스와 수명을 같이한다. 같은 묶음을 두 번 꺼내거나 앞 조각을 덮어쓸 수 없다. */
export function createDeckUploads(access: ResourceAccess) {
	const batches = new Map<string, Batch>();
	let reserved = 0;

	/** 만료·취소·인수에서 같은 예약을 두 번 빼지 않는다. */
	function release(key: string) {
		const batch = batches.get(key);
		if (batch) {
			clearTimeout(batch.timer);
			reserved -= batch.size;
			batches.delete(key);
		}
	}

	/** 한 조각의 쓰기와 다음 위치 갱신은 한 번에 한다. 디스크 I/O나 큐 대기가 없다. */
	function append(key: string, target: string, chunk: Exclude<ReturnType<typeof part>, Response>, bytes: Uint8Array) {
		const batch = batches.get(key);
		if (!batch || batch.scope !== target) return expired();
		const { hash, name, offset, size } = chunk;
		let file = batch.files.at(-1);
		if (!offset) {
			if ((file && file.received !== file.bytes.length) || batch.files.some((f) => f.hash === hash)) return invalid();
			if (batch.files.length >= 64 || batch.size + size > MAX_BATCH) return full();
			if (reserved + size > MAX_BUFFERED) return refused(429, '다른 파일의 전송이 끝나면 다시 시도해 주세요.');
			file = { name, hash, bytes: new Uint8Array(size), received: 0 };
			reserved += size;
			batch.size += size;
			batch.files.push(file);
		}
		if (!file || file.hash !== hash || name !== file.name || file.received !== offset || file.bytes.length !== size) return invalid();
		file.bytes.set(bytes, offset);
		file.received += bytes.length;
		batch.timer.refresh();
		const headers = responseHeaders();
		headers.set('x-deck-media', key);
		return new Response(null, { status: 204, headers });
	}

	/** 첫 조각에서 권한과 판을 확인한다. 이후 조각은 같은 번호와 주소에만 이어 붙인다. 발표할 매체는 판을 보지 않고 쓰기를 기다리지도 않는다. */
	async function receive(request: Request, path: string, name?: string, kind: Kind = 'save') {
		const create = kind === 'create';
		const problem = checkOrigin(request, access.localOrigin);
		if (problem) return problem;
		const tag = writeTag(request, create);
		if (tag instanceof Response) return tag;
		const target = scope(path, name, tag, kind);
		const key = request.headers.get('x-deck-media');
		if (request.method === 'DELETE') {
			if (key && batches.get(key)?.scope === target) release(key);
			return new Response(null, { status: 204, headers: responseHeaders() });
		}
		if (request.method !== 'POST' || request.headers.get('content-type') !== 'application/octet-stream' ||
			request.headers.has('content-encoding')) return refused(415, '파일의 원본 바이트가 필요합니다.');
		const chunk = part(request.headers);
		if (chunk instanceof Response) return chunk;
		const bytes = await limitedBody(request, chunk.length);
		if (bytes instanceof Response) return bytes;
		if (bytes.length !== chunk.length || request.signal.aborted) return invalid();
		if (key !== null) return append(key, target, chunk, bytes);
		if (chunk.offset) return invalid();
		const start = () => {
			if (request.signal.aborted) return invalid();
			if (batches.size >= 64) return refused(429, '전송 중인 파일이 많습니다. 잠시 뒤에 다시 시도해 주세요.');
			const id = randomBytes(16).toString('hex');
			const timer = setTimeout(() => release(id), TIMEOUT).unref();
			batches.set(id, { scope: target, files: [], size: 0, timer });
			const result = append(id, target, chunk, bytes);
			if (!result.ok) release(id);
			return result;
		};
		if (kind === 'present') {
			const site = await access.outside(name);
			return site instanceof Response ? site : start();
		}
		return access.write(name, [path], async ({ tx, head }) => {
			const file = await tx.read(path, head);
			if (create ? file.bytes : !file.bytes || fileTag(file.bytes) !== tag) return stale();
			return start();
		});
	}

	/** 덱이 가리키는 해시여도 원본 전체의 해시가 다른 전송은 거부한다. */
	function take(key: string, path: string, name: string | undefined, tag: string, kind: Kind = 'save') {
		const batch = batches.get(key);
		if (!batch || batch.scope !== scope(path, name, tag, kind)) return expired();
		release(key);
		if (batch.files.some((file) => file.received !== file.bytes.length ||
			fileTag(file.bytes) !== '"' + file.hash + '"')) return invalid();
		return batch.files;
	}

	return { receive, take };
}
