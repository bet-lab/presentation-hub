// 경계. 훑은 글자(폴더·파일 이름과 경로)를 도메인 값으로 읽고, 목록과 거절을 브라우저로 가는 JSON 과 글로 쓴다.
// 장면 화면(/scenes/)이 받는 세대의 꼴, 빌드 알림, 플레이어와 주고받는 메시지도 여기서 읽고 쓴다.
import * as v from 'valibot';
import {
	AmbiguousEntry,
	Catalog,
	CatalogRejected,
	ContentRoot,
	DuplicateSceneId,
	HubRoot,
	InvalidFolderId,
	MissingDefinition,
	MissingEntry,
	type SkippedFolder,
	ModuleEntry,
	NoPreview,
	PreviewFile,
	RootListing,
	SceneFolder,
	SvelteEntry,
	type Rejection,
	type SceneEntry
} from './catalog.model.ts';
import { collect } from './collect.decide.ts';
import type { JsonValue } from './json.values.ts';
import { DEFAULT_THEME } from './preview-look.values.ts';
import { FileName, FolderName, FolderPath, InvalidName, InvalidPath } from './scene-path.values.ts';

// ---------- 들어오는 꼴: 훑은 결과 ----------

export type RawFolder = { name: string; dir: string; files: string[] };
export type RawListing = { hub: RawFolder[]; content: RawFolder[] };

// ---------- 나가는 꼴: 브라우저에 실릴 수 있는 JSON ----------

export type SceneListJson = {
	scenes: { id: string; root: 'hub' | 'content'; dir: string; entry: 'svelte' | 'module'; preview: string | null }[];
};
export type SkippedJson = { root: 'hub' | 'content'; path: string; reason: string };
export type ScanResult = ({ ok: true; list: SceneListJson } | { ok: false; errors: { scene: string | null; message: string }[] }) & { skipped: SkippedJson[] };

// 경로가 아닌 이름 한 칸만 표시한다. 잘못된 경로 자체는 화면에 보내지 않는다.
const displayName = (name: string): string => name && !name.includes('/') && !/^(?:[A-Za-z]:)?\\/.test(name) ? name : '(이름 오류)';

const readFolders = (root: SkippedJson['root'], raws: readonly RawFolder[], skipped: SkippedJson[]): SceneFolder[] => {
	const folders: SceneFolder[] = [];
	for (const raw of raws) {
		const name = FolderName.parse(raw.name);
		const dir = FolderPath.parse(raw.dir);
		if (name instanceof InvalidName || dir instanceof InvalidPath) {
			skipped.push({ root, path: displayName(raw.name), reason: '폴더 이름이나 경로를 읽을 수 없다.' });
			continue;
		}
		// 원래 장면이 아닌 폴더다. 고칠 것이 없으므로 제외한 항목으로도 알리지 않는다.
		if (name.isIgnored()) continue;
		const files: FileName[] = [];
		for (const rawFile of raw.files) {
			const file = FileName.parse(rawFile);
			if (file instanceof InvalidName) {
				skipped.push({ root, path: raw.name + '/' + displayName(rawFile), reason: '파일 이름을 읽을 수 없다.' });
			} else files.push(file);
		}
		folders.push(new SceneFolder(name, dir, files));
	}
	return folders;
};

export function parseListing(raw: RawListing, skipped: SkippedJson[] = []): RootListing {
	return new RootListing(readFolders('hub', raw.hub, skipped), readFolders('content', raw.content, skipped));
}

const skipReason = (reason: SkippedFolder): string => {
	if (reason instanceof InvalidFolderId) return '폴더 이름이 장면 id 형식과 맞지 않는다.';
	if (reason instanceof MissingDefinition) return 'scene.ts가 없다.';
	if (reason instanceof MissingEntry) return 'Scene.svelte 또는 mount.ts가 없다.';
	const unreachable: never = reason;
	return unreachable;
};

const rootName = (root: SceneEntry['root']): 'hub' | 'content' => {
	if (root instanceof HubRoot) return 'hub';
	if (root instanceof ContentRoot) return 'content';
	const unreachable: never = root;
	return unreachable;
};

const entryName = (entry: SceneEntry['entry']): 'svelte' | 'module' => {
	if (entry instanceof SvelteEntry) return 'svelte';
	if (entry instanceof ModuleEntry) return 'module';
	const unreachable: never = entry;
	return unreachable;
};

const previewPath = (preview: SceneEntry['preview']): string | null => {
	if (preview instanceof PreviewFile) return preview.path.text;
	if (preview instanceof NoPreview) return null;
	const unreachable: never = preview;
	return unreachable;
};

const sceneJson = (scene: SceneEntry): SceneListJson['scenes'][number] => ({
	id: scene.id.text,
	root: rootName(scene.root),
	dir: scene.dir.text,
	entry: entryName(scene.entry),
	preview: previewPath(scene.preview)
});

