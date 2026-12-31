// 경계. 빌더의 요청과 답을 JSON 한 줄로 읽고 쓰며, 거절을 JSON 의 rule 글자로 바꾼다.
import * as v from 'valibot';
import {
	AsyncCss,
	Built,
	BuildRejected,
	CatalogInvalid,
	CompileFailed,
	ContentDeclaresHubPackage,
	DuplicateThemeId,
	ForbiddenApi,
	HubInternalImport,
	ImportOutsideSceneRoot,
	InstallFailed,
	InstallNetworkFailure,
	MachineFailure,
	SceneMetaProcessFailure,
	SceneMetaTimeout,
	SceneDefinitionInvalid,
	SceneIdMismatch,
	ThemeOutsideRoot,
	type BuildOutcome,
	type Rejection
} from './build.model.ts';
import { GenerationId, InvalidGenerationId, type DrawingSignaturesJson, type JsonValue, type ManifestJson, type ThemeErrorJson } from './generation.values.ts';
import { withoutPins, pinOf, type PinsJson } from './pinned-scene.values.ts';
import {
	SceneCssFontForeign,
	SceneCssFontUnresolved,
	SceneCssGlobalKeyframes,
	SceneCssGlobalOutside,
	SceneCssKeyframesForeign,
	SceneCssKeyframesIndirect,
	SceneCssAtRule,
	SceneCssMarkupStyle,
	SceneCssPropertyForeign,
	SceneCssSelectorOutside,
	SceneCssStyleInScript,
	SceneCssSystemFont,
	SceneCssUnreadable,
	SceneCssVarUnknown,
	SceneFontFace,
	SceneRelativeUnit,
	type SceneCssProblem
} from './scene-css.model.ts';

// ---------- 꼴 ----------

export type BuildErrorJson = { rule: string; scene: string | null; message: string };
/**
 * 다 만든 세대. themeErrors 는 그 세대를 만들 때 테마 정적 검사에 걸린 것이다. 걸린 테마는 manifest 의 themes 에 없다.
 * 세대 목록(manifest.json)에는 싣지 않고 빌드할 때마다 원본에서 다시 센다
 */
export type BuiltGenerationJson = {
	dir: string; manifest: ManifestJson; themeErrors: ThemeErrorJson[];
	/** 감시가 이 세대의 플레이어와 장면에 붙인 이름(pictureCodes). 썸네일의 서명만 쓴다. 없으면 목록의 서명을 쓴다 */
	codes?: DrawingSignaturesJson;
};
export type SkippedJson = { root: 'hub' | 'content'; path: string; reason: string };
type ScanNotes = { skipped?: SkippedJson[] };
/** 빌더와 허브 사이에서만 쓰는 원본 상태. manifest와 브라우저 알림에는 싣지 않는다. */
export type SourcePinJson = [base: 'hub-src' | 'content', path: string, stamp: string, digest?: string];
/** 검사한 글꼴의 실제 폴더와 이곳의 고지를 함께 내보내는 테마. */
export type FontNoticeFolderJson = [base: 'hub-src' | 'content', folder: string, theme: string];
type FailedBuild = { ok: false; errors: BuildErrorJson[]; interrupted?: 'timeout' | 'process' | 'resources' | 'network' };
/** drawing 은 방금 묶은 세대에만 있다. 캐시에서 찾은 세대는 묶기 전의 모듈을 모른다. */
export type BuildJson = (({ ok: true; sourcePins?: SourcePinJson[]; fontNoticeFolders?: FontNoticeFolderJson[]; drawing?: DrawingSignaturesJson } & BuiltGenerationJson) | FailedBuild) & ScanNotes;
/** pins 는 커밋에 묶은 장면의 목록이다. 주지 않으면 빌더가 contentRoot 의 덱과 라이브러리에서 읽는다 */
export type BuildRequestJson = { hubRoot: string; contentRoot: string; cacheDir: string; isolatedInstall?: boolean; pins?: PinsJson };

/**
 * 장면 메타의 칸. 꼴의 정본은 scene-kit 의 meta.ts 다. 이 슬라이스는 scene-kit 을 import하지 않으므로 같은 꼴을
 * 여기 다시 적고, 계약 시험(tests/contract/scene-meta.test.ts)이 둘이 같은지 본다.
 * 글의 emphasis를 제외하면 적지 않은 열쇠는 null·false·[] 로 채워져 있다.
 */
export type FieldJson =
	| { kind: 'text'; label: string; description: string | null; emphasis?: true }
	| { kind: 'media'; label: string; description: string | null; pixels: boolean }
	| { kind: 'list'; description: string | null; item: FieldJson }
	| { kind: 'beat'; label: string; description: string | null }
	| { kind: 'variant'; label: string; description: string | null; tag: string; cases: Record<string, Record<string, FieldJson>> }
	| {
		kind: 'number'; label: string; description: string | null; unit: string | null;
		min: number | null; max: number | null; step: number | null;
	}
	| { kind: 'boolean'; label: string; description: string | null }
	| { kind: 'color'; label: string; description: string | null; options: string[] }
	| { kind: 'select'; label: string; description: string | null; options: string[] };

/** 장면 메타. 세대 목록의 scenes[<id>].meta 에 실린다. fields 의 열쇠 차례는 선언한 차례다 */
export type SceneMetaJson = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	fields: Record<string, FieldJson>;
	anchors: string[];
	beats: number[] | null;
	beatDur: number;
	continuable: boolean;
	variantOf: string | null;
};

/** 한 세대의 장면 메타 전부. id 순이다 */
export type SceneMetaListJson = { scenes: SceneMetaJson[] };

// 경로는 절대 경로만 받는다. 빌더 프로세스의 작업 폴더에 기대지 않는다
const AbsolutePath = v.pipe(v.string(), v.regex(/^(?:[A-Za-z]:)?[/\\]/));

const RequestShape = v.object({
	hubRoot: AbsolutePath, contentRoot: AbsolutePath, cacheDir: AbsolutePath, isolatedInstall: v.exactOptional(v.boolean()),
	pins: v.exactOptional(v.object({ repository: AbsolutePath, written: v.array(v.string()), kept: v.array(v.string()) }))
});

const ErrorShape = v.object({ rule: v.string(), scene: v.nullable(v.string()), message: v.string() });

// 장면·테마 id 를 열쇠로 둔 표. valibot 의 record 는 constructor·prototype·__proto__ 열쇠를 버리므로,
// 표는 객체인지만 보고 항목은 readTable 이 하나씩 읽는다
const TableShape = v.custom<Record<string, unknown>>(
	(input) => typeof input === 'object' && input !== null && !Array.isArray(input)
);
const SceneFilesShape = v.object({ js: v.string(), css: v.array(v.string()), preview: v.unknown(), meta: v.unknown() });

// ---------- 장면 메타 ----------

const NonEmpty = v.pipe(v.string(), v.minLength(1));
const Finite = v.pipe(v.number(), v.finite());
const distinct = (list: string[]): boolean => new Set(list).size === list.length;
// 고를 수 있는 값. 하나 이상이고 겹치지 않는다
const OptionsShape = v.pipe(v.array(NonEmpty), v.minLength(1), v.check(distinct));

// 열쇠는 적힌 것만 받는다(strictObject). 모르는 열쇠가 있으면 만든 쪽과 읽는 쪽의 판이 어긋난 것이다
// record 는 constructor·prototype 열쇠를 잃을 수 있다. 표의 제 열쇠를 그대로 읽고 안쪽 선언도 엄격하게 본다.
const Cases = v.custom<Record<string, Record<string, FieldJson>>>((raw) =>
	v.is(TableShape, raw) && Object.keys(raw).length > 0 &&
	Object.entries(raw).every(([key, fields]) =>
		key !== '' && key !== '__proto__' && v.is(TableShape, fields) &&
		Object.entries(fields).every(([name, field]) => name !== '__proto__' && v.is(FieldShape, field))
	)
);

// 적지 않은 설명과 단위는 null 이다
const Words = v.nullable(NonEmpty);

