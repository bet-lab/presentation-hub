/** 파일별 저장, 공유·동기화와 정리가 같은 Git 원문을 읽는다. 작업 트리, 인덱스, Git 필터는 쓰지 않는다. */
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { keepBody, recallBody, recallTree } from './committed-memory.server.ts';
import { knownTree, type SizedEntry } from './objects.server.ts';
import { ObjectName } from './write.values.ts';
import type { FileMode } from './write.wire.ts';

/** 고정한 파일의 경로와 실행 비트도 메타 검사에 넘긴다. */
type SourceFile = { path: string; bytes: Uint8Array; mode: FileMode };
type ChosenFile = { file: SourceFile; entry: SizedEntry };

/** 흡수하기 전의 자료를 둔 폴더는 읽지 않는다. 그 이름의 파일은 남겨 목록 검사가 거절하게 한다. */
const libraryPath = (path: string) => path === 'library' || (path.startsWith('library/') && !path.startsWith('library/inbox/'));
const themePath = (path: string) => path === 'themes' || path.startsWith('themes/');
const scenePath = (path: string) => /^scenes\/[^/]+\/[^/]+$/.test(path);
const requestPath = (path: string) => /^(?:library|decks\/[^/]+)\/requests(?:\/|$)/.test(path);
/** 파일 관리자가 폴더를 열 때 남기는 파일과 빈 폴더를 커밋하려고 둔 파일은 요청이 아니다. 작업 폴더에서 읽을 때와 같은 자리만 건너뛴다. */
const extraPath = (path: string) => /^(?:library|decks\/[^/]+)\/requests\/\.(?:DS_Store|gitkeep)$/.test(path);
const mediaPath = (path: string) => /^media\/(meta|derived)(\/|$)/.test(path);
const deckPath = (path: string) => /^decks\/[^/]+\/deck\.json$/.test(path);

/** 묶음을 읽기 전마다 처음 고정한 체크아웃인지 확인한다. */
export async function readBodies(site: Checkout, chosen: readonly ChosenFile[]): Promise<void> {
	checkAnchor(site);
	for await (const batch of readBlobs(site.root, chosen.map(({ file, entry }) => ({ ...entry, file })))) {
		for (const [{ file }, bytes] of batch) file.bytes = bytes;
		checkAnchor(site);
	}
}

/** 고정한 커밋에서 고른 경로의 파일을 트리 순서대로 돌려준다. */
async function readFiles(site: Checkout, commit: string, include: (path: string) => boolean): Promise<SourceFile[]> {
	const id = ObjectName.parse(commit, site.format);
	checkAnchor(site);
	if (!id || (!recallTree(site, id) && await gitText(site.root, ['cat-file', '-t', id.text]) !== 'commit')) {
		throw new Error('파일을 읽을 커밋을 확인하세요.');
	}
	const tree = await knownTree(site, id);
	const files: SourceFile[] = [];
	const chosen: ChosenFile[] = [];
	const empty = new Uint8Array();
	for (const [path, entry] of tree) {
		if (!include(path)) continue;
		// 트리 순서로 먼저 자리를 정한다. 장면과 글꼴, CSS 등은 경로와 모드만 검사한다.
		const file: SourceFile = { path, mode: entry.mode, bytes: empty };
		files.push(file);
		if (scenePath(path) || (themePath(path) && !/^themes\/[^/]+\/theme\.json$/.test(path))) continue;
		const bytes = recallBody(entry.oid);
		if (bytes) file.bytes = bytes;
		else chosen.push({ file, entry });
	}
	await readBodies(site, chosen);
	for (const { file, entry } of chosen) keepBody(entry.oid, file.bytes);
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

/** 붙여 넣기 전에 묻는 원본의 메타·관계와 내용 리포가 함께 담은 바이트를 같은 커밋에서 읽는다. */
export async function readMediaFiles(site: Checkout, commit: string, hashes: readonly string[]): Promise<SourceFile[]> {
	const originals = new Set(hashes);
	const relations = await readFiles(site, commit, (path) =>
		path.startsWith('media/derived/') && originals.has(path.split('/')[2] ?? ''));
	// 관계 파일 이름의 끝이 파생본의 해시다. 그 꼴이 아닌 이름에서는 얻지 못한다.
	const wanted = new Set([...hashes, ...relations.flatMap(({ path }) => /\.([0-9a-f]{64})\.json$/.exec(path)?.[1] ?? [])]);
	const objects = await readFiles(site, commit, (path) => {
		const hash = /^media\/(?:meta|objects)\/[0-9a-f]{2}\/([0-9a-f]{64})(?:\.json)?$/.exec(path)?.[1];
		return hash !== undefined && wanted.has(hash);
	});
	return [...relations, ...objects];
}

/** 복제할 덱에 속한 일반 파일과 실행 비트를 같은 커밋에서 가져온다. 요청은 원본 덱에 남긴 일이라 사본에 넣지 않는다. */
export function readDeckFolder(site: Checkout, commit: string, id: string): Promise<SourceFile[]> {
	return readFiles(site, commit, (path) => path.startsWith('decks/' + id + '/') && !requestPath(path));
}

/** 지운 덱을 되돌릴 때는 요청과 제작 기록까지 그 폴더의 모든 파일이 필요하다. */
export function readWholeDeck(site: Checkout, commit: string, id: string): Promise<SourceFile[]> {
	return readFiles(site, commit, (path) => path.startsWith('decks/' + id + '/'));
}
