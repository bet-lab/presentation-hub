import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { generationsDir } from './builder.server.ts';
import { comparisonInput, workspaceScreen } from './comparison-input.server.ts';
import { holdGeneration } from './generation-use.server.ts';
import { GenerationId, InvalidGenerationId } from './generation.values.ts';
import {
	deckIsMissing,
	missingDeckText,
	noGenerationText,
	playerBoot,
	presenterBoot,
	readDerivedMedia,
	readOpenedDeck,
	withBoot,
	withTitle,
	type BuiltGenerationJson,
	type DeckReferencesJson,
	type SlideRequestsJson,
	type DerivedMediaJson,
	type GenerationsJson,
	type OpenedDeckJson,
	type PlayerModeJson,
	type PresenterDeckJson
} from './generation.wire.ts';
import type { SceneCheckInputJson } from './ports.ts';

// 세대 폴더의 파일을 내준다. 세대 폴더 밖으로 나가는 경로, 없는 파일, 폴더는 모두 404 다.
// 열려 있는 플레이어 문서가 앞 세대의 것일 수 있으므로 지금 세대가 아니어도 캐시에 있는 세대는 내준다.

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.map': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.wasm': 'application/wasm',
	'.txt': 'text/plain; charset=utf-8'
};

// 이름에 내용 해시가 없는 파일은 매번 다시 확인한다
const UNHASHED = new Set(['player.html', 'manifest.json']);

