/** 수집·고정 판 검사·읽기에서 캔버스의 같은 문법과 그림 주소를 쓴다. */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { canvasDocument, canvasError, canvasText, checkScript } from './canvas-html.server.ts';
import { issue } from './file.values.ts';
import { ItemId, PieceId } from './item.values.ts';
import type { LibraryItemJson } from './item.wire.ts';
import type { ReferenceFile, ReferenceIssue, ReferenceResult } from './ports.ts';

type Input = { name: string; bytes: Uint8Array };
type FileText = { path: string; text: string };
type MediaPlan = {
	added: { name: string; ref: string; type: string; size: number }[];
	files: FileText[];
};
type Catalog = { items: readonly LibraryItemJson[] };
type Ports = {
	library(files: readonly ReferenceFile[]): ReferenceResult<Catalog>;
	prepare(root: string, inputs: readonly Input[]): Promise<MediaPlan>;
};

const directory = (slug: string) => 'library/taste/' + slug;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
// 목록의 캔버스 판과 문서가 요청할 스크립트의 판은 두 파일의 같은 바이트로 정한다.
const canvasVersion = (html: Uint8Array, js: Uint8Array) => digest(Buffer.from(digest(html) + digest(js)));
const diagnosis = (error: unknown) => error instanceof Error && error.name === 'CanvasError' ? error.message : '캔버스의 글과 그림을 확인하세요.';

