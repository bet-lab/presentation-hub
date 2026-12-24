/** Git 인덱스 파일의 두 판이 조회용 캐시 말고도 다른지 비교한다. 형식은 Git의 index-format 문서를 따른다. */
import { createHash } from 'node:crypto';

/**
 * 커밋·작업 파일·설정에서 Git이 다시 만드는 확장이다. 트리 이름, 미추적 파일 목록, 파일 감시 상태와 읽기용 위치표가 든다. 충돌을 푼
 * 기록(REUC)과 처음 보는 확장은 사용자의 것일 수 있어 비교에 넣는다.
 */
const CACHES = new Set(['TREE', 'UNTR', 'FSMN', 'EOIE', 'IEOT']);

/** v4는 앞 이름에서 지울 길이를 7비트씩 적는다. */
function stripLength(image: Buffer, at: number): [length: number, next: number] {
	let byte = image.readUInt8(at++);
	let length = byte & 127;
	while (byte & 128) {
		byte = image.readUInt8(at++);
		length = (length + 1) * 128 + (byte & 127);
	}
	return [length, at];
}

/**
 * 항목마다 모드, 객체 이름, 플래그(충돌 단계·assume-unchanged·skip-worktree·intent-to-add)와 이름만 남긴다. 빠지는 것은 변경·수정 시각,
 * 장치, inode, 소유자, 크기뿐이다. 이 값은 Git이 파일을 다시 읽을지 정할 때만 쓰고, 허브는 파일 원문을 직접 대조한다.
 * 형식을 모르거나 손상됐거나 항목을 다른 파일에 나눠 둔 인덱스(link)는 null이다. 그때는 바이트가 같아야만 같은 인덱스다.
 */
function contents(image: Buffer, format: string): Buffer[] | null {
	const sum = createHash(format);
	const oid = format === 'sha256' ? 32 : 20;
	const end = image.length - oid;
	if (end < 12 || image.toString('latin1', 0, 4) !== 'DIRC') return null;
	// index.skipHash를 켜면 끝의 해시 자리가 모두 0이다.
	const trailer = image.subarray(end);
	if (trailer.some((byte) => byte !== 0) && !sum.update(image.subarray(0, end)).digest().equals(trailer)) return null;
	const version = image.readUInt32BE(4);
	if (version < 2 || version > 4) return null;
	const parts = [image.subarray(4, 12)];
	let at = 12;
	let name = Buffer.alloc(0);
	for (let left = image.readUInt32BE(8); left > 0; left--) {
		const flags = at + 40 + oid;
		const fixed = flags + (image.readUInt16BE(flags) & 0x4000 ? 4 : 2);
		const [strip, from] = version === 4 ? stripLength(image, fixed) : [name.length, fixed];
		const nul = image.indexOf(0, from);
		if (nul < 0 || nul >= end || strip > name.length) return null;
		name = Buffer.concat([name.subarray(0, name.length - strip), image.subarray(from, nul)]);
		parts.push(image.subarray(at + 24, at + 28), image.subarray(at + 40, fixed), name);
		// v4가 아니면 항목의 길이를 8의 배수로 채우고 NUL이 하나는 있다.
		at = version === 4 ? nul + 1 : at + ((nul - at + 8) & ~7);
	}
	while (at < end) {
		const kind = image.toString('latin1', at, at + 4);
		const next = at + 8 + image.readUInt32BE(at + 4);
		if (next > end || kind === 'link') return null;
		if (!CACHES.has(kind)) parts.push(image.subarray(at, next));
		at = next;
	}
	return at === end ? parts : null;
}

/** 두 판 모두 해석할 수 있고, 다시 만들 수 있는 값만 다를 때 같다. */
export function sameEntries(left: Buffer, right: Buffer, format: string): boolean {
	try {
		const a = contents(left, format);
		const b = contents(right, format);
		return !!a && !!b && a.length === b.length && a.every((part, i) => part.equals(b[i]));
	} catch (error) {
		// 잘린 파일은 읽을 자리를 벗어난다.
		if (error instanceof RangeError) return false;
		throw error;
	}
}