const rejectionText = (rejection: Rejection): string => {
	if (rejection instanceof DuplicateSceneId) {
		return `장면 id 가 두 곳에 있다: ${rejection.id.text}\n  ${rejection.first.text}\n  ${rejection.second.text}`;
	}
	if (rejection instanceof AmbiguousEntry) {
		return `Scene.svelte 와 mount.ts 가 함께 있다. 하나만 둔다: ${rejection.id.text}\n  ${rejection.dir.text}`;
	}
	const unreachable: never = rejection;
	return unreachable;
};

// ---------- 장면 화면 ----------

/** 빌드 거절 하나. 경로는 서버가 내용 뿌리 기준으로 바꿔 보낸다 */
export type ScreenErrorJson = { rule: string; scene: string | null; message: string };
/** 빌드 한 번의 결과(SSE 의 build 이벤트) */
export type ScreenBuildJson = ({ ok: true; generation: string } | { ok: false; errors: ScreenErrorJson[] }) & { skipped?: SkippedJson[] };
/** 세대 안의 장면 하나. js·css 는 /g/<세대 id>/ 아래 주소다 */
export type ScreenSceneJson = {
	id: string;
	name: string;
	variantOf: string | null;
	/** 허브에 든 기본 장면. 아니면 내용 리포의 장면이다 */
	base: boolean;
	beats: number[] | null;
	/** 멈춤점 하나를 지나는 데 걸리는 시간(ms) */
	beatDur: number;
	js: string;
	css: string[];
	preview: unknown;
	previewError: string | null;
	comparison: null | { ok: true } | { ok: false; reason: string };
};
/** 세대의 테마. 열쇠는 테마 id 이고 css·fonts 는 /g/<세대 id>/ 아래 주소다 */
export type ScreenThemesJson = Record<string, { css: string; fonts: string[] }>;
/**
 * 장면 화면이 그리는 세대. 마지막으로 성공한 세대와 마지막 빌드 시도의 결과다.
 * playerFiles 는 플레이어 문서가 싣는 js·css 의 세대 안 이름이다(다시 띄우기 판정이 견준다). themes 에서 기본 테마를 골라 장면에 건다
 */
export type SceneScreenJson = {
	generation: { id: string; player: string; playerFiles: string[]; scenes: ScreenSceneJson[]; themes: ScreenThemesJson } | null;
	lastBuild: ScreenBuildJson | null;
};

const ErrorShape = v.object({ rule: v.string(), scene: v.nullable(v.string()), message: v.string() });
const skipped = v.exactOptional(v.array(v.object({ root: v.picklist(['hub', 'content']), path: v.string(), reason: v.string() })));
const BuildShape = v.variant('ok', [
	v.object({ skipped, ok: v.literal(true), generation: v.string() }),
	v.object({ skipped, ok: v.literal(false), errors: v.array(ErrorShape) })
]);

/** SSE 의 build 이벤트 글. 꼴이 맞지 않으면 null 이다 */
export function readBuildEvent(text: string): ScreenBuildJson | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	const result = v.safeParse(BuildShape, data);
	return result.success ? result.output : null;
}

/** 화면에 적을 거절. 성공이거나 결과가 없으면 비어 있다 */
export function buildErrors(build: ScreenBuildJson | null): ScreenErrorJson[] {
	return build === null || build.ok ? [] : build.errors;
}

/** 고른 장면을 담는 보기 상태(주소의 ? 뒤)의 이름 */
export const SCENE_VIEW = 'scene';

/**
 * 장면 화면이 받는 보기 상태(주소의 ? 뒤). 읽기는 반응형이라 화면이 읽으면 주소가 바뀔 때 다시 그린다.
 * 바꿀 때 shallow 를 켜면 load 를 다시 돌리지 않는다. 배선이 지어 넘긴다
 */
export type SceneView = {
	get(name: string): string | null;
	set(name: string, value: string | null, o?: { shallow?: boolean }): Promise<void>;
};

/** 고른 장면. 주소의 scene 이 없거나 목록에 없는 id 면 첫 장면이고, 장면이 없으면 null 이다 */
export function chosenScene(scenes: readonly ScreenSceneJson[], wanted: string | null): ScreenSceneJson | null {
	return scenes.find((scene) => scene.id === wanted) ?? scenes[0] ?? null;
}

/**
 * 장면 화면이 그리는 세대. 장면 목록의 세대와 틀이 아는 세대가 같을 때만 그 세대다. 다르면 틀의 테마 오류와 명령 팔레트가 목록과
 * 다른 세대의 것이라 어느 세대도 그리는 것이 아니다(null)
 */
export function renderedGeneration(list: string | null, shell: string | null): string | null {
	return list === shell ? list : null;
}

export type PlayerReplyJson =
	| { type: 'theme-unavailable'; seq: number; theme: string }
	| { type: 'font-unavailable'; seq: number; theme: string; fonts: string[] }
	| { type: 'updated'; seq: number; scene: string; revision: number }
	| { type: 'update-failed'; seq: number; scene: string; revision: number; message: string }
	| { type: 'mounted'; seq: number; scene: string }
	| { type: 'failed'; seq: number; scene: string; message: string };