/** 주소를 디코딩하거나 정리해서 폴더 밖이나 다른 이름의 파일을 가리키지 않는다. */
function relativePicture(source: string) {
	const name = source.replace(/^\.\//, '');
	if (/[\\:%?#\p{Cc}]/u.test(name) || name.split('/').some((part) => !part || part.startsWith('.') || part.trim() !== part)) {
		throw canvasError('그림은 캔버스 폴더 안의 상대 경로로 지정하세요.');
	}
	return name;
}

/** 입력 파일과 중간 경로에 링크를 허용하지 않는다. 읽는 동안 교체된 파일도 계획에서 제외한다. */
async function localFile(root: string, name: string) {
	const path = join(root, name);
	try {
		if (await realpath(path) !== path) throw new Error();
		const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const before = await file.stat({ bigint: true });
			if (!before.isFile() || before.nlink !== 1n) throw new Error();
			const bytes = await file.readFile();
			const current = await lstat(path, { bigint: true });
			if (before.dev !== current.dev || before.ino !== current.ino || before.ctimeNs !== current.ctimeNs ||
				BigInt(bytes.length) !== before.size || await realpath(path) !== path) throw new Error();
			return bytes;
		} finally {
			await file.close();
		}
	} catch {
		throw canvasError(name + ' 파일이 없거나 안전하게 읽을 수 없습니다.');
	}
}

/** 기기 매체만 먼저 준비한다. 번호, 형식과 실제 바이트가 모두 같은 그림에만 주소를 준다. */
async function preparePictures(folder: string, paths: Set<string>, root: string, ports: Ports) {
	const inputs: Input[] = [];
	const names = [...paths];
	for (const path of names) inputs.push({ name: basename(path), bytes: await localFile(folder, path) });
	const media = inputs.length ? await ports.prepare(root, inputs) : undefined;
	const addresses = new Map<string, string>();
	if (media && media.added.length !== inputs.length) throw canvasError('준비한 그림 수가 다릅니다.');
	for (const [i, { bytes, name }] of inputs.entries()) {
		const added = media?.added[i];
		const hash = digest(bytes);
		if (!added || added.name !== name || !added.type.startsWith('image/') ||
			added.size !== bytes.byteLength || added.ref !== 'media:' + hash) {
			throw canvasError('그림의 형식과 해시를 확인하세요.');
		}
		addresses.set(names[i], '/media/' + hash);
	}
	return { media, addresses };
}

/** 작업 사본이나 입력 폴더에 쓰지 않는다. 기존 항목의 판정과 조각을 덮을 수 없는 새 항목 계획이다. */
export async function collectCanvas(
	options: { folder: string; from: string; slug?: string },
	snapshot: { root: string; files: readonly ReferenceFile[] }, ports: Ports
) {
	const { folder, from } = options;
	const slug = options.slug ?? basename(folder);
	const id = 'taste-' + slug;
	const itemFile = ItemId.parse(id)?.path();
	if (!itemFile || basename(itemFile).length > 255) throw new Error('캔버스 이름은 소문자·숫자·하이픈으로 지정하세요.');
	const before = ports.library(snapshot.files);
	if (!before.ok) throw new Error('수집할 작업 사본의 라이브러리를 확인하세요.');
	if (before.value.items.some((entry) => entry.id === id)) throw new Error('이미 같은 이름의 취향 항목이 있습니다.');
	const original = before.value.items.find((entry) => entry.id === from);
	if (!original || !ItemId.parse(from)?.isOriginal()) throw new Error('from에 같은 판의 원래 항목 id가 필요합니다.');
	if (!isAbsolute(folder) || !(await lstat(folder).catch(() => null))?.isDirectory()) throw new Error('캔버스 폴더를 확인하세요.');
	const root = await realpath(folder);
	const source = canvasText(await localFile(root, 'index.html'));
	const script = canvasText(await localFile(root, 'canvas.js'));
	checkScript(script);
	const paths = new Set<string>();
	canvasDocument(source, (addr) => {
		paths.add(relativePicture(addr));
		return addr;
	});
	const { media, addresses } = await preparePictures(root, paths, snapshot.root, ports);
	const doc = canvasDocument(source, (addr) => {
		const path = addresses.get(relativePicture(addr));
		if (!path) throw canvasError('준비한 그림 주소가 없습니다.');
		return path;
	});
	const item: LibraryItemJson = {
		v: 1, id, kind: 'taste', from, title: doc.title || original.title,
		collected: { at: new Date().toISOString(), how: '취향 캔버스' }, tags: [],
		media: [...new Set(media?.added.map(({ ref }) => ref))], rights: { note: '이용 조건 미확인' },
		detail: { folder: directory(slug), pieces: doc.pieces }
	};
	const files = [
		{ path: itemFile, text: JSON.stringify(item, null, '\t') + '\n' },
		{ path: directory(slug) + '/index.html', text: doc.normalized() },
		{ path: directory(slug) + '/canvas.js', text: script }
	];
	const result = ports.library([...snapshot.files, ...files.map(({ path, text }) => ({ path, bytes: Buffer.from(text) }))]);
	if (!result.ok) throw new Error(result.issues.map(({ file, path, message }) => file + '#' + path + ' ' + message).join('\n'));
	return { id, plan: media ? { files, media } : { files } };
}

function storedDocument(bytes: Uint8Array) {
	const refs = new Set<string>();
	const document = canvasDocument(canvasText(bytes), (addr) => {
		if (!/^\/media\/[0-9a-f]{64}$/.test(addr)) throw canvasError('그림은 /media/<sha256> 주소여야 합니다.');
		refs.add('media:' + addr.slice('/media/'.length));
		return addr;
	});
	return { document, refs };
}

/** 항목에 없는 폴더나 한쪽만 있는 쌍도 누락으로 처리한다. 조각은 문서 순서, 매체는 중복 없는 집합이다. */
export function checkCanvases<T extends Catalog>(
	source: ReferenceResult<readonly ReferenceFile[]>, catalog: ReferenceResult<T>
): ReferenceResult<T & { canvasVersions?: Record<string, string> }> {
	if (!source.ok) return source;
	if (!catalog.ok) return catalog;
	const issues: ReferenceIssue[] = [];
	const canvasVersions: Record<string, string> = {};
	const files = new Map<string, Uint8Array>();
	for (const { path, bytes } of source.value) {
		if (/^library\/taste\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)?\.(?:DS_Store|gitkeep)$/.test(path)) continue;
		if (path.startsWith('library/taste/')) files.set(path, bytes);
	}
	for (const item of catalog.value.items) {
		if (item.kind !== 'taste') continue;
		const path = 'library/items/' + item.id + '.json';
		if (!item.detail) {
			issues.push(issue(path, '/detail', 'canvas-detail', '캔버스 폴더와 조각 목록이 필요합니다.'));
			continue;
		}
		const { folder, pieces } = item.detail;
		const index = folder + '/index.html';
		const script = folder + '/canvas.js';
		const html = files.get(index);
		const js = files.get(script);
		files.delete(index);
		files.delete(script);
		if (!js) issues.push(issue(script, '', 'canvas-missing', 'canvas.js가 없습니다.'));
		else {
			try {
				checkScript(canvasText(js));
			} catch (error) {
				issues.push(issue(script, '', 'canvas-script', diagnosis(error)));
			}
		}
		if (!html) {
			issues.push(issue(index, '', 'canvas-missing', 'index.html이 없습니다.'));
			continue;
		}
		try {
			const { document, refs } = storedDocument(html);
			if (pieces.length !== document.pieces.length || pieces.some((piece, i) => piece !== document.pieces[i])) {
				issues.push(issue(path, '/detail/pieces', 'canvas-pieces', '조각의 이름이나 순서가 HTML과 다릅니다.'));
			}
			if (refs.size !== item.media.length || item.media.some((ref) => !refs.delete(ref))) {
				issues.push(issue(path, '/media', 'canvas-media', '캔버스에서 쓴 그림과 매체 목록이 다릅니다.'));
			}
			if (js) canvasVersions[item.id] = canvasVersion(html, js);
		} catch (error) {
			issues.push(issue(index, '', 'canvas-html', diagnosis(error)));
		}
	}
	for (const path of files.keys()) issues.push(issue(path, '', 'canvas-path', '항목에 속한 index.html과 canvas.js만 둡니다.'));
	if (issues.length) return { ok: false, issues };
	return Object.keys(canvasVersions).length ? { ok: true, value: { ...catalog.value, canvasVersions } } : catalog;
}

