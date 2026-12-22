/** 파일별 저장과 공유·동기화가 같은 Git 원문을 읽는다. 작업 트리, 인덱스, Git 필터는 쓰지 않는다. */
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { blobName, treeOf } from './objects.server.ts';
import { ObjectName } from './write.values.ts';
import type { FileMode } from './write.wire.ts';

/** 고정한 파일의 경로와 실행 비트도 메타 검사에 넘긴다. */
type SourceFile = { path: string; bytes: Uint8Array; mode: FileMode };

const libraryPath = (path: string) => path === 'library' || path.startsWith('library/');
const themePath = (path: string) => path === 'themes' || path.startsWith('themes/');
const scenePath = (path: string) => /^scenes\/[^/]+\/[^/]+$/.test(path);
const requestPath = (path: string) => /^(?:library|decks\/[^/]+)\/requests(?:\/|$)/.test(path);
const mediaPath = (path: string) => /^media\/(meta|derived)(\/|$)/.test(path);
const deckPath = (path: string) => /^decks\/[^/]+\/deck\.json$/.test(path);

/** 파일마다 프로세스를 만들지 않는다. 한 번에 읽은 blob들의 경계와 해시를 모두 확인하고 원문만 건넨다. */
async function readFiles(site: Checkout, commit: string, include: (path: string) => boolean): Promise<SourceFile[]> {
	const id = ObjectName.parse(commit, site.format);
	checkAnchor(site);
	if (!id || await gitText(site.root, ['cat-file', '-t', id.text]) !== 'commit') throw new Error('파일을 읽을 커밋을 확인하세요.');
	const tree = await treeOf(site, id);
	const entries = [...tree].filter(([path]) => include(path));
	// 폴더 판독과 같은 경로 검사를 하되 CSS와 글꼴은 이름만 필요하다.
	const files: SourceFile[] = [];
	const blobs = entries.filter(([path, entry]) => {
		if (!scenePath(path) && (!themePath(path) || /^themes\/[^/]+\/theme\.json$/.test(path))) return true;
		files.push({ path, mode: entry.mode, bytes: new Uint8Array() });
		return false;
	});
	checkAnchor(site);
	if (!blobs.length) return files;
	const input = blobs.map(([, entry]) => entry.oid + '\n').join('');
	const batch = await gitBytes(site.root, ['cat-file', '--batch'], { input });
	let offset = 0;
	for (const [path, entry] of blobs) {
		const end = batch.indexOf(10, offset);
		const [oid, type, size] = batch.toString('utf8', offset, end).split(' ');
		if (end < 0 || oid !== entry.oid || type !== 'blob' || !/^\d+$/.test(size)) throw new Error('파일 목록을 읽지 못했습니다.');
		const bytes = batch.subarray(end + 1, end + 1 + Number(size));
		offset = end + 1 + bytes.length;
		if (batch[offset++] !== 10 || bytes.length !== Number(size) || blobName(site, bytes) !== oid) {
			throw new Error('파일 내용이 다릅니다.');
		}
		files.push({ path, bytes, mode: entry.mode });
	}
	if (offset !== batch.length) throw new Error('파일 목록의 길이가 다릅니다.');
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
		requests: files.filter(({ path }) => requestPath(path)),
		scenePaths: files.filter(({ path }) => scenePath(path)).map(({ path }) => path),
		media: files.filter(({ path }) => mediaPath(path)),
		themes: files.filter(({ path }) => themePath(path)),
		library: files.filter(({ path }) => libraryPath(path)),
		decks: files.filter(({ path }) => deckPath(path))
	};
}

/** 복제할 덱에 속한 일반 파일과 실행 비트를 같은 커밋에서 가져온다. */
export function readDeckFolder(site: Checkout, commit: string, id: string): Promise<SourceFile[]> {
	return readFiles(site, commit, (path) => path.startsWith('decks/' + id + '/'));
}