const FieldShape: v.GenericSchema<FieldJson> = v.variant('kind', [
	v.strictObject({ kind: v.literal('text'), label: NonEmpty, description: Words, emphasis: v.exactOptional(v.literal(true)) }),
	v.strictObject({ kind: v.literal('media'), label: NonEmpty, description: Words, pixels: v.boolean() }),
	v.strictObject({ kind: v.literal('list'), description: Words, item: v.lazy(() => FieldShape) }),
	v.strictObject({ kind: v.literal('beat'), label: NonEmpty, description: Words }),
	v.strictObject({ kind: v.literal('boolean'), label: NonEmpty, description: Words }),
	v.pipe(
		v.strictObject({ kind: v.literal('variant'), label: NonEmpty, description: Words, tag: NonEmpty, cases: Cases }),
		v.check(({ tag, cases }) => tag !== '__proto__' && Object.values(cases).every((fields) => !Object.hasOwn(fields, tag)))
	),
	v.pipe(
		v.strictObject({
			kind: v.literal('number'),
			label: NonEmpty,
			description: Words,
			unit: Words,
			min: v.nullable(Finite),
			max: v.nullable(Finite),
			step: v.nullable(v.pipe(Finite, v.gtValue(0)))
		}),
		v.check((field) => field.min === null || field.max === null || field.min <= field.max)
	),
	v.strictObject({ kind: v.literal('color'), label: NonEmpty, description: Words, options: OptionsShape }),
	v.strictObject({ kind: v.literal('select'), label: NonEmpty, description: Words, options: OptionsShape })
]);

// 0 초과 1 이하로 늘고, 비지 않았으면 1 로 끝난다
const beatsOk = (beats: number[]): boolean =>
	beats.every((beat, i) => beat > (beats[i - 1] ?? 0) && beat <= 1) && (beats.length === 0 || beats[beats.length - 1] === 1);

const SceneMetaShape = v.strictObject({
	id: NonEmpty,
	// 판과 beatDur 의 범위는 scene-kit 의 defineScene 과 같다(덱과 장면 메타를 읽는 쪽이 받는 범위)
	version: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
	name: NonEmpty,
	kind: v.picklist(['continuous', 'slide']),
	fields: TableShape,
	anchors: v.pipe(v.array(NonEmpty), v.check(distinct)),
	beats: v.nullable(v.pipe(v.array(Finite), v.check(beatsOk))),
	beatDur: v.pipe(Finite, v.gtValue(0), v.maxValue(Number.MAX_SAFE_INTEGER)),
	continuable: v.boolean(),
	variantOf: v.nullable(NonEmpty)
});

const fieldJson = (raw: unknown): FieldJson | null => {
	const result = v.safeParse(FieldShape, raw);
	return result.success ? result.output : null;
};

/** 장면 메타 하나. 빌더가 scene.ts 를 평가해 얻은 값과 세대 목록의 meta 를 이것으로 읽는다. 꼴이 맞지 않으면 null. */
export function readSceneMetaJson(data: unknown): SceneMetaJson | null {
	const result = v.safeParse(SceneMetaShape, data);
	if (!result.success) return null;
	const fields = readTable(result.output.fields, fieldJson);
	return fields === null ? null : { ...result.output, fields };
}
// fonts 가 없는 옛 꼴(글꼴 파일을 싣기 전의 판)은 읽지 않는다. 캐시에 남은 그 세대는 빌더가 다시 만든다
const ThemeFilesShape = v.object({ css: v.string(), fonts: v.array(v.string()) });

const digest = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/));
const signatures = v.array(v.tuple([v.string(), digest]));
const ManifestShape = v.object({
	sceneInputs: v.optional(v.array(v.tuple([digest, v.array(v.string())]))),
	sceneRootGlobs: v.optional(v.object({ 'hub-src': v.array(v.string()), content: v.array(v.string()) })),
	signatures: v.optional(v.object({ player: digest, bake: digest, scenes: signatures, themes: signatures })),
	id: v.string(),
	player: v.object({ html: v.string(), js: v.string(), css: v.array(v.string()) }),
	scenes: TableShape,
	themes: TableShape,
	pins: v.optional(v.array(v.string())),
	failedPins: v.optional(v.array(v.object({ name: v.string(), message: v.string(), against: v.exactOptional(v.string()) }))),
	samePins: v.optional(v.array(v.string()))
});

const ThemeErrorShape = v.object({ theme: v.string(), rule: v.string(), message: v.string() });

const skipped = v.exactOptional(v.array(v.object({ root: v.picklist(['hub', 'content']), path: v.string(), reason: v.string() })));
const sourcePin = [v.picklist(['hub-src', 'content']), v.string(), v.string()] as const;
const BuildShape = v.variant('ok', [
	v.object({
		skipped, ok: v.literal(true), dir: v.string(), manifest: ManifestShape, themeErrors: v.array(ThemeErrorShape),
		sourcePins: v.exactOptional(v.array(v.union([v.strictTuple([...sourcePin, digest]), v.strictTuple(sourcePin)]))),
		drawing: v.exactOptional(v.object({ player: digest, scenes: signatures })),
		fontNoticeFolders: v.optional(v.array(v.tuple([v.picklist(['hub-src', 'content']), v.string(), v.string()])))
	}),
	v.object({
		skipped, ok: v.literal(false), errors: v.array(ErrorShape), interrupted: v.exactOptional(v.picklist(['timeout', 'process', 'resources', 'network']))
	})
]);

/** 빌더 요청. 꼴이 맞지 않으면 null. */
export function readBuildRequest(data: unknown): BuildRequestJson | null {
	const result = v.safeParse(RequestShape, data);
	return result.success ? result.output : null;
}

/**
 * id 를 열쇠로 둔 표를 항목마다 읽어 프로토타입 없는 표로 다시 만든다. 열쇠는 그 표 자기 것만 보고(Object.entries),
 * id 꼴에 맞는 열쇠는 객체의 이름(constructor, __proto__ 등)과 겹쳐도 그대로 둔다. 항목 하나라도 읽지 못하면 null.
 * 표를 찾아 읽는 쪽도 자기 열쇠만 본다(Object.hasOwn).
 */
const readTable = <T>(raw: Record<string, unknown>, read: (entry: unknown) => T | null): Record<string, T> | null => {
	const entries: [string, T][] = [];
	for (const [key, value] of Object.entries(raw)) {
		const entry = read(value);
		if (entry === null) return null;
		entries.push([key, entry]);
	}
	// fromEntries 는 __proto__ 열쇠도 자기 칸으로 만든다. 그 뒤 프로토타입을 떼어 물려받은 이름이 보이지 않게 한다
	const table = Object.fromEntries(entries);
	Object.setPrototypeOf(table, null);
	return table;
};

// preview 는 unknown 이라 valibot 이 선택 칸으로 추론한다. 목록의 꼴에서는 늘 있는 칸이다
const sceneFiles = (raw: unknown): ManifestJson['scenes'][string] | null => {
	const result = v.safeParse(SceneFilesShape, raw);
	if (!result.success) return null;
	const meta = readSceneMetaJson(result.output.meta);
	if (meta === null) return null;
	return { js: result.output.js, css: result.output.css, preview: result.output.preview ?? null, meta };
};

const themeFiles = (raw: unknown): ManifestJson['themes'][string] | null => {
	const result = v.safeParse(ThemeFilesShape, raw);
	return result.success ? { css: result.output.css, fonts: result.output.fonts } : null;
};

const manifestOf = (out: v.InferOutput<typeof ManifestShape>): ManifestJson | null => {
	const scenes = readTable(out.scenes, sceneFiles);
	const themes = readTable(out.themes, themeFiles);
	if (scenes === null || themes === null) return null;
	// 메타의 id 는 그 장면의 열쇠와 같다
	if (Object.entries(scenes).some(([id, files]) => files.meta['id'] !== id)) return null;
	return {
		id: out.id, player: out.player, scenes, themes,
		...(out.signatures && { signatures: out.signatures }),
		...(out.sceneInputs && { sceneInputs: out.sceneInputs }),
		...(out.sceneRootGlobs && { sceneRootGlobs: out.sceneRootGlobs }),
		...(out.pins && { pins: out.pins }),
		...(out.failedPins && { failedPins: out.failedPins }),
		...(out.samePins && { samePins: out.samePins })
	};
};