const seq = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const revision = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const ReplyShape = v.variant('type', [
	v.object({ type: v.literal('theme-unavailable'), seq, theme: v.string() }),
	v.object({ type: v.literal('font-unavailable'), seq, theme: v.string(), fonts: v.array(v.string()) }),
	v.object({ type: v.literal('updated'), seq, scene: v.string(), revision }),
	v.object({ type: v.literal('update-failed'), seq, scene: v.string(), revision, message: v.string() }),
	v.object({ type: v.literal('mounted'), seq, scene: v.string() }),
	v.object({ type: v.literal('failed'), seq, scene: v.string(), message: v.string() })
]);

/** 플레이어의 답. 꼴이 맞지 않으면 null 이다 */
export function readPlayerReply(data: unknown): PlayerReplyJson | null {
	const result = v.safeParse(ReplyShape, data);
	return result.success ? result.output : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const PREVIEW_CANVAS = { width: 1280, height: 720 } as const;
const PREVIEW_SEED = 0;
/** 미리보기를 그릴 테마의 id 와 논리 캔버스 */
export type PreviewLookJson = { theme: string; canvas: { readonly width: 1280; readonly height: 720 | 800 } };

/**
 * 플레이어에 보내는 load. props 는 preview.json 이 객체이면 그대로, 없거나 객체가 아니면(배열, 수, 글, null) 빈 객체다.
 * beats 에는 비교 기준이 된 장면의 기본 멈춤점을 보낸다. 멈춤점이 없으면 빈 배열, 메타를 모르는 호출은 생략한다.
 * 장면 화면은 편집하는 자리이므로 mode 는 edit, 장면은 다 들어온 상태(active)로 그린다.
 * 고른 테마(look.theme, 고르지 않았으면 기본 테마)가 세대에 있으면 실어(theme) 플레이어가 그 테마로 그리게 하고, 없으면 theme 칸 없이
 * 보낸다(테마 없이 그린다).
 */
export function loadMessage(
	seq: number, scene: Pick<ScreenSceneJson, 'id' | 'js' | 'css' | 'preview'> & Partial<Pick<ScreenSceneJson, 'beats'>>,
	themes: ScreenThemesJson, progress = 0, look: PreviewLookJson = { theme: DEFAULT_THEME, canvas: PREVIEW_CANVAS }
) {
	const message = {
		type: 'load',
		seq,
		...(scene.beats === undefined ? {} : { beats: scene.beats ?? [] }),
		scene: { id: scene.id, js: scene.js, css: scene.css },
		input: {
			progress,
			time: 0,
			props: isRecord(scene.preview) ? scene.preview : {},
			phase: 'active',
			mode: 'edit',
			seed: PREVIEW_SEED,
			canvas: look.canvas
		}
	} as const;
	const theme = Object.hasOwn(themes, look.theme) ? themes[look.theme] : undefined;
	return theme === undefined ? message : { ...message, theme: { id: look.theme, css: theme.css, fonts: theme.fonts } };
}

/** 장면 화면이 보내는 load 의 꼴(받는 쪽 stage 의 LoadMessageJson 과 계약 시험이 견준다) */
export type LoadMessageJson = ReturnType<typeof loadMessage>;

/**
 * 이미 올린 장면의 진행도를 바꾼다. seq 는 그대로 두고 마지막으로 보낸 입력과 답을 revision 으로 맞춘다.
 */
export function progressMessage(seq: number, scene: string, revision: number, progress: number) {
	return { type: 'progress', seq, scene, revision, progress } as const;
}

/** 갱신 요청의 양쪽 정의를 계약 시험이 견준다. */
export type ProgressMessageJson = ReturnType<typeof progressMessage>;

/** 훑은 결과를 목록 JSON 으로, 거절이면 모든 거절을 글로 돌려준다. */
export function toScanResult(raw: RawListing, skipped: SkippedJson[] = []): ScanResult {
	const result = collect(parseListing(raw, skipped));
	for (const folder of result.skipped) {
		skipped.push({ root: rootName(folder.root), path: folder.name.value, reason: skipReason(folder) });
	}
	if (result instanceof Catalog) return { ok: true, skipped, list: { scenes: result.scenes.map(sceneJson) } };
	if (result instanceof CatalogRejected) return { ok: false, skipped, errors: result.rejections.map((item) => ({ scene: item.id.text, message: rejectionText(item) })) };
	const unreachable: never = result;
	return unreachable;
}

/** 선택한 무대와 같은 props·씨앗·캔버스를 쓰며 등장 번호를 풀도록 기본 멈춤점도 담는다. */
export function previewDeck(id: string, version: number, preview: JsonValue, beats?: readonly number[] | null) {
	return {
		v: 1, id: 'preview', title: id, theme: DEFAULT_THEME,
		canvas: { w: PREVIEW_CANVAS.width, h: PREVIEW_CANVAS.height },
		segments: [{
			id: 'preview', scene: id, sceneVersion: version, seed: PREVIEW_SEED,
			props: isRecord(preview) ? preview : {}, beats: (beats ?? []).map((at) => ({ at }))
		}]
	};
}