const notFound = (): Response =>
	new Response('찾을 수 없다', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

const isInside = (dir: string, file: string): boolean => {
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

export const plainText = (status: number, text: string): Response =>
	new Response(text, {
		status,
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
	});

/** 받는 쪽이 읽을 때마다 한 조각씩 꺼내는 본문. 읽지 않으면 시작하지 않고, 받다가 끊으면 bytes 를 닫는다 */
function streamOf(bytes: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
	const reading = bytes[Symbol.asyncIterator]();
	return new ReadableStream({
		async pull(controller) {
			const { done, value } = await reading.next();
			if (done) controller.close();
			else controller.enqueue(value);
		},
		cancel: async () => { await reading.return?.(); }
	}, { highWaterMark: 0 });
}

/** 덱의 파일을 내려받는 답. 파일 이름은 덱의 id 와 형식이다. 허브의 주소에서 문서로 열리지 않게 종류를 적지 않는다. */
export const deckFile = (
	id: string, format: 'html' | 'zip' | 'pdf' | 'png', { bytes, size }: { bytes: AsyncIterable<Uint8Array> | Uint8Array<ArrayBuffer>; size: number }
): Response =>
	new Response(bytes instanceof Uint8Array ? bytes : streamOf(bytes), {
		headers: {
			'content-type': 'application/octet-stream', 'content-length': String(size),
			'content-disposition': `attachment; filename="${id}.${format}"`,
			'cache-control': 'no-store', 'x-content-type-options': 'nosniff'
		}
	});

/** 발표 문서를 먼저 열고 나중에 요청하는 장면이나 글꼴도 같은 판에서 읽는다. */
async function keepDocument(dir: string, id: string) {
	const cache = dirname(dirname(dir));
	if (dir === join(generationsDir(cache), id)) await holdGeneration(cache, id);
}

/**
 * 세대 하나의 플레이어 문서에 부트 값을 넣은 글. 덱을 열었으면 덱과 세대를, 열지 못했으면 덱 파일에서 찾은 것을 싣는다.
 * 발표 주소와 캡처 화면이 같은 문서를 쓴다. opened 는 deck-catalog 의 openDeck 이 낸 JSON 이고, derived 는 그 덱이 가리키는
 * 원본의 파생본 표(media 의 창구가 낸 JSON. 원본을 그대로 쓰게 하려면 빈 목록)다. 꼴이 맞지 않으면 던진다
 */
export async function playerDocument(o: {
	generation: BuiltGenerationJson;
	mode: PlayerModeJson;
	/** 이 자리에서 바로 열고, 보이지 않는 이웃은 띄우지 않는다. */
	captureAt?: number | undefined;
	opened: OpenedDeckJson;
	derived: DerivedMediaJson;
	/** 발표 문서가 발표자 보기를 여는 주소. 없으면 싣지 않는다 */
	presenter?: string;
	input?: string;
	runScreen?: string;
	/** 작업 공간의 발표자 보기와 같은 화면 서명을 짓는 데만 쓴다. */
	presenterDeck?: PresenterDeckJson | null;
	/** 발표 화면에서 복사할 에이전트용 주소. 없으면 싣지 않고, 그 문서에는 복사 단추가 없다 */
	references?: DeckReferencesJson;
	/** 발표 화면에서 요청을 남기는 곳. 없으면 싣지 않고, 그 문서에는 요청 단추가 없다 */
	requests?: SlideRequestsJson;
}): Promise<string> {
	const opened = readOpenedDeck(o.opened);
	if (opened === null) throw new Error('덱을 연 결과의 꼴이 맞지 않다');
	const derived = readDerivedMedia(o.derived);
	if (derived === null) throw new Error('파생본 표의 꼴이 맞지 않다');
	const { manifest, dir } = o.generation;
	await keepDocument(dir, manifest.id);
	const html = await readFile(join(dir, manifest.player.html), 'utf8');
	const screen = o.runScreen ?? (o.mode === 'present' && o.input === undefined && opened.ok && o.presenterDeck
		? workspaceScreen(manifest.id, opened.deck, o.presenterDeck, derived) : undefined);
	const boot = playerBoot(o.mode, o.generation, opened, derived, o.presenter, o.input, o.references, o.requests, screen);
	if (boot.mode === 'capture' && 'deck' in boot && o.captureAt !== undefined) boot.captureAt = o.captureAt;
	return withBoot(html, manifest.id, boot);
}

/**
 * 부른 쪽이 지은 덱 하나를 실은 캡처 모드의 플레이어 문서. 덱 파일을 열지 않고 받은 덱을 연 덱으로 싣는다(그려 보는 검사가 장면마다
 * 짓는 한 구간짜리 덱). generationDir 와 manifest 는 그려 보는 검사에 넘긴 세대(SceneCheckInputJson)다. 파생본은 고르지 않는다:
 * 매체는 원본의 주소로 그린다
 */
export function captureDocument(o: {
	generationDir: string;
	manifest: SceneCheckInputJson['manifest'];
	deck: { title: string; theme: string; [key: string]: unknown };
}): Promise<string> {
	return playerDocument({
		generation: { dir: o.generationDir, manifest: o.manifest, themeErrors: [] },
		mode: 'capture',
		opened: { ok: true, deck: o.deck, warnings: [] },
		derived: []
	});
}

/**
 * 덱 하나의 문서를 짓는 데 받는 것. 세대, 덱을 연 결과, 그 덱이 가리키는 원본의 파생본 표다. presenter 는 발표 문서가 발표자 보기를
 * 여는 주소이고, input은 라이브 입력 판, presenterDeck은 작업 공간의 화면 서명에 쓸 발표자 덱이다. references 는 발표 화면에서
 * 복사할 에이전트용 주소, requests 는 발표 화면에서 요청을 남기는 곳이다. 다섯 값은 발표 문서만 쓴다
 */
export type DeckDocumentInput = {
	generations: GenerationsJson; opened: OpenedDeckJson; derived: DerivedMediaJson; presenter?: string; input?: string; runScreen?: string;
	presenterDeck?: PresenterDeckJson | null; references?: DeckReferencesJson; requests?: SlideRequestsJson;
};

/**
 * 덱 하나를 연 플레이어 문서의 답. 덱 id 꼴이 아니거나 덱 파일이 없으면 404, 아직 성공한 세대가 없으면 503 과 마지막 빌드의
 * 거절을 적은 글이다. 캡처 주소의 테마 오류는 그 다음에 400으로 답한다. 그 밖에는 지금 세대의 플레이어 문서에 그 모드의 부트 값을
 * 넣어 낸다(덱을 읽지 못했으면 그 까닭을 싣는다).
 * 문서는 덱 파일에 따라 바뀌므로 저장해 두지 않게 한다
 */
async function deckDocument(o: DeckDocumentInput & { mode: PlayerModeJson; captureThemes?: readonly string[]; applied?: boolean }): Promise<Response> {
	let opened = readOpenedDeck(o.opened);
	if (opened === null) throw new Error('덱을 연 결과의 꼴이 맞지 않다');
	const missing = deckIsMissing(opened);
	if (missing !== null) return plainText(404, missingDeckText(missing));
	const generation = o.generations.generation;
	if (generation === null) return plainText(503, noGenerationText(o.generations.lastBuild));
	// 카드와 발표는 원래의 테마 대체 동작을 지킨다. 캡처는 검사를 통과한 테마만 쓰고 덱 사본에만 반영한다.
	if (o.captureThemes !== undefined) {
		const selected = withCaptureTheme(generation, opened, o.captureThemes, o.applied);
		if ('issue' in selected) return plainText(400, selected.issue);
		opened = selected;
	}
	const presenter = o.mode === 'present' ? o.presenter : undefined;
	const html = await playerDocument({
		generation, mode: o.mode, opened, derived: o.derived,
		...(presenter === undefined ? {} : { presenter }),
		...(o.input === undefined ? {} : { input: o.input }),
		...(o.runScreen && { runScreen: o.runScreen }),
		...(o.presenterDeck && { presenterDeck: o.presenterDeck }),
		...(o.references === undefined ? {} : { references: o.references }),
		...(o.requests === undefined ? {} : { requests: o.requests })
	});
	// 발표 문서의 탭은 덱의 제목을 보인다. 덱 카드의 문서는 탭에 뜨지 않는다
	return htmlResponse(o.mode === 'present' && opened.ok ? withTitle(html, opened.deck.title) : html);
}

/**
 * 없는 덱은 호출부가 먼저 걸러낸다. 거절된 덱도 주소로 지정한 테마는 검사한다. 테마를 지정하면 덱 전체 글자 설정을 뺀다. 남겨 두면
 * 테마마다 다른 글꼴과 굵기가 보이지 않는다. applied 면 덱에 그 테마를 적용한 결과다. 적용과 똑같이 테마의 이름만 바꾸고 나머지는 둔다.
 */
export function withCaptureTheme(
	generation: BuiltGenerationJson, opened: OpenedDeckJson, themes: readonly string[], applied = false
): OpenedDeckJson | { issue: string } {
	const theme = themes[0] ?? (opened.ok ? opened.deck.theme : undefined);
	if (themes.length > 1 || theme === '') return { issue: '캡처할 테마 id를 하나만 지정한다' };
	if (theme === undefined) return opened;
	const issue = captureThemeIssue(generation, theme);
	if (issue !== null) return { issue };
	if (!opened.ok || themes.length === 0) return opened;
	const deck: typeof opened.deck = { ...opened.deck, theme };
	if (!applied) delete deck.type;
	return { ...opened, deck };
}

export function captureThemeIssue(generation: BuiltGenerationJson, theme: string): string | null {
	const errors = generation.themeErrors.filter((error) => error.theme === theme);
	if (errors.length > 0) return errors.map((e) => `[${e.rule}] 테마 ${theme}: ${e.message}`).join('\n');
	return Object.hasOwn(generation.manifest.themes, theme) ? null : `이 세대에 테마가 없다: ${theme}`;
}

const htmlResponse = (html: string, status = 200): Response =>
	new Response(html, {
		status,
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
	});

/** 발표 주소(/decks/<id>/present)의 답. present 모드의 문서다. 갈림은 deckDocument 가 정한다 */
export function presentDocument(o: DeckDocumentInput): Promise<Response> {
	return deckDocument({ ...o, mode: 'present' });
}

/**
 * 발표자 보기의 지금 화면과 다음 화면이 iframe으로 여는 문서(/decks/<id>/card)의 답. 발표 주소와 같은 문서를
 * capture 모드로 낸다(키를 듣지 않고 스스로 넘기지 않는다). 갈림은 deckDocument 가 정한다
 */
export function cardDocument(o: DeckDocumentInput): Promise<Response> {
	return deckDocument({ ...o, mode: 'capture' });
}

/** 발표 사본으로 연 문서가 함께 여는 주소에도 사본의 이름을 싣는다. */
export const withCopy = (path: string, copy: string | null | undefined): string => copy ? path + '?copy=' + encodeURIComponent(copy) : path;

/** 카드의 주소에 입력 판을 더한다. 발표 사본의 카드는 주소에 사본의 이름이 먼저 있다. */
const cardAddress = (path: string, input: string): string => path + (path.includes('?') ? '&' : '?') + 'input=' + encodeURIComponent(input);

/** 허브 하나에서 발표자 문서와 두 카드 요청 사이의 저장을 건너뛴다. 키는 덱 경로와 입력 판을 모두 담은 주소다. */
export function createPresenterCards() {
	const documents = new Map<string, string>();
	return {
		/** 두 틀은 한 문서를 공유한다. 틀을 연 뒤에는 다시 요청하지 않으므로 최근 32판만 둔다. */
		remember(address: string, html: string): void {
			documents.delete(address);
			documents.set(address, html);
			if (documents.size > 32) {
				const oldest = documents.keys().next().value;
				if (oldest !== undefined) documents.delete(oldest);
			}
		},
		/**
		 * 판이 없는 기존 주소만 최신 덱을 연다. 재시작이나 보관 한도로 사라진 판을 새 카드로 대신하지 않는다. same 이면 latest 가 언제나
		 * 같은 덱(발표 사본)을 그리므로 보관한 카드를 찾지 않는다.
		 */
		async serve(path: string, inputs: string[], latest: () => Promise<Response>, same = false): Promise<Response> {
			if (inputs.length === 0 || same) return latest();
			const input = inputs[0];
			if (inputs.length !== 1 || !input || !/^[0-9a-f]{64}$/.test(input)) return plainText(400, '카드의 입력 판을 하나만 지정한다');
			const html = documents.get(cardAddress(path, input));
			return html === undefined ? htmlResponse('<!doctype html><meta name="ph-card-expired">', 409) : htmlResponse(html);
		}
	};
}

/** 캡처 주소의 theme 매개변수는 생략하거나 하나만 준다. applied 는 덱 전체 글자 설정을 남겨 적용한 결과를 그린다. */
export function deckCaptureDocument(o: DeckDocumentInput, captureThemes: readonly string[], applied = false): Promise<Response> {
	return deckDocument({ ...o, mode: 'capture', captureThemes, applied });
}

/**
 * 발표자 보기의 문서(/decks/<id>/presenter)의 답. 발표 주소와 같은 404·503 갈림 뒤에 지금 세대의 플레이어 문서를 presenter 모드로
 * 낸다. deck 은 deck-catalog 의 presenterDeck 이 연 덱에서 지은 제목·캔버스·노트이고, frame 은 지금 화면과 다음 화면을 그릴 덱 카드의
 * 문서 주소다. source 는 덱과 함께 고른 파생본이다. 입력 판과 카드 보관함이 함께 온 라이브에서는 노트와 같은 세대·덱·파생본으로 카드까지
 * 짓고 그 주소에 입력 판을 싣는다. thumbnails 는 전체 보기가 그림을 받을 이 덱의 썸네일 주소다. 이 문서의 세대와 비교 입력을 함께 적어,
 * 덱이나 세대가 바뀐 뒤에는 새 판의 그림 대신 409 를 받는다. 발표 사본을 열었으면 copy 가 그 이름이고 그림도 같은 사본에서 받는다.
 * 덱을 읽지 못했으면 그 까닭을 싣는다
 */
export async function presenterDocument(o: {
	generations: GenerationsJson;
	head?: boolean;
	opened: OpenedDeckJson;
	deck: PresenterDeckJson | null;
	tag?: string | undefined;
	requestPictures?(): Record<string, string> | undefined;
	frame: string;
	thumbnails: { id: string; path: string; copy?: string; run?: string; order?: string };
	source: { input?: string; derived: DerivedMediaJson; cards?: ReturnType<typeof createPresenterCards>; screen?: string };
}): Promise<Response> {
	const opened = readOpenedDeck(o.opened);
	if (opened === null) throw new Error('덱을 연 결과의 꼴이 맞지 않다');
	const missing = deckIsMissing(opened);
	if (missing !== null) return plainText(404, missingDeckText(missing));
	const generation = o.generations.generation;
	if (generation === null) return plainText(503, noGenerationText(o.generations.lastBuild));
	const { manifest, dir } = generation;
	const { input, cards } = o.source;
	const derived = readDerivedMedia(o.source.derived);
	if (derived === null) throw new Error('파생본 표의 꼴이 맞지 않다');
	const { id, path, copy } = o.thumbnails;
	const comparison = comparisonInput(id, opened, derived);
	const screen = o.source.screen ?? (input === undefined && o.tag && opened.ok && o.deck
		? workspaceScreen(manifest.id, opened.deck, o.deck, derived) : undefined);
	// 노트 저장 직후에는 목록이 아직 옛 판일 수 있다. 한 번 연 덱의 판만 답하고 카드 보관함은 건드리지 않는다.
	if (o.head) {
		const response = htmlResponse('');
		if (opened.ok && o.tag && screen) {
			response.headers.set('x-presenter-tag', o.tag);
			response.headers.set('x-presenter-screen', screen);
			response.headers.set('x-presenter-comparison', comparison);
			if (input) response.headers.set('x-presenter-input', input);
		}
		return response;
	}
	await keepDocument(dir, manifest.id);
	const template = await readFile(join(dir, manifest.player.html), 'utf8');
	let frame = o.frame;
	if (input !== undefined && cards !== undefined && opened.ok) {
		frame = cardAddress(frame, input);
		cards.remember(frame, withBoot(template, manifest.id, playerBoot('capture', generation, opened, derived)));
	}
	const run = o.thumbnails.run ? '&' + new URLSearchParams({ run: o.thumbnails.run, order: o.thumbnails.order ?? '' }) : '';
	const pictures = `${path}/{at}?generation=${manifest.id}&comparison=${comparison}${copy === undefined ? '' : '&copy=' + copy}${run}`;
	// 원문과 화면을 확인할 수 있는 허브 문서만 표시를 공동 요청으로 보낸다. 발표 사본은 제외한다.
	const requestPictures = opened.ok && o.tag && screen && copy === undefined ? o.requestPictures?.() : undefined;
	const html = withBoot(template, manifest.id, presenterBoot(opened, o.deck, frame, pictures, o.tag, screen, requestPictures));
	return htmlResponse(opened.ok ? withTitle(html, `발표자 보기 · ${opened.deck.title}`) : html);
}

/** path 는 세대 폴더 기준의 상대 경로다(/ 로 나눈다). */
export async function serveGenerationFile(cacheDir: string, generation: string, path: string): Promise<Response> {
	const id = GenerationId.parse(generation);
	if (id instanceof InvalidGenerationId) return notFound();
	const segments = path.split('/');
	if (path.includes('\\') || path.includes('\0') || segments.some((s) => s === '' || s === '.' || s === '..')) {
		return notFound();
	}
	try {
		const root = await realpath(join(generationsDir(cacheDir), id.text));
		const file = await realpath(join(root, ...segments));
		if (!isInside(root, file) || !(await stat(file)).isFile()) return notFound();
		await holdGeneration(cacheDir, id.text);
		const bytes = await readFile(file);
		return new Response(bytes, {
			headers: {
				'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
				'cache-control': UNHASHED.has(path) ? 'no-cache' : 'public, max-age=31536000, immutable',
				'x-content-type-options': 'nosniff'
			}
		});
	} catch {
		return notFound();
	}
}

export const NO_SLIDES_TO_EXPORT = '모든 슬라이드가 제외되어 내보낼 수 없습니다.';
