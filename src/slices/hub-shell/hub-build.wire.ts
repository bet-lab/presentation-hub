import * as v from 'valibot';

const instant = v.pipe(v.string(), v.check((at) => Number.isFinite(Date.parse(at))));

/**
 * 빌드할 때 산출물에 넣은 판. 도는 허브와 열린 탭이 저마다 자기 것을 안다. 체크아웃의 HEAD 가 뒤에 옮겨지거나 `.git` 이 없는 폴더에서 돌아도
 * 그대로다.
 */
const schema = v.object({
	/** 빌드한 커밋. Git 이 없는 폴더에서 빌드했으면 null 이다 */
	revision: v.nullable(v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/))),
	/** 커밋하지 않은 수정이 섞인 채 빌드했다 */
	edited: v.boolean(),
	committedAt: v.nullable(instant),
	/** 이 커밋에 붙은 릴리스 태그의 이름과 날짜. 태그가 없는 커밋은 null 이다 */
	release: v.nullable(v.object({ name: v.pipe(v.string(), v.minLength(1)), date: instant }))
});

export type HubBuildJson = v.InferOutput<typeof schema>;

export function readHubBuild(raw: unknown): HubBuildJson | null {
	const parsed = v.safeParse(schema, raw);
	return parsed.success ? parsed.output : null;
}
