// 경계. 빌더의 요청과 답을 JSON 한 줄로 읽고 쓰며, 거절을 JSON 의 rule 글자로 바꾼다.
import * as v from 'valibot';
import {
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
	SceneIdMismatch,
	type BuildOutcome,
	type Rejection
} from './build.model.ts';
import type { ManifestJson } from './generation.values.ts';

// ---------- 꼴 ----------

export type BuildErrorJson = { rule: string; scene: string | null; message: string };
export type BuiltGenerationJson = { dir: string; manifest: ManifestJson };
export type BuildJson = ({ ok: true } & BuiltGenerationJson) | { ok: false; errors: BuildErrorJson[] };
export type BuildRequestJson = { hubRoot: string; contentRoot: string; cacheDir: string };

// 경로는 절대 경로만 받는다. 빌더 프로세스의 작업 폴더에 기대지 않는다
const AbsolutePath = v.pipe(v.string(), v.regex(/^(?:[A-Za-z]:)?[/\\]/));

const RequestShape = v.object({ hubRoot: AbsolutePath, contentRoot: AbsolutePath, cacheDir: AbsolutePath });

const ErrorShape = v.object({ rule: v.string(), scene: v.nullable(v.string()), message: v.string() });

const ManifestShape = v.object({
	id: v.string(),
	player: v.object({ html: v.string(), js: v.string(), css: v.array(v.string()) }),
	scenes: v.record(v.string(), v.object({ js: v.string(), css: v.array(v.string()), preview: v.unknown() })),
	themes: v.record(v.string(), v.object({ css: v.string() }))
});

const BuildShape = v.variant('ok', [
	v.object({ ok: v.literal(true), dir: v.string(), manifest: ManifestShape }),
	v.object({ ok: v.literal(false), errors: v.array(ErrorShape) })
]);

/** 빌더 요청. 꼴이 맞지 않으면 null. */
export function readBuildRequest(data: unknown): BuildRequestJson | null {
	const result = v.safeParse(RequestShape, data);
	return result.success ? result.output : null;
}

// preview 는 unknown 이라 valibot 이 선택 칸으로 추론한다. 목록의 꼴에서는 늘 있는 칸이다
const manifestOf = (out: v.InferOutput<typeof ManifestShape>): ManifestJson => {
	const scenes: ManifestJson['scenes'] = {};
	for (const [id, scene] of Object.entries(out.scenes)) {
		scenes[id] = { js: scene.js, css: scene.css, preview: scene.preview ?? null };
	}
	return { ...out, scenes };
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
	if (out.ok) return { ok: true, dir: out.dir, manifest: manifestOf(out.manifest) };
	return out;
}

// ---------- 거절을 JSON 으로 ----------

/** 빌드 거절을 규칙과 장면 이름, 작성자가 고칠 수 있는 안내로 바꾼다. */
const errorJson = (rejection: Rejection): BuildErrorJson => {
	if (rejection instanceof ImportOutsideSceneRoot) {
		return {
			rule: 'import-outside-scene-root',
			scene: rejection.scene.text,
			message: `장면 뿌리 밖의 파일을 import한다: ${rejection.importPath.text}`
		};
	}
	if (rejection instanceof HubInternalImport) {
		return {
			rule: 'hub-internal-import',
			scene: rejection.scene.text,
			message: `허브 내부 모듈을 import한다. @presentation-hub/scene-kit 을 쓴다: ${rejection.importPath.text}`
		};
	}
	if (rejection instanceof ForbiddenApi) {
		const api = rejection.api.text;
		const fileApi = api === 'import.meta.url' || api === 'new Worker' || api === 'new SharedWorker' || api.startsWith('?');
		return {
			rule: 'forbidden-api',
			scene: rejection.scene.text,
			message: fileApi
				? `${rejection.file.text}에서 ${api} 사용을 금지한다. 자산은 import로 불러오고 매체는 configureMedia로 받는다.`
				: `장면이 쓰지 않는 시계·난수 API 를 쓴다(${rejection.file.text}): ${api}. 시각은 time 과 progress 로, 난수는 seed 로, 한 프레임 기다리기는 nextFrame() 으로 한다`
		};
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
	if (rejection instanceof DuplicateThemeId) {
		return {
			rule: 'duplicate-theme-id',
			scene: null,
			message: `테마 id 가 허브와 내용 두 곳에 있다: ${rejection.theme.text}`
		};
	}
	if (rejection instanceof InstallFailed) {
		return { rule: 'install-failed', scene: null, message: rejection.detail.text };
	}
	if (rejection instanceof CompileFailed) {
		return { rule: 'compile-failed', scene: null, message: rejection.detail.text };
	}
	if (rejection instanceof CatalogInvalid) {
		return { rule: 'catalog-invalid', scene: null, message: rejection.detail.text };
	}
	const unreachable: never = rejection;
	return unreachable;
};

/**
 * 화면으로 보낼 진단에는 두 프로젝트 안의 상대 경로만 남긴다. 예제 콘텐츠처럼 두 뿌리가 겹치면
 * 긴 쪽부터 뗀다. 컴파일러·설치·자식 프로세스의 글에도 다른 절대 경로나 임시 폴더가 섞일 수 있다.
 */
export function buildMessage(text: string, req: BuildRequestJson): string {
	const slash = (path: string): string => path.replaceAll('\\', '/');
	const roots = [req.contentRoot, req.hubRoot].map((dir) => slash(dir).replace(/\/+$/, ''));
	let message = slash(text).replaceAll('file://', '');
	for (const root of roots.sort((a, b) => b.length - a.length)) {
		if (root) message = message.replaceAll(root + '/', '').replaceAll(root, '.');
	}
	// Vite 는 작업 폴더 밖의 파일을 ../../… 로 쓰기도 한다. 외부 파일은 이름만 보인다.
	return message.replace(/(?<![\w.@+-])(?:[A-Za-z]:)?(?:\/+|(?:\.\.\/)+)[^\s'"`()[\]<>]+/g, (path) => {
		const leaf = path.slice(path.lastIndexOf('/') + 1);
		return leaf.includes('.') && !leaf.startsWith('.tmp-') ? leaf : '(외부 경로)';
	});
}

/** 거절마다 원래 규칙과 장면은 보존하고 경로를 요청한 뿌리 기준으로 표시한다. */
export function rejectionsJson(rejections: readonly Rejection[], req: BuildRequestJson): BuildErrorJson[] {
	return rejections.map((rejection) => {
		const error = errorJson(rejection);
		return { ...error, message: buildMessage(error.message, req) };
	});
}

/** 성공한 세대의 경로는 호출자가 쓰므로 그대로 반환하고, 거절의 진단만 화면용으로 바꾼다. */
export function toBuildJson(outcome: BuildOutcome, req: BuildRequestJson): BuildJson {
	if (outcome instanceof Built) {
		return { ok: true, dir: outcome.generation.dir.text, manifest: outcome.generation.manifest.json };
	}
	if (outcome instanceof BuildRejected) return { ok: false, errors: rejectionsJson(outcome.rejections, req) };
	const unreachable: never = outcome;
	return unreachable;
}

/** 요청을 읽지 못했을 때의 답 */
export function invalidRequestJson(message: string): BuildJson {
	return { ok: false, errors: [{ rule: 'invalid-request', scene: null, message }] };
}
