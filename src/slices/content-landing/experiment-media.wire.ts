/** CLI가 준비한 파일 목록과 워크트리별 중단 기록. 사용자가 고른 원본의 경로는 받지 않는다. */
import * as v from 'valibot';

const name = v.pipe(v.string(), v.nonEmpty(), v.check((s) =>
	s !== '.' && s !== '..' && s.isWellFormed() && !/[/\\\p{Cc}]/u.test(s)
));
const file = v.strictObject({
	path: v.pipe(v.string(), v.regex(/^media\/(?:meta\/[0-9a-f]{2}\/[0-9a-f]{64}|derived\/[0-9a-f]{64}\/(?:play|poster|webp|avif)\.v[1-9][0-9]{0,8}\.[0-9a-f]{64})\.json$/)),
	text: v.pipe(v.string(), v.nonEmpty(), v.maxLength(512))
});

/** CLI와 편집기가 내용 폴더에 추가할 수 있는 경로·크기와 중복 규칙은 같다. */
const mediaFiles = v.pipe(v.array(file), v.nonEmpty(), v.check((items) => new Set(items.map((f) => f.path)).size === items.length));
/** 외부에서 받은 계획 없이 서버가 만든 파일 목록만 검사한다. */
export function validMediaFiles(files: unknown): boolean {
	return v.is(mediaFiles, files);
}

const prepared = v.strictObject({
	added: v.pipe(v.array(v.strictObject({
		name, ref: v.pipe(v.string(), v.regex(/^media:[0-9a-f]{64}$/)), type: v.string(),
		size: v.pipe(v.number(), v.safeInteger(), v.minValue(1))
	})), v.nonEmpty()),
	files: mediaFiles
});
export type PreparedMedia = v.InferOutput<typeof prepared>;

const token = v.pipe(v.string(), v.regex(/^[0-9a-f]{32}$/));
const oid = v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));
const record = v.strictObject({
	identity: v.string(), ref: v.string(), token, base: oid, plan: v.nullable(prepared), next: v.nullable(oid)
});
export type MediaRecord = v.InferOutput<typeof record>;

/** JSON의 중복 키·다른 판과 CLI가 만들지 않은 표기는 허용하지 않는다. */
function decode<T>(raw: string, schema: v.GenericSchema<unknown, T>): T | null {
	try {
		const value: unknown = JSON.parse(raw);
		const parsed = v.safeParse(schema, value);
		return parsed.success && JSON.stringify(parsed.output) === raw ? parsed.output : null;
	} catch {
		return null;
	}
}

export function readMediaPlan(raw: string): PreparedMedia | null {
	return new TextEncoder().encode(raw).length <= 1024 * 1024 ? decode(raw, prepared) : null;
}

export function readMediaRecord(raw: string): MediaRecord | null {
	const value = decode(raw, record);
	return value && (!value.next || value.plan) ? value : null;
}

/** 수집 명령은 매체 추가와 같은 메타·관계만 받는다. 다른 종류의 라이브러리 파일은 편집할 수 없다. */
const libraryPath = /^library\/(?:items\/(?:site|effect|deck|asset|taste)-[a-z0-9]+(?:-[a-z0-9]+)*\.json|sets\/[a-z0-9]+(?:-[a-z0-9]+)*\.json|taste\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:index\.html|canvas\.js))$/;
const collection = v.strictObject({
	files: v.array(v.strictObject({
		path: v.pipe(v.string(), v.regex(libraryPath), v.check((path) => path.split('/').every((part) => part.length <= 255))),
		text: v.pipe(v.string(), v.nonEmpty(), v.check((text) => text.isWellFormed())),
		replace: v.exactOptional(v.boolean())
	})),
	media: v.exactOptional(prepared)
});
export type CollectPlan = v.InferOutput<typeof collection>;

export function readCollectPlan(raw: string): CollectPlan {
	const input: unknown = JSON.parse(raw);
	const plan = v.parse(collection, input);
	const names = new Set(plan.files.map(({ path }) => path));
	if (JSON.stringify(input) !== raw || names.size !== plan.files.length ||
		!plan.files.some(({ path }) => path.startsWith('library/items/'))) throw new Error('수집할 항목을 확인하세요.');
	for (const path of names) {
		if (!path.startsWith('library/taste/')) continue;
		const folder = path.slice(0, path.lastIndexOf('/') + 1);
		if (!names.has(folder + 'index.html') || !names.has(folder + 'canvas.js')) throw new Error('캔버스 파일 두 개가 필요합니다.');
	}
	return plan;
}
