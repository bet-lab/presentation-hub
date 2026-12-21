/** 매체와 항목의 원문은 같은 기기의 작업 사본에 남긴다. HTTP에는 고정한 판과 계획의 해시만 싣는다. */
import * as v from 'valibot';

export const HUB_COLLECT_PATH = '/api/hub/collect';
const hash = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/));
const oid = v.pipe(v.string(), v.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/), v.check((s) => !/^0+$/.test(s)));
const token = v.pipe(v.string(), v.regex(/^[a-f0-9]{32}$/));
const here = {
	branch: v.pipe(v.string(), v.maxLength(64), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), v.check((s) => s !== 'main')),
	checkout: v.strictObject({ repository: hash, commit: oid }), token
};
const command = v.variant('action', [
	v.strictObject({ action: v.literal('snapshot'), ...here }),
	v.strictObject({ action: v.literal('seal'), ...here, snapshot: hash, digest: hash }),
	v.strictObject({ action: v.literal('resume'), ...here }),
	v.strictObject({ action: v.literal('finish'), ...here }),
	v.strictObject({ action: v.literal('rollback'), ...here }),
	v.strictObject({ action: v.literal('cancel'), ...here })
]);
const reply = v.variant('state', [
	v.strictObject({ state: v.literal('snapshot'), snapshot: hash }),
	v.strictObject({ state: v.literal('ready') }),
	v.strictObject({ state: v.literal('rollback') }),
	v.strictObject({ state: v.literal('saved'), commit: oid }),
	v.strictObject({ state: v.literal('rejected'), code: v.string(), message: v.string() }),
	v.strictObject({ state: v.literal('unknown'), code: v.string(), message: v.string() })
]);
export type CollectCommand = v.InferOutput<typeof command>;
export type CollectReply = v.InferOutput<typeof reply>;

export function readCollectCommand(input: unknown): CollectCommand | null {
	const parsed = v.safeParse(command, input);
	return parsed.success ? parsed.output : null;
}

export function readCollectReply(input: unknown): CollectReply | null {
	const parsed = v.safeParse(reply, input);
	return parsed.success ? parsed.output : null;
}

// 기존 파일과 새 파일이 모두 존재할 수 있다. 중단 뒤 어느 이름이 어느 파일인지 바이트만으로 추정하지 않는다.
const stamp = v.pipe(v.string(), v.regex(/^\d+:\d+:\d+$/));
const record = v.strictObject({
	identity: v.string(), ref: v.string(), registration: hash, token, base: oid, digest: hash, next: v.nullable(oid), rollback: v.boolean(),
	entries: v.array(v.strictObject({
		prior: v.nullable(stamp), changed: v.nullable(v.string()), staged: v.nullable(stamp),
		parents: v.array(stamp)
	}))
});
export type CollectRecord = v.InferOutput<typeof record>;

export function readCollectRecord(raw: string): CollectRecord {
	const parsed = v.parse(record, JSON.parse(raw));
	if (JSON.stringify(parsed) !== raw || (parsed.rollback && parsed.next)) throw new Error('수집 기록을 확인하세요.');
	return parsed;
}

/** 라이브러리 포트에서 이미 검사한 목록 중 수집으로 바꿀 수 없는 칸과 참조만 읽는다. */
const item = v.object({
	id: v.string(), media: v.array(v.string()), from: v.exactOptional(v.string()),
	notes: v.exactOptional(v.string()), favorite: v.exactOptional(v.boolean()), marks: v.exactOptional(v.unknown()),
	detail: v.exactOptional(v.object({
		pdf: v.exactOptional(v.string()), folder: v.exactOptional(v.string()),
		pages: v.exactOptional(v.array(v.object({ note: v.exactOptional(v.string()) })))
	}))
});

export function collectedItems(input: unknown) {
	return new Map(v.parse(v.array(item), input).map((value) => ['library/items/' + value.id + '.json', value]));
}