/** 세대 폴더의 manifest.json. 꼴이 맞지 않으면 null. */
export function readManifestJson(data: unknown): ManifestJson | null {
	const result = v.safeParse(ManifestShape, data);
	return result.success ? manifestOf(result.output) : null;
}

/** 빌더 프로세스가 쓴 답. 꼴이 맞지 않으면 null. */
export function readBuildJson(data: unknown): BuildJson | null {
	const result = v.safeParse(BuildShape, data);
	if (!result.success) return null;
	const out = result.output;
	if (!out.ok) return out;
	const manifest = manifestOf(out.manifest);
	return manifest === null ? null : { ...out, manifest };
}

// ---------- 거절을 JSON 으로 ----------

/** 금지 API 의 갈래마다 고칠 길이 다르다. api 는 scene-source.server.ts 의 검사가 적은 이름이다 */
const forbiddenMessage = (api: string, file: string): string => {
	if (api === 'import.meta.url' || api === 'new Worker' || api === 'new SharedWorker' || api.startsWith('?')) {
		return `${file}에서 ${api} 사용을 금지한다. 자산은 import로 불러오고 매체는 configureMedia로 받는다.`;
	}
	if (api === 'import()') {
		return `${file}에서 문자열이 아닌 이름으로 import() 를 부른다. 불러올 모듈을 문자열이나 템플릿 글로 적는다.`;
	}
	if (api === 'Reflect.get' || api.endsWith('[…]')) {
		return (
			`${file}에서 ${api} 를 쓴다. 전역 객체나 시계·난수 객체(Math 등)를 계산한 이름으로 읽으면 금지 API 검사가 무엇을 읽는지 볼 수 없다. ` +
			'Math.sin 처럼 이름을 그대로 적거나, 고를 함수를 객체에 담아 그 객체에서 꺼낸다. self 라는 지역 이름은 다른 이름으로 바꾼다.'
		);
	}
	if (api === 'eval' || api === 'Function') {
		return `${file}에서 ${api} 를 쓴다. 글을 코드로 돌리면 금지 API 검사가 볼 수 없다. 코드를 그대로 적는다.`;
	}
	if (api === 'svelte/transition' || api === 'svelte/animate' || /^(?:transition|in|out|animate):/.test(api)) {
		return (
			`${file}에서 ${api} 를 쓴다. Svelte 의 움직임 지시자는 엔진이 기준 시각에 맞추지 못해 건너뛰거나 되돌아간 화면이 달라진다. ` +
			'등장은 progress 로, 계속 도는 움직임은 CSS @keyframes 로 쓴다.'
		);
	}
	return `장면이 쓰지 않는 시계·난수 API 를 쓴다(${file}): ${api}. 시각은 time 과 progress 로, 난수는 seed 로, 한 프레임 기다리기는 nextFrame() 으로 한다`;
};

/** 빌드 거절을 규칙과 장면 이름, 작성자가 고칠 수 있는 안내로 바꾼다. 거절이 가리키는 경로는 locationText 로 싣는다. */
const errorJson = (rejection: Rejection, scope: PathScopeJson): BuildErrorJson => {
	if (rejection instanceof ImportOutsideSceneRoot) {
		return {
			rule: 'import-outside-scene-root',
			scene: rejection.scene.text || null,
			message: `장면 뿌리 밖의 파일을 import한다: ${locationText(rejection.importPath.text, scope)}`
		};
	}
	if (rejection instanceof HubInternalImport) {
		return {
			rule: 'hub-internal-import',
			scene: rejection.scene.text || null,
			message: `허브 내부 모듈을 import한다. @presentation-hub/scene-kit 을 쓴다: ${locationText(rejection.importPath.text, scope)}`
		};
	}
	if (rejection instanceof ForbiddenApi) {
		const api = rejection.api.text;
		const file = locationText(rejection.file.text, scope);
		return { rule: 'forbidden-api', scene: rejection.scene.text || null, message: forbiddenMessage(api, file) };
	}
	if (rejection instanceof ContentDeclaresHubPackage) {
		return {
			rule: 'content-declares-hub-package',
			scene: null,
			message: `내용 package.json 이 허브가 주는 패키지를 적었다. 지운다: ${rejection.packageName.text}`
		};
	}
	if (rejection instanceof SceneIdMismatch) {
		return {
			rule: 'scene-id-mismatch',
			scene: rejection.scene.text,
			message: `scene.ts 의 id 가 폴더 이름과 다르거나 읽을 수 없다: ${rejection.scene.text}`
		};
	}
	if (rejection instanceof SceneDefinitionInvalid) {
		return {
			rule: 'scene-definition',
			scene: rejection.scene.text,
			message: `scene.ts 의 선언을 읽지 못했다. ${rejection.detail.text}`
		};
	}
	if (rejection instanceof DuplicateThemeId) {
		return {
			rule: 'duplicate-theme-id',
			scene: null,
			message: `테마 id 가 허브와 내용 두 곳에 있다: ${rejection.theme.text}`
		};
	}
	if (rejection instanceof ThemeOutsideRoot) {
		return {
			rule: 'theme-outside-root',
			scene: null,
			message: `${rejection.theme.text} 테마의 링크가 같은 테마 뿌리 안의 파일이나 폴더를 가리키는지 확인한다.`
		};
	}
	if (rejection instanceof AsyncCss) {
		return {
			rule: 'async-css',
			scene: rejection.scene.text,
			message: '동적으로 불러오는 청크에 CSS 가 있다. 장면에서 스타일을 정적으로 import한다.'
		};
	}
	if (rejection instanceof InstallFailed) {
		return { rule: 'install-failed', scene: null, message: rejection.detail.text };
	}
	if (rejection instanceof MachineFailure) return { rule: 'compile-failed', scene: null, message: rejection.detail.text };
	if (rejection instanceof CompileFailed) {
		return { rule: 'compile-failed', scene: rejection.scene?.text ?? null, message: rejection.detail.text };
	}
	if (rejection instanceof CatalogInvalid) {
		return { rule: 'catalog-invalid', scene: rejection.scene?.text ?? null, message: rejection.detail.text };
	}
	return sceneCssJson(rejection, scope);
};

