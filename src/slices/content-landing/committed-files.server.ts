/** 파일별 저장, 공유·동기화와 정리가 같은 Git 원문을 읽는다. 작업 트리, 인덱스, Git 필터는 쓰지 않는다. */
import { GIT_BUFFER_LIMIT, gitBytes, gitText } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { blob, blobName, sizedTreeOf, type SizedEntry } from './objects.server.ts';
import { ObjectName } from './write.values.ts';
import type { FileMode } from './write.wire.ts';

/** 고정한 파일의 경로와 실행 비트도 메타 검사에 넘긴다. */
type SourceFile = { path: string; bytes: Uint8Array; mode: FileMode };
type ChosenFile = { file: SourceFile; entry: SizedEntry };
type BatchFile = ChosenFile & { header: string };

/** 흡수하기 전의 자료를 둔 폴더는 읽지 않는다. 그 이름의 파일은 남겨 목록 검사가 거절하게 한다. */
const libraryPath = (path: string) => path === 'library' || (path.startsWith('library/') && !path.startsWith('library/inbox/'));
const themePath = (path: string) => path === 'themes' || path.startsWith('themes/');
const scenePath = (path: string) => /^scenes\/[^/]+\/[^/]+$/.test(path);
const requestPath = (path: string) => /^(?:library|decks\/[^/]+)\/requests(?:\/|$)/.test(path);
/** 파일 관리자가 폴더를 열 때 남기는 파일과 빈 폴더를 커밋하려고 둔 파일은 요청이 아니다. 작업 폴더에서 읽을 때와 같은 자리만 건너뛴다. */
const extraPath = (path: string) => /^(?:library|decks\/[^/]+)\/requests\/\.(?:DS_Store|gitkeep)$/.test(path);
const mediaPath = (path: string) => /^media\/(meta|derived)(\/|$)/.test(path);
const deckPath = (path: string) => /^decks\/[^/]+\/deck\.json$/.test(path);

/** 한 객체만 읽을 때는 헤더 없이 원문을 받아 개별 상한과 같은 크기도 허용한다. */
async function readBatch(site: Checkout, entries: BatchFile[]): Promise<void> {
	checkAnchor(site);
	if (entries.length === 1) {
		const { file, entry } = entries[0];
		const bytes = await blob(site, entry);
		if (bytes.length !== entry.size) throw new Error('파일 내용이 다릅니다.');
		file.bytes = bytes;
		return;
	}
	const input = entries.map(({ entry }) => entry.oid + '\n').join('');
	const batch = await gitBytes(site.root, ['cat-file', '--batch'], { input });
	let offset = 0;
	for (const { file, entry, header } of entries) {
		const start = offset + header.length;
		if (batch.toString('utf8', offset, start) !== header) throw new Error('파일 목록을 읽지 못했습니다.');
		const end = start + entry.size;
		const bytes = batch.subarray(start, end);
		if (batch[end] !== 10 || blobName(site, bytes) !== entry.oid) throw new Error('파일 내용이 다릅니다.');
		file.bytes = bytes;
		offset = end + 1;
	}
	if (offset !== batch.length) throw new Error('파일 목록의 길이가 다릅니다.');
}

/** 고른 순서대로 ASCII 헤더와 본문, 마지막 개행까지 한 번의 Git 출력 한도에 맞춰 나눠 읽는다. */
export async function readBodies(site: Checkout, chosen: readonly ChosenFile[]): Promise<void> {
	let entries: BatchFile[] = [];
	let length = 0;
	for (const { file, entry } of chosen) {
		const header = entry.oid + ' blob ' + entry.size + '\n';
		const size = header.length + entry.size + 1;
		if (entries.length && length + size > GIT_BUFFER_LIMIT) {
			await readBatch(site, entries);
			entries = [];
			length = 0;
		}
		entries.push({ file, entry, header });
		length += size;
	}
	if (entries.length) await readBatch(site, entries);
}

/** 고정한 커밋에서 고른 경로의 파일을 트리 순서대로 돌려준다. */
async function readFiles(site: Checkout, commit: string, include: (path: string) => boolean): Promise<SourceFile[]> {
	const id = ObjectName.parse(commit, site.format);
	checkAnchor(site);
	if (!id || await gitText(site.root, ['cat-file', '-t', id.text]) !== 'commit') throw new Error('파일을 읽을 커밋을 확인하세요.');
	const tree = await sizedTreeOf(site, id);
	const files: SourceFile[] = [];
	const chosen: ChosenFile[] = [];
	const empty = new Uint8Array();
	for (const [path, entry] of tree) {
		if (!include(path)) continue;
		// 트리 순서로 먼저 자리를 정한다. 장면과 글꼴, CSS 등은 경로와 모드만 검사한다.
		const file: SourceFile = { path, mode: entry.mode, bytes: empty };
		files.push(file);
		if (scenePath(path) || (themePath(path) && !/^themes\/[^/]+\/theme\.json$/.test(path))) continue;
		chosen.push({ file, entry });
	}
	await readBodies(site, chosen);
	checkAnchor(site);
	return files;
}

/** 경로별 ETag를 계산할 때도 같은 커밋의 라이브러리 전체를 읽는다. */
export function readLibraryFiles(site: Checkout, commit: string): Promise<SourceFile[]> {
	return readFiles(site, commit, libraryPath);
}

/** 쓰인 곳은 원문과 동일한 커밋에서만 계산한다. 글꼴과 다른 테마 자산은 읽지 않는다. */
export async function readCatalogFiles(site: Checkout, commit: string, withDecks = false) {
	const files = await readFiles(site, commit, (path) => libraryPath(path) || themePath(path) || (withDecks && deckPath(path)));
	return {
		library: files.filter(({ path }) => libraryPath(path)),
		themes: files.filter(({ path }) => themePath(path)),
		decks: files.filter(({ path }) => deckPath(path))
	};
}

/** 전송 목록과 참조 검사의 입력을 한 트리에서 나눈다. 매체 바이트 자체는 Git에서 읽지 않는다. */
export async function readTransferFiles(site: Checkout, commit: string, scope: 'all' | 'library' | 'requests' = 'all') {
	const files = await readFiles(site, commit, (path) =>
		(scope !== 'requests' && mediaPath(path)) || libraryPath(path) || themePath(path) ||
		(scope !== 'library' && (deckPath(path) || requestPath(path) || scenePath(path))));
	return {
		requests: files.filter(({ path }) => requestPath(path) && !extraPath(path)),
		scenePaths: files.filter(({ path }) => scenePath(path)).map(({ path }) => path),
		media: files.filter(({ path }) => mediaPath(path)),
		themes: files.filter(({ path }) => themePath(path)),
		library: files.filter(({ path }) => libraryPath(path)),
		decks: files.filter(({ path }) => deckPath(path))
	};
}

/** 복제할 덱에 속한 일반 파일과 실행 비트를 같은 커밋에서 가져온다. 요청은 원본 덱에 남긴 일이라 사본에 넣지 않는다. */
export function readDeckFolder(site: Checkout, commit: string, id: string): Promise<SourceFile[]> {
	return readFiles(site, commit, (path) => path.startsWith('decks/' + id + '/') && !requestPath(path));
}