/** 큐에서 이미 검증한 한 판만 받는다. 문서와 스크립트 요청 사이에 둘 중 하나라도 바뀌면 새로 열게 한다. */
export function serveCanvas(files: readonly ReferenceFile[], target: { slug: string; file: string; url: string }) {
	const { slug, file } = target;
	const folder = directory(slug);
	const index = files.find((entry) => entry.path === folder + '/index.html');
	const js = files.find((entry) => entry.path === folder + '/canvas.js');
	if (!PieceId.parse(slug) || !index || !js || (file !== 'index.html' && file !== 'canvas.js')) return null;
	const version = canvasVersion(index.bytes, js.bytes);
	const headers: Record<string, string> = {
		'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'
	};
	const url = new URL(target.url);
	if (file === 'canvas.js') {
		if (url.search !== '?v=' + version) return { body: '', status: 412, headers };
		headers['content-type'] = 'text/javascript; charset=utf-8';
		return { body: canvasText(js.bytes), status: 200, headers };
	}
	const { document, refs } = storedDocument(index.bytes);
	// adapter-node는 로컬 HTTP도 HTTPS URL로 넘길 수 있다. 스킴은 문서를 따라가며 호스트·포트와 자원 경로만 허용한다.
	const script = new URL('canvas.js', url);
	if (!/^[a-z0-9.-]+(?::[0-9]+)?$/i.test(url.host) || !/^[/a-z0-9.%-]+$/i.test(script.pathname)) return null;
	const images = refs.size ? url.host + '/media/' : "'none'";
	headers['content-type'] = 'text/html; charset=utf-8';
	headers['content-security-policy'] = [
		'sandbox allow-scripts', "default-src 'none'", "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
		'script-src ' + url.host + script.pathname, "worker-src 'none'", "style-src 'unsafe-inline'", 'img-src ' + images
	].join('; ');
	return { body: document.page(version), status: 200, headers };
}