/** 장면 CSS 검사(scene-css.decide.ts)의 문제. 자리는 파일과 그 파일의 줄이다 */
const sceneCssJson = (problem: SceneCssProblem, scope: PathScopeJson): BuildErrorJson => {
	const at = `${locationText(problem.file.text, scope)}:${problem.line.number}`;
	const scene = problem.scene.text;
	if (problem instanceof SceneCssUnreadable) {
		return { rule: 'compile-failed', scene, message: `${at} 의 CSS 를 읽지 못했다. ${problem.detail.text}` };
	}
	if (problem instanceof SceneCssVarUnknown) {
		return {
			rule: 'scene-css-var',
			scene,
			message:
				`${at} 의 ${problem.property.text} 가 var(${problem.name.text}) 를 부른다. 테마 값은 계약 이름(THEME_CONTRACT, THEME_CONTRACT_DEFAULTS)으로 부르고, ` +
				'장면만의 값은 그 장면에서 --scene-* 로 선언해 부른다.'
		};
	}
	if (problem instanceof SceneCssFontForeign) {
		return {
			rule: 'scene-css-font',
			scene,
			message:
				`${at} 의 ${problem.property.text} 에 테마가 싣지 않는 글꼴 ${problem.family.text} 가 있다. ` +
				'글꼴은 var(--font-sans) 같은 테마의 글꼴 변수나 sans-serif 같은 일반 가족으로 적는다.'
		};
	}
	if (problem instanceof SceneCssSystemFont) {
		return {
			rule: 'scene-css-font',
			scene,
			message: `${at} 의 font 가 운영체제의 글꼴(${problem.keyword.text})을 쓴다. 테마의 글꼴 변수와 크기를 적는다.`
		};
	}
	if (problem instanceof SceneCssFontUnresolved) {
		return {
			rule: 'scene-css-font',
			scene,
			message:
				`${at} 의 ${problem.property.text}: ${problem.value.text} 에서 글꼴 가족을 확정하지 못했다. ` +
				'가족을 값에 바로 적거나, 그 장면의 CSS 에서 값을 선언한 --scene-* 로 적는다.'
		};
	}
	if (problem instanceof SceneCssKeyframesForeign) {
		return {
			rule: 'scene-css-keyframes',
			scene,
			message:
				`${at} 의 ${problem.property.text} 가 이 파일에 없는 @keyframes ${problem.name.text} 를 부른다. ` +
				'움직임은 그것을 쓰는 파일에 @keyframes 로 선언한다.'
		};
	}
	if (problem instanceof SceneCssKeyframesIndirect) {
		return {
			rule: 'scene-css-keyframes',
			scene,
			message: `${at} 의 ${problem.property.text}: ${problem.value.text} 가 움직임 이름을 var() 로 넘긴다. 이름은 값에 바로 적는다.`
		};
	}
	if (problem instanceof SceneCssGlobalOutside) {
		return {
			rule: 'scene-css-global',
			scene,
			message:
				`${at} 의 선택자가 장면 밖의 요소를 고를 수 있다(Svelte 가 낸 선택자: ${problem.selector.text}). ` +
				'선택자는 장면의 요소(클래스)에서 시작하고, :global 은 장면의 요소 아래에서만 쓴다(.root :global(.x)). ' +
				':root·:host 에 적던 것은 장면 뿌리 요소에 적는다.'
		};
	}
	if (problem instanceof SceneCssSelectorOutside) {
		return {
			rule: 'scene-css-global',
			scene,
			message:
				`${at} 의 선택자 ${problem.selector.text} 가 장면 밖의 요소를 고를 수 있다. ` +
				'선택자는 장면의 요소(클래스)에서 시작하고, :root·:host 에 적던 것은 장면 뿌리 요소에 적는다.'
		};
	}
	if (problem instanceof SceneCssPropertyForeign) {
		return {
			rule: 'scene-css-var',
			scene,
			message:
				`${at} 의 @property 가 ${problem.name.text} 를 등록한다. 등록은 문서 전체에 걸려 테마 값의 상속과 초깃값을 바꾼다. ` +
				'장면은 제 값만 --scene-* 이름으로 등록한다.'
		};
	}
	if (problem instanceof SceneCssAtRule) {
		return {
			rule: 'scene-css-global',
			scene,
			message: `${at} 의 @${problem.name.text} 는 장면 밖 문서 전체에 닿는다. 장면 CSS 에서는 쓰지 않는다.`
		};
	}
	if (problem instanceof SceneCssMarkupStyle) {
		return {
			rule: 'scene-css-global',
			scene,
			message:
				`${at} 에 마크업 안의 스타일 요소(<style>, this 가 style 인 <svelte:element>, <style> 을 담은 {@html})가 있다. ` +
				'Svelte 는 여기에 범위를 붙이지 않는다. 스타일은 파일 맨 위의 <style> 하나에 둔다.'
		};
	}
	if (problem instanceof SceneCssStyleInScript) {
		return {
			rule: 'scene-css-global',
			scene,
			message:
				`${at} 의 <svelte:options> 가 css 나 customElement 로 이 장면의 스타일을 스크립트에 실어, 스타일이 범위 검사 없이 문서에 붙는다. ` +
				'그 옵션을 지운다.'
		};
	}
	if (problem instanceof SceneCssGlobalKeyframes) {
		return {
			rule: 'scene-css-global',
			scene,
			message:
				`${at} 의 @keyframes ${problem.name.text} 는 문서 전체의 이름이 된다. 이름의 -global- 앞머리를 지우고, ` +
				':global { … } 블록 안에 둔 @keyframes 는 블록 밖으로 옮겨 그 컴포넌트의 이름으로 둔다.'
		};
	}
	if (problem instanceof SceneFontFace) {
		return {
			rule: 'scene-font-face',
			scene,
			message: `${at} 에 @font-face 가 있다. 글꼴은 테마가 싣는다. 장면은 테마의 글꼴 변수를 쓴다.`
		};
	}
	if (problem instanceof SceneRelativeUnit) {
		return {
			rule: 'relative-unit',
			scene,
			message:
				`${at} 의 ${problem.property.text} 에 ${problem.value.text} 가 있다. 무대는 1280×720 이고 플레이어가 통째로 늘린다. ` +
				'창 크기(vw·vh)와 글자 크기(rem·em)에 기대지 않고 px 이나 무대 기준의 % 로 적는다.'
		};
	}
	const unreachable: never = problem;
	return unreachable;
};

/**
 * 진단의 경로를 바꿀 때 쓰는 폴더들. 경로는 주어진 꼴과 실제 경로 두 꼴을 함께 둔다.
 * roots 는 이 허브의 뿌리(내용 뿌리, 허브 뿌리, 세대 캐시)이고, outside 는 기기의 홈과 임시 폴더다.
 * 서버는 감시를 시작할 때, 빌더는 빌드를 시작할 때 한 번 푼다.
 */
export type PathScopeJson = { roots: readonly string[]; outside: readonly string[] };

/** 뿌리 밖, 기기의 경로가 있던 자리 */
export const OUTSIDE_PATH = '(바깥 경로)';

// 경로 한 마디에 드는 글자. 이 글자가 앞에 붙거나 뒤에 이어지면 그 폴더의 경로가 아니다(이웃 폴더, 주소의 일부)
const NAME = String.raw`[\w.@~+%-]`;
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 끝의 구분자를 떼고, 윈도 경로는 / 꼴도 더하고, 긴 것부터 둔다 */
const variantsOf = (paths: readonly string[]): string[] =>
	paths
		.flatMap((path) => [path, path.replaceAll('\\', '/')])
		.map((path) => path.replace(/[\\/]+$/, ''))
		.filter((path, i, all) => path !== '' && all.indexOf(path) === i)
		.toSorted((a, b) => b.length - a.length);

// 경로 앞에 붙는 것. Vite 의 /@fs 는 앞 글자와 상관없이 바로 뒤가 경로다(주소의 포트 뒤에도 온다).
// 그 밖에는 앞이 경로 이름의 글자가 아니어야 하고, file:// 이 붙을 수 있다
const LEAD = String.raw`(?:\/@fs\/?|(?<!${NAME})(?:file:\/\/)?)`;
// http·https 주소 안에서는 /@fs 바로 뒤만 경로다
const FS_LEAD = String.raw`\/@fs\/?`;

// http·https 주소 한 덩이. 빈칸, 따옴표, 백틱, 꺾쇠, ')' 앞에서 끝난다. 경로 이름의 글자 바로 뒤에서는 시작하지 않는다
const URL_SPAN = new RegExp(String.raw`(?<!${NAME})https?:\/\/[^\s'"\`<>)]*`, 'g');

/** 경로의 두 규칙을 lead(경로 앞에 붙을 수 있는 것)로 찾아 바꾼다 */
const replacePaths = (text: string, scope: PathScopeJson, lead: string): string => {
	let message = text;
	for (const root of variantsOf(scope.roots)) {
		// 뿌리 뒤에 구분자가 오면 함께 떼고, 경로가 끝나면 '.' 로 둔다. 이름 앞부분만 같은 이웃 폴더는 건드리지 않는다
		const pattern = new RegExp(String.raw`${lead}${escapeRegExp(root)}(?:[\\/]+|(?!${NAME}))`, 'g');
		message = message.replace(pattern, (found) => (/[\\/]$/.test(found) ? '' : '.'));
	}
	for (const prefix of variantsOf(scope.outside)) {
		const pattern = new RegExp(String.raw`${lead}${escapeRegExp(prefix)}(?!${NAME})(?:[^\s'"\`):]|:(?!\d))*`, 'g');
		message = message.replace(pattern, OUTSIDE_PATH);
	}
	return message;
};

