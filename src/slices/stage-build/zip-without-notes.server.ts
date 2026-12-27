import { promisify } from 'node:util';
import { crc32, deflateRaw, inflateRaw } from 'node:zlib';

// 구운 ZIP(bake-output 의 zipFiles 가 쓰고 capture 가 대조한 ZIP32)에서 HTML 항목만 바꿔 다시 잇는다. 매체의 바이트는 풀지도 옮겨 담지도 않고
// 파일에서 그대로 흘리므로, 영상이 많은 덱도 HTML 만큼의 메모리만 쓴다.

const HTML = 'index.html';
const END = 22;
const LISTED = 46;
const LOCAL = 30;
const TAIL = 16;

/** 크기를 아는 파일과, 그 파일의 start 부터 end 앞까지를 읽는 함수. 부를 때마다 처음부터 읽는다 */
export type SlicedFile = { size: number; slice(start: number, end: number): AsyncIterable<Uint8Array> };
/** HTML 에서 발표자 노트를 뺀다. 노트가 어디 있는지 모르면 null 이다 */
type WithoutNotes = (html: Uint8Array) => Promise<Uint8Array<ArrayBuffer> | null>;

async function whole(bytes: AsyncIterable<Uint8Array>): Promise<Buffer<ArrayBuffer>> {
	const parts: Uint8Array[] = [];
	for await (const part of bytes) parts.push(part);
	return Buffer.concat(parts);
}

/** 발표자 노트를 뺀 HTML 의 크기와 바이트. withoutNotes 가 노트를 빼지 못하면 null 이다 */
export async function htmlWithoutNotes(file: SlicedFile, withoutNotes: WithoutNotes): Promise<{ size: number; bytes: Uint8Array<ArrayBuffer> } | null> {
	const bytes = await withoutNotes(await whole(file.slice(0, file.size)));
	return bytes && { size: bytes.length, bytes };
}

/** 목록(중앙 디렉터리)의 항목마다 목록 안의 자리와 이름, 파일 안에서 시작하는 자리 */
function entriesOf(list: Buffer): { at: number; name: string; start: number }[] {
	const entries: { at: number; name: string; start: number }[] = [];
	for (let at = 0; at < list.length;) {
		const length = list.readUInt16LE(at + 28);
		entries.push({ at, name: list.toString('latin1', at + LISTED, at + LISTED + length), start: list.readUInt32LE(at + 42) });
		at += LISTED + length;
	}
	return entries;
}

/**
 * HTML 의 발표자 노트만 뺀 ZIP 의 크기와 바이트. HTML 이 없거나 withoutNotes 가 노트를 빼지 못하면 null 이다. HTML 을 바꾸는 일은 이 함수가 끝내고,
 * 매체는 받는 쪽이 bytes 를 읽는 동안 file 에서 흘린다. 꼴이 틀린 ZIP 이면 던진다
 */
export async function zipWithoutNotes(
	file: SlicedFile, withoutNotes: WithoutNotes
): Promise<{ size: number; bytes: AsyncIterable<Uint8Array> } | null> {
	const footer = await whole(file.slice(file.size - END, file.size));
	const central = footer.readUInt32LE(16);
	const list = await whole(file.slice(central, file.size - END));
	const entries = entriesOf(list);
	const html = entries.find(({ name }) => name === HTML);
	if (!html) return null;
	const body = html.start + LOCAL + HTML.length;
	const end = body + list.readUInt32LE(html.at + 20) + TAIL;
	const [header, packed] = await Promise.all([whole(file.slice(html.start, body)), whole(file.slice(body, end - TAIL))]);
	const silent = await withoutNotes(await promisify(inflateRaw)(packed));
	if (!silent) return null;
	const data = await promisify(deflateRaw)(silent);

	// 크기와 CRC 는 항목의 꼬리와 목록에 같은 차례로 적힌다
	const sums = Buffer.alloc(12);
	for (const [at, value] of [crc32(silent), data.length, silent.length].entries()) sums.writeUInt32LE(value, at * 4);
	const tail = Buffer.concat([Buffer.from([0x50, 0x4b, 0x07, 0x08]), sums]);
	sums.copy(list, html.at + 16);
	const moved = body + data.length + TAIL - end;
	for (const { at, start } of entries) if (start > html.start) list.writeUInt32LE(start + moved, at + 42);
	footer.writeUInt32LE(central + moved, 16);
	async function* bytes(): AsyncGenerator<Uint8Array> {
		yield* file.slice(0, html?.start ?? 0);
		yield* [header, data, tail];
		yield* file.slice(end, central);
		yield* [list, footer];
	}
	return { size: file.size + moved, bytes: bytes() };
}
