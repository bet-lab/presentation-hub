/** 고정한 Git 객체의 원문을 묶어 읽는다. 파일마다 Git을 띄우지 않고, 작업 트리와 필터도 거치지 않는다. */
import { createHash } from 'node:crypto';
import { GIT_BUFFER_LIMIT, gitBytes, gitText } from './git.server.ts';

/** 크기는 같은 커밋의 트리 목록에서 얻는다. */
type Blob = { oid: string; size: number };

/** 이름이 많으면 글로 건넬 때 대신 띄우는 자식의 작은 힙을 넘긴다. 바이트는 힙 밖에 놓인다. */
const asked = (names: readonly string[]) => Buffer.from(names.map((oid) => oid + '\n').join(''));

const header = ({ oid, size }: Blob) => oid + ' blob ' + size + '\n';

/** 이름은 형식과 길이, 내용을 함께 해시한 값이다. */
function verified({ oid, size }: Blob, bytes: Buffer): Buffer {
	const name = createHash(oid.length === 40 ? 'sha1' : 'sha256').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
	if (bytes.length !== size || name !== oid) throw new Error('파일 내용이 다릅니다.');
	return bytes;
}

/** 하나라도 다르면 일부만 돌려주지 않는다. */
async function readBatch<T extends Blob>(root: string, files: readonly T[]): Promise<[T, Buffer][]> {
	if (files.length === 1) {
		// 하나만 읽을 때는 헤더 없이 받아 출력 한도와 같은 크기도 허용한다.
		return [[files[0], verified(files[0], await gitBytes(root, ['cat-file', 'blob', files[0].oid]))]];
	}
	const output = await gitBytes(root, ['cat-file', '--batch'], { input: asked(files.map(({ oid }) => oid)) });
	let offset = 0;
	const read = files.map((file): [T, Buffer] => {
		const start = offset + header(file).length;
		const end = start + file.size;
		if (output.toString('utf8', offset, start) !== header(file) || output[end] !== 10) throw new Error('파일 목록을 읽지 못했습니다.');
		offset = end + 1;
		return [file, verified(file, output.subarray(start, end))];
	});
	if (offset !== output.length) throw new Error('파일 목록의 길이가 다릅니다.');
	return read;
}

/** 이력에서 얻은 이름에는 크기가 없다. 한 번에 물어 읽을 묶음을 정한다. */
export async function sizedBlobs(root: string, names: readonly string[]): Promise<Blob[]> {
	if (!names.length) return [];
	const lines = (await gitText(root, ['cat-file', '--batch-check'], { input: asked(names) })).split('\n');
	return names.map((oid, i) => {
		const [name, type, size] = lines[i].split(' ');
		if (name !== oid || type !== 'blob') throw new Error('파일 목록을 읽지 못했습니다.');
		return { oid, size: Number(size) };
	});
}

/** 고른 순서대로 한 묶음씩 돌려준다. ASCII 헤더와 본문, 마지막 개행까지 한 번의 Git 출력 한도에 맞춰 나눈다. */
export async function* readBlobs<T extends Blob>(root: string, files: readonly T[]): AsyncGenerator<[T, Buffer][]> {
	let batch: T[] = [];
	let length = 0;
	for (const file of files) {
		const size = header(file).length + file.size + 1;
		if (batch.length && length + size > GIT_BUFFER_LIMIT) {
			yield await readBatch(root, batch);
			batch = [];
			length = 0;
		}
		batch.push(file);
		length += size;
	}
	if (batch.length) yield await readBatch(root, batch);
}