/**
 * 화면으로 보낼 진단에서 기기의 경로를 지운다. 규칙은 둘뿐이다.
 * - 뿌리 아래의 경로는 그 뿌리 기준의 상대 경로로 바꾼다. 뿌리가 겹치면 긴 쪽부터 뗀다. 뿌리 자체는 '.' 이다.
 * - 그 밖에 홈이나 임시 폴더로 시작하는 경로 조각은 통째로 (바깥 경로)로 바꾼다. 조각은 빈칸, 따옴표, 백틱, ')',
 *   ':숫자'(줄과 칸) 앞에서 끝난다.
 * 경로 바로 앞의 file:// 과 Vite 의 /@fs 는 경로와 함께 바꾼다. file:// 주소는 경로다.
 * http·https 주소는 그 안의 /@fs 뒤의 경로만 바꾸고, 나머지(주소의 경로와 쿼리)는 바이트 그대로 둔다.
 * 다른 짐작은 하지 않는다. 코드 조각의 '/api/v1/items', 닫는 태그(</div>)는 바이트 그대로다.
 * 이미 바꾼 글을 다시 넣어도 같다.
 */
export function buildMessage(text: string, scope: PathScopeJson): string {
	let message = '';
	let last = 0;
	for (const url of text.matchAll(URL_SPAN)) {
		message += replacePaths(text.slice(last, url.index), scope, LEAD);
		message += replacePaths(url[0], scope, FS_LEAD);
		last = url.index + url[0].length;
	}
	return message + replacePaths(text.slice(last), scope, LEAD);
}

const ABSOLUTE = /^(?:file:\/\/|[A-Za-z]:[\\/]|[\\/])/;
// 절대 경로 앞에 붙은 file:// 이나 /@fs(윈도 경로면 /@fs/)
const LEAD_OF_PATH = /^(?:file:\/\/|\/@fs(?=\/)(?:\/(?=[A-Za-z]:))?)/;

/**
 * 거절이 가리키는 파일이나 import 경로. 절대 경로면 뿌리 기준 상대 경로이거나 (바깥 경로)이고, 절대 경로로 두지 않는다.
 * 적힌 그대로의 지정자(../x.css, 패키지 이름, 주소)는 그대로 둔다.
 */
export function locationText(path: string, scope: PathScopeJson): string {
	if (!ABSOLUTE.test(path)) return path;
	const bare = path.replace(LEAD_OF_PATH, '');
	for (const root of variantsOf(scope.roots)) {
		if (bare === root) return '.';
		const rest = bare.slice(root.length);
		if (bare.startsWith(root) && /^[\\/]/.test(rest)) return rest.replace(/^[\\/]+/, '');
	}
	return OUTSIDE_PATH;
}

/** 거절마다 원래 규칙과 장면은 보존하고 경로를 뿌리 기준으로 표시한다. */
export function rejectedBuild(outcome: BuildRejected, scope: PathScopeJson): FailedBuild {
	const failure = outcome.rejections.find((issue) => issue instanceof MachineFailure);
	const interrupted = failure instanceof InstallNetworkFailure ? 'network' : failure instanceof SceneMetaTimeout ? 'timeout' :
		failure instanceof SceneMetaProcessFailure ? 'process' : failure ? 'resources' : undefined;
	return { ok: false, errors: rejectionsJson(outcome.rejections, scope), ...(interrupted && { interrupted }) };
}

export function rejectionsJson(rejections: readonly Rejection[], scope: PathScopeJson): BuildErrorJson[] {
	return rejections.map((rejection) => {
		const error = errorJson(rejection, scope);
		return { ...error, message: buildMessage(error.message, scope) };
	});
}

/**
 * 성공한 세대의 경로는 호출자가 쓰므로 그대로 반환하고, 거절과 테마 검사의 진단은 화면용으로 바꾼다.
 * themeErrors 는 빌드가 세대와 함께 낸 테마 정적 검사의 결과다(theme-check.wire.ts 의 themeErrorsJson).
 */
export function toBuildJson(
	outcome: BuildOutcome, scope: PathScopeJson, themeErrors: readonly ThemeErrorJson[],
	sourcePins: SourcePinJson[], fontNoticeFolders: FontNoticeFolderJson[]
): BuildJson {
	if (outcome instanceof Built) {
		return {
			ok: true,
			dir: outcome.generation.dir.text,
			sourcePins, fontNoticeFolders,
			...(outcome.drawing && { drawing: outcome.drawing.json }),
			manifest: outcome.generation.manifest.json,
			themeErrors: themeErrors.map((error) => ({ ...error, message: buildMessage(error.message, scope) }))
		};
	}
	if (outcome instanceof BuildRejected) return rejectedBuild(outcome, scope);
	const unreachable: never = outcome;
	return unreachable;
}

/** 요청을 읽지 못했을 때의 답 */
export function invalidRequestJson(message: string): BuildJson {
	return { ok: false, errors: [{ rule: 'invalid-request', scene: null, message }] };
}

// ---------- 감시 빌드의 알림과 화면 ----------

/**
 * 빌드 한 번의 결과. 성공은 새 세대의 id 와 그 세대를 만들 때 테마 검사에 걸린 것을, 실패는 거절을 담는다.
 * 브라우저로 그대로 간다
 */
export type BuildEventJson = ({ ok: true; generation: string; themeErrors: ThemeErrorJson[] } | FailedBuild) & ScanNotes;

/** 마지막으로 성공한 세대와 마지막 빌드 시도의 결과 */
export type GenerationsJson = { generation: BuiltGenerationJson | null; lastBuild: BuildEventJson | null };

/** 세대의 파일을 내주는 주소의 앞부분. 라우트 src/routes/g/[generation]/[...path] 와 맞춘다 */
export const GENERATION_ROUTE = '/g';

/**
 * 화면이 쓰는 세대. 기기의 경로 없이 세대 id 와 세대 파일의 주소만 싣는다. playerFiles 는 플레이어 문서가 싣는 js·css 의
 * 세대 안 이름이다(주소가 아니다). 화면은 이것이 바뀐 세대가 올 때만 iframe 을 다시 띄운다. themes 는 세대의 테마(id 순, 주소는
 * /g/<세대 id>/ 아래)이고, 화면은 그 가운데 기본 테마를 장면에 걸어 그린다
 */
export type StageScreenJson = {
	generation: {
		id: string;
		player: string;
		playerFiles: string[];
		scenes: ScreenSceneJson[];
		themes: Record<string, { css: string; fonts: string[] }>;
	} | null;
	lastBuild: BuildEventJson | null;
};

export type ScreenSceneJson = {
	id: string;
	name: string;
	variantOf: string | null;
	/** 허브에 든 기본 장면. 아니면 내용 리포의 장면이다 */
	base: boolean;
	beats: number[] | null;
	beatDur: number;
	js: string;
	css: string[];
	preview: unknown;
	previewError: string | null;
	comparison: null | { ok: true } | { ok: false; reason: string };
};

/** SSE 로 보내는 알림 하나 */
export type BuildNoticeJson = { event: 'build'; data: BuildEventJson };

export function buildEventOf(reply: BuildJson): BuildEventJson {
	return reply.ok
		? { ok: true, generation: reply.manifest.id, themeErrors: reply.themeErrors, ...(reply.skipped && { skipped: reply.skipped }) }
		: reply;
}

/** 파일을 고치는 쪽에는 실패한 빌드 또는 성공한 세대에서 거절한 테마의 진단을 보여 준다. */
export function buildErrors({ lastBuild }: GenerationsJson): string[] {
	if (!lastBuild) return [];
	return (lastBuild.ok ? lastBuild.themeErrors : lastBuild.errors).map((issue) => issue.message);
}

/** 세대의 테마를 id 순으로, 파일 이름을 세대 주소로 바꿔 싣는다. 장면 화면과 시험용 페이지가 같은 꼴로 받는다 */
export function themeUrls(
	themes: Record<string, { css: string; fonts: string[] }>,
	url: (path: string) => string
): Record<string, { css: string; fonts: string[] }> {
	return Object.fromEntries(
		Object.entries(themes)
			.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([theme, files]) => [theme, { css: url(files.css), fonts: files.fonts.map(url) }])
	);
}

/** 장면을 id 순으로, 파일 이름을 세대 주소로 바꿔 싣는다 */
export function sceneUrls(
	{ id }: Pick<ManifestJson, 'id'>, scenes: Record<string, { js: string; css: string[] }>
): Record<string, { js: string; css: string[] }> {
	const url = (path: string): string => `${GENERATION_ROUTE}/${id}/${path}`;
	return Object.fromEntries(
		Object.entries(scenes)
			.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([scene, files]) => [scene, { js: url(files.js), css: files.css.map(url) }])
	);
}

