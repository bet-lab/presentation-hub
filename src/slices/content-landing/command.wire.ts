import * as v from 'valibot';

// CLI와 서버는 요청과 응답의 계약이 바뀔 때 이 판을 함께 올린다.
export const HUB_COMMAND_VERSION = '6';
export const HUB_COMMAND_VERSION_PATH = '/api/hub/command-version';
export const HUB_COMMAND_VERSION_HEADER = 'x-hub-command-version';
export const HUB_LAND_PATH = '/api/hub/land';

const GitOid = v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));
const SHA256 = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const Text = v.pipe(v.string(), v.nonEmpty());

const ExperimentBranch = v.pipe(Text, v.check((branch) => {
	if (branch === 'main' || branch === 'HEAD' || branch === '@' || branch.startsWith('-') || branch.startsWith('refs/')) return false;
	if (branch.includes('..') || branch.includes('@{') || branch.endsWith('.') || /[\p{Cc} ~^:?*\x5b\\]/u.test(branch)) return false;
	return branch.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
}));

const Checkout = v.strictObject({ repository: SHA256, commit: GitOid });
const LandCommand = v.strictObject({ branch: ExperimentBranch, checkout: v.optional(Checkout), confirmMissing: v.exactOptional(SHA256) });
export type LandCommandJson = v.InferOutput<typeof LandCommand>;

const VersionResponse = v.strictObject({ version: v.pipe(v.string(), v.regex(/^[a-zA-Z0-9._-]+$/)) });
// 저절로 버전으로 남긴 앞 모습과, 남기지 못한 까닭이다. 없으면 싣지 않는다.
const Kept = v.pipe(v.array(v.strictObject({ deck: Text, segments: v.pipe(v.array(Text), v.minLength(1)) })), v.minLength(1));
const Unkept = v.pipe(v.array(v.strictObject({ deck: v.nullable(Text), message: Text })), v.minLength(1));
const LandResponse = v.variant('state', [
	v.strictObject({ state: v.literal('landed'), head: GitOid, kept: v.exactOptional(Kept), unkept: v.exactOptional(Unkept) }),
	v.strictObject({ state: v.literal('unchanged'), head: GitOid }),
	v.strictObject({ state: v.literal('warning'), token: SHA256, message: Text }),
	v.strictObject({ state: v.literal('rejected'), code: Text, message: Text }),
	v.strictObject({ state: v.literal('unknown'), code: Text, message: Text })
]);
export type LandCommandResponseJson = v.InferOutput<typeof LandResponse>;

/** 작업 사본을 지정한 명령과 이름만 쓰는 명령에 같은 확인값 형식을 적용한다. */
export function readLandCommand(value: unknown): LandCommandJson | null {
	const parsed = v.safeParse(LandCommand, value);
	return parsed.success ? parsed.output : null;
}

export function readCommandVersion(value: unknown): string | null {
	const parsed = v.safeParse(VersionResponse, value);
	return parsed.success ? parsed.output.version : null;
}

/** 미확정 응답을 반영 성공이나 확인 요청으로 읽지 않는다. */
export function readLandCommandResponse(value: unknown): LandCommandResponseJson | null {
	const parsed = v.safeParse(LandResponse, value);
	return parsed.success ? parsed.output : null;
}
