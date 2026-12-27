/** 워크트리별 따라잡기 기록과 호출자가 읽는 요약. 파일 본문은 Git과 작업 사본에만 둔다. */
import * as v from 'valibot';
import { ObjectName, WritePath } from './write.values.ts';

const kind = v.picklist(['text', 'delete', 'binary', 'rename']);

/** 이름 바꾸기는 관련된 모든 이름을 한 항목으로 고른다. 최종본은 폴더 하나가 한 항목이고 path는 그 안의 기록이다. */
export type CatchupItem = { path: string; kind: v.InferOutput<typeof kind> };

/** 사용자가 치워야 할 파일이다. oid는 되돌릴 원문의 Git 객체이고, 원래 없던 파일이면 null이다. */
export type StoppedFile = { path: string; oid: string | null };

/** 미해결 목록이 비어도 명시적으로 저장하거나 그만두기 전에는 감시하지 않는다. */
export type CatchupReport = {
	head: string;
	active: boolean;
	unresolved: CatchupItem[];
	problem: null | 'invalid' | 'conflict' | 'journal' | 'external' | 'ignored' | 'markers' | 'unresolved' | 'inactive' | 'library';
	/** external이 파일이 아니라 스테이징 때문이다. */
	staged?: boolean;
	/** external과 ignored에서 찾은 파일이다. 찾지 못하면 싣지 않는다. */
	paths?: StoppedFile[];
	/** external의 paths가 되돌릴 원문 없이 작업 사본 밖으로 옮기기만 하면 풀린다. */
	move?: boolean;
	/** 충돌을 푸는 중에 충돌 항목 밖에서 바뀐 경로다. 저장에 함께 담기며 작업을 막지 않는다. */
	edited?: string[];
	/** 그만두며 되돌린 파일에 있던 사용자의 편집을 담은 보관 커밋이다. */
	kept?: KeptEdits;
	/** library의 까닭이다. */
	stranded?: Stranded;
};

/** 커밋 안에서는 catchup-abort/ 아래에 원래 경로로 둔다. */
export type KeptEdits = { ref: string; commit: string; paths: string[] };

/**
 * 한쪽에서 지운 참고를 다른 쪽이 써서, 합치면 참고 목록을 읽을 수 없다. uses는 지운 참고마다 하나이고 by는 지운 쪽, users는 쓰는 곳의 이름이다.
 * chosen은 충돌에서 고른 항목만 그 참고를 쓴다는 뜻이다. 쓰는 곳을 찾지 못하면 issues에 검사가 짚은 파일을 싣는다.
 */
export type Stranded = {
	uses: { by: 'live' | 'experiment'; title: string; users: string; chosen: boolean }[];
	issues: string[];
};

/** 합친 커밋으로 브랜치를 옮기기 전에 부른다. conflicts는 사용자가 고른 충돌 파일이다. 실험이 못 쓰게 되면 그 까닭을, 괜찮으면 null을 준다. */
export type CheckMerged = (commit: string, conflicts: readonly string[]) => Promise<Stranded | null>;

/** current는 작업 사본의 삭제도 확정한다. force는 표시가 남은 글을 허용할 뿐이다. */
export type CatchupChoice = { path: string; choice?: 'current' | 'ours' | 'theirs' | ('ours' | 'theirs')[]; force?: boolean };

const path = v.pipe(v.string(), v.check((name) => WritePath.parse(name) !== null));
const oid = v.string();
const entry = v.nullable(v.strictObject({ mode: v.picklist(['100644', '100755']), oid }));
const image = v.strictObject({ path, entry });
const item = v.strictObject({
	path, kind,
	files: v.array(v.strictObject({ path, base: entry, ours: entry, theirs: entry })),
	resolved: v.nullable(v.array(image))
});
const schema = v.strictObject({
	version: v.literal(1), ref: v.string(), ours: oid, theirs: oid, changes: v.array(image), items: v.array(item),
	// begin은 첫 병합 결과를 쓰는 중이다. edit일 때만 작업 사본을 그대로 두고 편집을 받는다.
	step: v.union([
		v.literal('begin'), v.literal('edit'),
		// edits는 해결 저장이 충돌 항목과 함께 담은 다른 편집이다.
		v.strictObject({ commit: oid, edits: v.optional(v.array(image)) }),
		// left는 무시된 로컬 파일이라 되돌리지 않고 제자리에 두는 충돌 경로다.
		v.strictObject({ abort: v.array(image), left: v.optional(v.array(path)) }),
		v.strictObject({ resolve: path, before: v.array(image) })
	])
});