/**
 * 지금 세대의 장면 메타. 덱 검사와 편집기가 장면의 칸과 멈춤점을 이것으로 읽는다. 커밋에 묶은 장면도 싣는다.
 * 아직 성공한 세대가 없으면 빈 목록이다. 차례는 stageScreen 과 같이 id 순이다.
 */
export function sceneMetasOf(
	current: Pick<GenerationsJson, 'lastBuild'> & { generation: { manifest: ManifestJson; dir?: string | null; themeErrors?: ThemeErrorJson[] } | null }
): SceneMetaListJson {
	const generation = current.generation;
	if (generation === null) return { scenes: [] };
	const scenes = Object.entries(generation.manifest.scenes)
		.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([id, files]) => {
			const meta = readSceneMetaJson(files.meta);
			// 세대 목록은 읽을 때 메타의 꼴을 이미 봤다. 여기서 틀리면 목록을 만든 코드의 결함이다
			if (meta === null) throw new Error(`세대 목록의 장면 메타를 읽지 못했다: ${id}`);
			return meta;
		});
	return { scenes };
}

/** 지금 세대에서 쓸 수 있는 테마의 이름. 아직 성공한 세대가 없으면 null 이다 */
export const themeNamesOf = ({ generation }: Pick<GenerationsJson, 'generation'>): string[] | null =>
	generation && Object.keys(generation.manifest.themes);

/**
 * 허브 화면이 지금 세대에서 쓰는 것. id 는 그 세대의 id(세대가 없으면 null), themeErrors 는 그 세대를 만들 때 테마 정적 검사에
 * 걸린 것, scenes 는 사람이 고르는 장면의 id(id 순), sceneNames 는 같은 차례의 장면 이름이다. 커밋에 묶은 장면은 싣지 않는다.
 * themeStyles 는 그 세대에 실린 테마의 id 와 CSS 주소다
 */
export type GenerationSummaryJson = {
	id: string | null; themeErrors: ThemeErrorJson[]; scenes: string[]; sceneNames: string[]; themeStyles: Record<string, string>;
};

/**
 * 지금 세대의 요약. 아직 성공한 세대가 없으면 id 가 null 이고 테마 오류도 장면도 없다. 화면은 id 를 빌드 알림의 세대와 견준다.
 * 테마 오류는 빌드 알림이 아니라 세대가 들고 있는 것을 싣는다. 뒤의 빌드가 실패해도 지금 세대는 그대로이고(화면도 그 세대를
 * 그린다) 그 세대의 테마 오류도 여전히 맞으므로, 마지막 시도가 실패여도 같은 값이다. 차례는 stageScreen 과 같이 id 순이다
 */
export function generationSummary(current: GenerationsJson): GenerationSummaryJson {
	const generation = current.generation;
	if (generation === null) return { id: null, themeErrors: [], scenes: [], sceneNames: [], themeStyles: {} };
	const scenes = sceneMetasOf(current).scenes.filter(({ id }) => pinOf(id) === null);
	const { id, themes } = generation.manifest;
	return {
		id,
		themeErrors: generation.themeErrors,
		scenes: scenes.map(({ id }) => id),
		sceneNames: scenes.map(({ name }) => name),
		themeStyles: Object.fromEntries(Object.entries(themes).map(([theme, { css }]) => [theme, `${GENERATION_ROUTE}/${id}/${css}`]))
	};
}

// ---------- 플레이어를 넣은 시험용 페이지 ----------

/** 덱 파일에서 찾은 것 하나. path 는 파일 안의 자리(JSON 포인터)다. deck-catalog 의 DeckIssueJson 과 같은 꼴이다 */
export type DeckIssueJson = { rule: string; path: string; message: string };

/**
 * 덱 하나를 연 결과(deck-catalog 의 openDeck). deck 은 지금 판의 deck.json 이다. 화면이 적는 title 과 처음 고를 theme 말고는
 * 이 슬라이스가 뜯어보지 않고 플레이어에 그대로 넘긴다
 */
export type OpenedDeckJson =
	| { ok: true; deck: { title: string; theme: string; [key: string]: unknown }; warnings: DeckIssueJson[]; sourceIndices?: number[]; sourceStops?: number[] }
	| { ok: false; errors: DeckIssueJson[] };

/**
 * 시험용 페이지(/test-pages/embed)가 그리는 것. 세대는 플레이어 문서 주소와 그 문서가 싣는 파일의 세대 안 이름(다시 띄우기를
 * 가르는 데 쓴다), deck 메시지에 실을 장면·테마 주소(/g/<세대 id>/ 아래)와 장면 메타다. deck 은 주소로 고른 덱을 연 결과다.
 * 마지막 빌드 시도의 결과는 싣지 않는다(이 화면은 빌드 거절을 그리지 않는다)
 */
export type EmbedPageJson = {
	generation: {
		id: string;
		player: string;
		playerFiles: string[];
		scenes: Record<string, { js: string; css: string[] }>;
		themes: Record<string, { css: string; fonts: string[] }>;
		sceneMetas: SceneMetaListJson;
	} | null;
	deck: OpenedDeckJson;
	/** 처음 그릴 정지 자리 번호(주소의 ?at=) */
	at: number;
};

const byKey = <T>([a]: [string, T], [b]: [string, T]): number => (a < b ? -1 : a > b ? 1 : 0);

export function embedPage(current: GenerationsJson, deck: OpenedDeckJson, at: number): EmbedPageJson {
	const generation = current.generation;
	if (generation === null) return { generation: null, deck, at };
	const { id, player, themes } = generation.manifest;
	// 커밋에 묶은 장면은 이 덱이 쓰는 것만 싣는다
	const scenes = {
		...withoutPins(generation.manifest.scenes), ...(deck.ok ? usedScenes(deck.deck, generation.manifest.scenes) : {})
	};
	const url = (path: string): string => `${GENERATION_ROUTE}/${id}/${path}`;
	return {
		generation: {
			id,
			player: url(player.html),
			playerFiles: [player.js, ...player.css],
			scenes: sceneUrls({ id }, scenes),
			themes: themeUrls(themes, url),
			sceneMetas: sceneMetasOf({ generation: { manifest: { ...generation.manifest, scenes } }, lastBuild: null })
		},
		deck,
		at
	};
}

const STOP_NUMBER = /^(?:0|[1-9][0-9]*)$/;

/** 주소의 ?at= 값을 정지 자리 번호로 읽는다. 0 이상의 정수를 적은 글(앞의 0, 공백, 지수 꼴 없이)이 아니면 0 이다 */
export function startStopOf(raw: string | null): number {
	if (raw === null || !STOP_NUMBER.test(raw)) return 0;
	const at = Number(raw);
	return Number.isSafeInteger(at) ? at : 0;
}

/** 주소에서 덱을 고르지 않았을 때 덱 대신 싣는 거절 */
export function deckNotChosen(): OpenedDeckJson {
	return { ok: false, errors: [{ rule: 'deck-not-chosen', path: '', message: '주소의 ?deck=<덱 id> 로 덱을 고른다' }] };
}

// ---------- 플레이어 문서의 부트 값(발표 화면과 캡처 화면) ----------

/** 부트 값을 싣는 플레이어 문서의 모드. embed 는 서버가 부트 값을 넣지 않는다(허브 화면의 iframe 이 메시지로 덱을 보낸다) */
export type PlayerModeJson = 'present' | 'capture';

/**
 * 플레이어 문서의 #ph-boot. 덱을 열었으면 덱과 지금 세대의 장면 메타, 세대 id, 장면·테마 주소(/g/<세대 id>/ 아래), 덱이
 * 가리키는 원본의 파생본 표를 싣고, 열지 못했으면 덱 파일에서 찾은 것을 싣는다. stage 의 boot.wire.ts 가 읽고, 계약 시험이 둘을 견준다
 */
