import * as v from 'valibot';

const instant = v.pipe(v.string(), v.check((at) => Number.isFinite(Date.parse(at))));

/** 정식 릴리스의 이름과 날짜. 저장소 맨 위의 `release.json` 이 정본이다 */
const release = v.object({
	name: v.pipe(v.string(), v.check((name) => name.trim() !== '')),
	// 2027-02-29 처럼 달력에 없는 날은 다른 날로 읽힌다
	date: v.pipe(v.string(), v.isoDate(), v.check((date) => new Date(date + 'T00:00:00Z').toISOString().startsWith(date)))
});

/**
 * 빌드할 때 산출물에 넣은 판. 도는 허브와 열린 탭이 저마다 자기 것을 안다. 체크아웃의 HEAD 가 뒤에 옮겨지거나 `.git` 이 없는 폴더에서 돌아도
 * 그대로다.
 */
const schema = v.object({
	/** 빌드한 커밋. Git 이 없는 폴더에서 빌드했으면 null 이다 */
	revision: v.nullable(v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/))),
	/** 커밋하지 않은 파일이 섞인 채 빌드했다 */
	edited: v.boolean(),
	committedAt: v.nullable(instant),
	/** 이 커밋이 낸 릴리스. 그 뒤의 커밋은 null 이다 */
	release: v.nullable(release)
});

export type HubBuildJson = v.InferOutput<typeof schema>;

export function readHubBuild(raw: unknown): HubBuildJson | null {
	const parsed = v.safeParse(schema, raw);
	return parsed.success ? parsed.output : null;
}

/** 꼴이 틀린 릴리스 파일은 배포되기 전에 빌드에서 멈춘다 */
export const readRelease = (raw: unknown): v.InferOutput<typeof release> => v.parse(release, raw);