/** null은 이 경로의 파일이 없다는 뜻이다. */
export type CatchupImage = v.InferOutput<typeof image>;
/** 이 파일의 모든 옛 이름과 새 이름을 고정한 두 부모와 대조할 수 있다. */
export type Conflict = v.InferOutput<typeof item>;
/** commit 단계에서만 브랜치가 두 끝 중 한 곳에 있을 수 있다. */
export type CatchupRecord = v.InferOutput<typeof schema>;

/** 모호하거나 불완전한 목록은 일부만 적용하지 않는다. */
function samePaths(images: CatchupImage[], names: string[]): boolean {
	return images.length === names.length && images.every((file, i) => file.path === names[i]);
}

/** 두 쪽이 다르게 바꾼 최종본 하나의 파일이면 그 폴더다. */
export function finalPlace(paths: readonly string[]): string | null {
	const place = /^finals\/[^/]+\//.exec(paths[0] ?? '')?.[0];
	return place && paths.every((path) => path.startsWith(place)) ? place.slice(0, -1) : null;
}

/** 중복 키·축약 OID·다른 브랜치와 항목 범위를 벗어나거나 빠진 경로를 한꺼번에 거절한다. */
export function decodeCatchup(raw: string, format: string, ref: string): CatchupRecord | null {
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	const parsed = v.safeParse(schema, data);
	if (!parsed.success || JSON.stringify(parsed.output) !== raw) return null;
	const record = parsed.output;
	const { ours, theirs, step, changes, items } = record;
	const valid = (id: string) => ObjectName.parse(id, format) !== null;
	if (record.ref !== ref || !valid(ours) || !valid(theirs) || ours === theirs ||
		new Set(changes.map((file) => file.path)).size !== changes.length) return null;
	const names: string[] = [];
	const images = [...changes];
	for (const conflict of items) {
		const group = conflict.files.map((file) => file.path);
		const several = conflict.kind === 'rename' || (conflict.kind === 'delete' && finalPlace(group) !== null);
		if (!group.includes(conflict.path) || (!several && group.length !== 1)) return null;
		names.push(...group);
		for (const { base, ours, theirs } of conflict.files) {
			if ([base, ours, theirs].some((file) => file && !valid(file.oid))) return null;
		}
		if (conflict.resolved) {
			if (!samePaths(conflict.resolved, group) || step === 'begin') return null;
			images.push(...conflict.resolved);
		}
	}
	if (new Set(names).size !== names.length) return null;
	if (typeof step === 'object' && 'commit' in step) {
		if (!valid(step.commit) || step.commit === ours || items.some((item) => !item.resolved)) return null;
		if (step.edits) {
			const paths = new Set(step.edits.map((file) => file.path));
			if (!items.length || !paths.size || paths.size !== step.edits.length || names.some((name) => paths.has(name))) return null;
			images.push(...step.edits);
		}
	} else if (!items.length) return null;
	else if (typeof step === 'object' && 'abort' in step) {
		// 충돌 경로는 되돌리거나 제자리에 두거나 둘 중 하나다. 어느 쪽에도 없으면 잘린 기록이다.
		const { abort, left = [] } = step;
		const listed = [...abort.map((file) => file.path), ...left];
		const paths = new Set(listed);
		const known = new Set([...names, ...changes.map((file) => file.path)]);
		if (paths.size !== listed.length || listed.some((name) => !known.has(name)) || names.some((name) => !paths.has(name)) ||
			left.some((name) => !names.includes(name)) || (step.left && !left.length)) return null;
		images.push(...step.abort);
	} else if (typeof step === 'object' && 'resolve' in step) {
		const choice = items.find((item) => item.path === step.resolve);
		if (!choice?.resolved || !samePaths(step.before, choice.files.map((file) => file.path))) return null;
		images.push(...step.before);
	}
	if (images.some((file) => file.entry && !valid(file.entry.oid))) return null;
	return record;
}