export type PlayerBootJson =
	| {
			mode: PlayerModeJson;
			captureAt?: number;
			deck: { [key: string]: unknown };
			sceneMetas: SceneMetaListJson;
			generation: string;
			scenes: Record<string, { js: string; css: string[] }>;
			themes: Record<string, { css: string; fonts: string[] }>;
			derived: DerivedMediaJson;
			/** 발표 문서가 발표자 보기를 여는 주소(같은 출처의 경로). 발표 문서만 싣고, 없으면 제 주소에 발표자 보기의 해시를 붙여 연다 */
			presenter?: string;
			/** 라이브 발표 문서에 담긴 덱의 입력 판. 작업 공간과 캡처에는 없다. */
			input?: string;
			/** 작업 공간의 발표 문서에 담긴 덱의 화면 서명. 노트만 달라지면 유지된다. */
			screen?: string;
			/** 발표 화면에서 복사할 에이전트용 주소. 발표 문서만 싣는다 */
			references?: DeckReferencesJson;
			/** 발표 화면에서 요청을 남기는 곳. 발표 문서만 싣는다 */
			requests?: SlideRequestsJson;
	  }
	| { mode: PlayerModeJson; errors: DeckIssueJson[] }
	| PresenterBootJson;

/**
 * 에이전트에게 구간을 가리키는 글의 조각. deck-editing 의 DeckReferencesJson 과 같은 꼴이다. deck 은 덱을 적은 첫 줄이고, slides 는 구간마다
 * 그 구간을 적은 줄(line)과 편집 화면의 주소(edit, 같은 출처의 경로)다
 */
export type DeckReferencesJson = { deck: string; sourceStops?: number[]; fallbackStops?: [number, number][]; slides: { line: string; edit: string }[] };

/**
 * 발표 화면이 요청을 보낼 주소와 바뀐 것을 듣는 주소(같은 출처의 경로), 요청에 적을 덱 id, 에이전트의 대화에 사람이 붙여 넣을 말.
 * requests 의 slideRequests 가 내는 것과 같은 꼴이다
 */
export type SlideRequestsJson = { url: string; deck: string; events: string; ask: string; pictures?: Record<string, string> };

/** 발표자 보기 문서의 정지 자리 하나. deck-catalog 의 PresenterStopJson 과 같은 꼴이다 */
export type PresenterStopJson = { segment: number; beat: number; page?: number; notes: string | null; beatNotes: string | null; anchor?: { id: string; progress: number } };

/** 발표자 보기가 그릴 덱. deck-catalog 의 PresenterDeckJson 과 같은 꼴이다 */
export type PresenterDeckJson = { title: string; canvas: { w: 1280; h: 720 | 800 }; stops: PresenterStopJson[] };

/**
 * 발표자 보기 문서(presenter 모드)의 #ph-boot. 덱을 열었으면 덱의 제목·캔버스·정지 자리마다의 노트와, 지금 화면과 다음 화면을 그릴
 * 덱 카드의 문서 주소(frame, 같은 출처의 경로)를 싣고, 열지 못했으면 덱 파일에서 찾은 것을 싣는다. presenter-view 가 읽는다.
 * pictures 는 전체 보기가 쓰는 정지 자리 그림의 주소 틀이다. {at} 자리에 0부터 세는 자리 번호를 넣는다
 */
export type PresenterBootJson =
	| ({ mode: 'presenter'; frame: string; pictures: string; tag?: string; screen?: string; requestPictures?: Record<string, string>;
		stops: (PresenterStopJson & { title?: string })[] } & Omit<PresenterDeckJson, 'stops'>)
	| { mode: 'presenter'; errors: DeckIssueJson[] };

/**
 * 덱이 가리키는 원본(original, sha256)마다 고른 파생본. play 는 영상의 재생용, poster 는 포스터 그림의 sha256 이다(없으면 null).
 * 배선이 media 의 창구(openMediaShelf 의 derived)가 낸 표를 넘긴다. 플레이어는 영상 원본의 주소 자리에 play 의 주소를 준다
 */
export type DerivedMediaJson = { original: string; play: string | null; poster: string | null }[];

const Sha256Shape = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const DerivedMediaShape = v.array(
	v.strictObject({ original: Sha256Shape, play: v.nullable(Sha256Shape), poster: v.nullable(Sha256Shape) })
);

/** 파생본 표를 다시 읽는다. 슬라이스 사이로 온 JSON 이다. 꼴이 맞지 않으면 null */
export function readDerivedMedia(raw: unknown): DerivedMediaJson | null {
	const result = v.safeParse(DerivedMediaShape, raw);
	return result.success ? result.output : null;
}

const IssueShape = v.object({ rule: v.string(), path: v.string(), message: v.string() });

// 덱은 화면이 적는 title 과 처음 고를 theme 말고는 뜯어보지 않는다. 나머지 열쇠는 그대로 둔다
const OpenedDeckShape = v.variant('ok', [
	v.object({
		ok: v.literal(true),
		deck: v.looseObject({ title: v.string(), theme: v.string() }),
		sourceStops: v.exactOptional(v.array(v.pipe(v.number(), v.safeInteger(), v.minValue(0)))),
		warnings: v.array(IssueShape)
	}),
	v.object({ ok: v.literal(false), errors: v.array(IssueShape) })
]);

/** 덱을 연 결과(deck-catalog 의 openDeck)를 다시 읽는다. 슬라이스 사이로 온 JSON 이다. 꼴이 맞지 않으면 null */
export function readOpenedDeck(raw: unknown): OpenedDeckJson | null {
	const result = v.safeParse(OpenedDeckShape, raw);
	return result.success ? result.output : null;
}

const Pixels = v.pipe(v.number(), v.integer(), v.minValue(1));
const DeckCanvasShape = v.object({ canvas: v.object({ w: Pixels, h: Pixels }) });

/** 연 덱의 논리 캔버스(px). 덱 파일의 canvas 다. 연 덱이 그 열쇠를 갖지 않거나 꼴이 맞지 않으면 null */
export function deckCanvas(deck: { [key: string]: unknown }): { w: number; h: number } | null {
	const result = v.safeParse(DeckCanvasShape, deck);
	return result.success ? result.output.canvas : null;
}

/** 덱 파일이 없거나 덱 id 꼴이 아니라서 열지 못했다(그 주소에 덱이 없다) */
const NOT_FOUND_RULES = new Set(['invalid-deck-id', 'deck-not-found']);

export function deckIsMissing(opened: OpenedDeckJson): DeckIssueJson[] | null {
	if (opened.ok) return null;
	const missing = opened.errors.filter((issue) => NOT_FOUND_RULES.has(issue.rule));
	return missing.length > 0 ? missing : null;
}

const UsedScenesShape = v.object({ segments: v.array(v.object({ scene: v.string() })) });

/** 연 덱의 구간이 쓰는 장면. 다른 덱과 쓰지 않는 버전이 부른 장면의 이름은 이 덱의 문서에 남지 않는다 */
function usedScenes<T>(deck: { [key: string]: unknown }, scenes: Record<string, T>): Record<string, T> {
	const read = v.safeParse(UsedScenesShape, deck);
	const used = new Set(read.success ? read.output.segments.map(({ scene }) => scene) : []);
	return Object.fromEntries(Object.entries(scenes).filter(([id]) => used.has(id)));
}

/** 세대 하나와 덱을 연 결과, 그 덱의 파생본 표로 만든 부트 값. 장면은 그 덱이 쓰는 것만이고, 장면과 테마는 id 순이다 */
export function playerBoot(
	mode: PlayerModeJson,
	generation: BuiltGenerationJson,
	opened: OpenedDeckJson,
	derived: DerivedMediaJson,
	presenter?: string,
	input?: string,
	references?: DeckReferencesJson,
	requests?: SlideRequestsJson,
	screen?: string
): PlayerBootJson {
	if (!opened.ok) return { mode, errors: opened.errors };
	const { id, themes } = generation.manifest;
	const url = (path: string): string => `${GENERATION_ROUTE}/${id}/${path}`;
	const scenes = usedScenes(opened.deck, generation.manifest.scenes);
	return {
		mode,
		deck: opened.deck,
		sceneMetas: sceneMetasOf({ generation: { manifest: { ...generation.manifest, scenes } }, lastBuild: null }),
		generation: id,
		scenes: sceneUrls({ id }, scenes),
		themes: Object.fromEntries(
			Object.entries(themes)
				.toSorted(byKey)
				.map(([theme, files]) => [theme, { css: url(files.css), fonts: files.fonts.map(url) }])
		),
		derived,
		...(presenter === undefined ? {} : { presenter }),
		...(mode === 'present' && input !== undefined ? { input } : {}),
		...(mode === 'present' && screen !== undefined ? { screen } : {}),
		...(mode === 'present' && references !== undefined ? { references } : {}),
		...(mode === 'present' && requests !== undefined ? { requests } : {})
	};
}

/** 덱을 연 결과와 그 덱의 발표자 보기 덱, 덱 카드의 문서 주소, 정지 자리 그림의 주소 틀로 만든 발표자 보기 문서의 부트 값 */
export function presenterBoot(
	opened: OpenedDeckJson, deck: PresenterDeckJson | null, frame: string, pictures: string, tag?: string, screen?: string,
	requestPictures?: Record<string, string>
): PresenterBootJson {
	if (!opened.ok) return { mode: 'presenter', errors: opened.errors };
	if (deck === null) throw new Error('연 덱의 발표자 보기 덱이 없다');
	// 썸네일에 쓸 제목은 열린 덱의 도착 화면에만 붙인다. 노트나 다른 장면 속성을 제목으로 대신하지 않는다.
	const segments = v.safeParse(v.array(v.unknown()), opened.deck.segments);
	const heading = v.object({ props: v.object({ title: v.string() }) });
	const stops = deck.stops.map((stop) => {
		if (!segments.success || stop.beat !== 0) return stop;
		const row = v.safeParse(heading, segments.output[stop.segment]);
		const title = row.success && row.output.props.title.trim();
		return title ? { ...stop, title } : stop;
	});
	return {
		mode: 'presenter', title: deck.title, canvas: deck.canvas, stops, frame, pictures,
		...(tag && { tag }), ...(screen && { screen }), ...(requestPictures && { requestPictures })
	};
}

// HTML 의 스크립트 요소 안에서 뜻을 갖는 글자(<, >, &)와 JS 글에서 줄바꿈인 두 글자를 JSON 의 유니코드 이스케이프로 적는다.
// JSON.parse 한 값은 같다. 덱 글의 </script> 나 <!-- 가 요소를 끝내거나 문서의 해석을 바꾸지 못한다
const LINE_BREAKS = String.fromCharCode(0x2028, 0x2029);
const SCRIPT_UNSAFE = new RegExp(`[<>&${LINE_BREAKS}]`, 'g');
const scriptJson = (value: unknown): string =>
	JSON.stringify(value).replace(SCRIPT_UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// 플레이어 문서의 head 여는 태그와 닫는 태그
const HEAD_OPEN = /<head(?:\s[^>]*)?>/i;
const HEAD_CLOSE = /<\/head\s*>/i;
const HTML_LANG = /(<html\s[^>]*\blang=")[^"]*(")/i;

/** 문서의 html 에 적는 언어. 언어를 정하지 않았거나 두 언어를 섞어 쓰는 덱은 ko 다 */
export const documentLanguage = (deck: Readonly<Record<string, unknown>>): 'ko' | 'en' => deck.language === 'en' ? 'en' : 'ko';

/**
 * 세대의 player.html 에 <base href="/g/<세대 id>/"> 와 부트 값(<script type="application/json" id="ph-boot">)을 넣는다.
 * <base> 는 head 의 맨 앞에 둔다. 문서가 쓰는 첫 상대 주소보다 앞에 있어야 세대 폴더 기준의 자산 주소가 풀린다.
 * 부트 값은 head 의 맨 끝에 둔다. 수 KB 인 부트 값이 앞에 오면 글자 집합 선언(<meta charset>)이 문서의 첫 1024바이트
 * 밖으로 밀려, HTTP 머리 없이 연 문서(파일로 적어 연 캡처 문서)의 글이 다른 글자 집합으로 풀릴 수 있다.
 * 플레이어 문서에 부트 값을 넣는 곳은 여기 하나다. head 가 없거나 세대 id 꼴이 아니면 세대를 만든 코드의 결함이라 던진다.
 * 영어 덱을 실은 문서는 html 의 lang 을 en 으로 바꾼다
 */
export function withBoot(playerHtml: string, generationId: string, boot: PlayerBootJson): string {
	if (GenerationId.parse(generationId) instanceof InvalidGenerationId) {
		throw new Error(`세대 id 꼴이 아니다: ${JSON.stringify(generationId)}`);
	}
	const open = HEAD_OPEN.exec(playerHtml);
	if (open === null) throw new Error('세대의 플레이어 문서에 head 가 없다');
	const start = open.index + open[0].length;
	const close = HEAD_CLOSE.exec(playerHtml.slice(start));
	if (close === null) throw new Error('세대의 플레이어 문서의 head 가 닫히지 않았다');
	const end = start + close.index;
	const before = playerHtml.slice(0, start);
	return (
		('deck' in boot && documentLanguage(boot.deck) === 'en' ? before.replace(HTML_LANG, '$1en$2') : before) +
		`\n\t\t<base href="${GENERATION_ROUTE}/${generationId}/">` +
		playerHtml.slice(start, end) +
		`\t<script type="application/json" id="ph-boot">${scriptJson(boot)}</script>\n\t` +
		playerHtml.slice(end)
	);
}

const TITLE = /<title>[^<]*<\/title>/i;

const escapeText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * 플레이어 문서의 탭 제목을 title 로 바꾼다. 발표 문서와 발표자 보기 문서가 덱의 제목을 탭에 보인다. 문서에 title 요소가 없으면
 * 던진다
 */
export function withTitle(playerHtml: string, title: string): string {
	if (!TITLE.test(playerHtml)) throw new Error('세대의 플레이어 문서에 title 이 없다');
	return playerHtml.replace(TITLE, () => `<title>${escapeText(title)}</title>`);
}

/** 세대가 아직 없을 때 발표 주소가 내는 글. 마지막 빌드 시도의 거절을 한 줄씩 적는다(경로는 빌드가 이미 화면용으로 바꿨다) */
export function noGenerationText(lastBuild: BuildEventJson | null): string {
	const errors = lastBuild === null || lastBuild.ok ? [] : lastBuild.errors;
	const lines = errors.map((e) => `- ${e.rule}${e.scene === null ? '' : ` (${e.scene})`}: ${e.message}`);
	return ['아직 성공한 세대가 없어 발표 화면을 낼 수 없다.', ...(lines.length > 0 ? ['마지막 빌드의 오류:', ...lines] : [])].join('\n');
}

/** 그 주소에 덱이 없을 때 발표 주소가 내는 글 */
export function missingDeckText(issues: readonly DeckIssueJson[]): string {
	return ['덱을 찾을 수 없다.', ...issues.map((issue) => `- ${issue.rule}: ${issue.message}`)].join('\n');
}

export function buildNotice(event: BuildEventJson): BuildNoticeJson {
	return { event: 'build', data: event };
}

/** 새로 붙은 화면에 보낼 알림. 마지막 세대를 먼저, 마지막 시도가 실패였으면 그 실패를 뒤에 보낸다 */
export function greeting(current: GenerationsJson): BuildNoticeJson[] {
	const notices: BuildNoticeJson[] = [];
	if (current.generation !== null) {
		notices.push(
			buildNotice(current.lastBuild?.ok ? current.lastBuild : { ok: true, generation: current.generation.manifest.id, themeErrors: current.generation.themeErrors })
		);
	}
	if (current.lastBuild !== null && !current.lastBuild.ok) notices.push(buildNotice(current.lastBuild));
	return notices;
}

/** JSON 값인지 본다. preview.json 을 읽은 값이라 늘 JSON 이고, 여기서는 타입으로 굳힌다 */
export function isJsonValue(raw: unknown): raw is JsonValue {
	if (raw === null || typeof raw === 'string' || typeof raw === 'boolean') return true;
	if (typeof raw === 'number') return Number.isFinite(raw);
	if (Array.isArray(raw)) return raw.every(isJsonValue);
	return typeof raw === 'object' && Object.values(raw).every(isJsonValue);
}
