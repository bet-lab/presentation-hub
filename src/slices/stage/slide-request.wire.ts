// 발표 화면이 남기는 요청의 꼴. 허브에 보내는 것은 requests 의 요청 대상과 같고, 새로고침을 넘겨 간직하는 것은 이 문서만 읽는다.
// 허브를 새로 설치한 뒤에 옛 꼴을 읽을 수 있으므로, 맞지 않는 것은 버린다.
import * as v from 'valibot';

const count = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const size = v.pipe(v.number(), v.finite());
const codeLine = { file: v.string(), line: count };
const markSchema = v.strictObject({
	/** 글 속의 번호(①은 1) */
	n: v.pipe(count, v.maxValue(20)),
	/** 덱 캔버스의 왼쪽 위 기준 논리 px */
	region: v.strictObject({ x: size, y: size, w: size, h: size }),
	object: v.exactOptional(v.strictObject({
		name: v.string(), id: v.exactOptional(v.string()), data: v.exactOptional(v.record(v.string(), v.string())), from: v.exactOptional(v.string()),
		code: v.exactOptional(v.strictObject({
			...codeLine, nth: v.exactOptional(count), of: v.exactOptional(count), by: v.exactOptional(v.array(v.strictObject(codeLine)))
		}))
	}))
});
const spotSchema = v.strictObject({
	/** 사람이 부르는 슬라이드의 번호(1부터) */
	slide: count,
	segment: v.string(),
	/** 멈춤점의 진행도. 도착 화면이면 적지 않는다 */
	beat: v.exactOptional(size)
});
const draftSchema = v.strictObject({
	spot: spotSchema, text: v.string(), marks: v.array(markSchema),
	/** 이 탭에서만 간직한다. 마지막 전송이 저장됐을 수 있어 다시 보내기 전에 확인할 글이다. */
	uncertain: v.exactOptional(v.literal(true)),
	/** 이 탭에서만 간직한다. 다시 고른 번호와 아직 옛 그림에 있는 번호를 구별한다. */
	pictures: v.exactOptional(v.record(v.string(), v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))))
});
const heldSchema = v.strictObject({ draft: draftSchema, problem: v.nullable(v.string()) });
const sentSchema = v.strictObject({
	spot: spotSchema, id: v.string(), status: v.picklist(['open', 'doing', 'done']), reply: v.nullable(v.string()),
	/** 사람이 알림을 닫았다. 완료되면 다시 알린다 */
	muted: v.boolean()
});
const placeSchema = v.strictObject({ segment: v.string(), progress: size });
const editSchema = v.strictObject({
	/** 고치기 시작한 판. 그 뒤에 바뀌었으면 저장하지 않는다 */
	id: v.string(), etag: v.string(), before: v.string(),
	at: v.string(), segment: v.nullable(v.string()),
	/** 고치던 글 */
	text: v.string()
});
const deskSchema = v.strictObject({
	draft: v.nullable(draftSchema), open: v.boolean(), held: v.array(heldSchema), sent: v.array(sentSchema), place: v.nullable(placeSchema),
	parked: v.exactOptional(v.array(draftSchema)), edits: v.exactOptional(v.array(editSchema)),
	/** 좁은 화면에서 목록만 펴고 글을 고치던 중이었다 */
	listing: v.exactOptional(v.literal(true))
});

/** 요청이 가리키는 슬라이드와 멈춤점 */
export type SpotJson = v.InferOutput<typeof spotSchema>;
/** 글의 번호 하나가 가리키는 자리와 물체 */
export type RequestMarkJson = v.InferOutput<typeof markSchema>;
/** 아직 보내지 않은 요청 */
export type DraftJson = v.InferOutput<typeof draftSchema>;
/** 칸에서 내려 둔 요청. 남기지 못했으면 까닭이 있고, 다른 것을 쓰려고 비켜 둔 것이면 null 이다 */
export type HeldJson = v.InferOutput<typeof heldSchema>;
/** 남긴 요청과 마지막으로 읽은 상태, 에이전트의 답 */
export type SentJson = v.InferOutput<typeof sentSchema>;
/** 목록에서 고치던 요청 */
export type EditJson = v.InferOutput<typeof editSchema>;
/** 덱 안의 한 자리. 덱이 바뀌어도 알아보도록 번호 대신 구간의 id 와 진행도로 적는다 */
export type PlaceJson = v.InferOutput<typeof placeSchema>;
/** 문서를 다시 불러도 간직하는 것. place 는 새 내용을 열 자리다 */
export type DeskJson = v.InferOutput<typeof deskSchema>;

const parsed = (text: string | null): unknown => {
	try {
		return text === null ? null : JSON.parse(text);
	} catch {
		return null;
	}
};

/** 간직한 것을 읽는다. 없거나 꼴이 다르면 null 이다 */
export function readDesk(text: string | null): DeskJson | null {
	const read = v.safeParse(deskSchema, parsed(text));
	return read.success ? read.output : null;
}

/** 허브가 남긴 요청에 붙인 id */
export function readSavedId(body: unknown): string | null {
	const read = v.safeParse(v.object({ id: v.pipe(v.string(), v.nonEmpty()) }), body);
	return read.success ? read.output.id : null;
}

/** 요청 파일의 상태와 답 */
export function readStatus(body: unknown): Pick<SentJson, 'status' | 'reply'> | null {
	const read = v.safeParse(v.object({ status: sentSchema.entries.status, reply: v.optional(v.string(), '') }), body);
	return read.success ? { status: read.output.status, reply: read.output.reply || null } : null;
}

/** 새 요청의 권한을 따로 주지 않으면 기존 요청의 편집 권한을 따른다. */
export type RequestAccessJson = { readonly writable: boolean; readonly held: boolean; readonly canCreate?: boolean };

/** 목록과 권한 전용 응답을 함께 읽으며 권한 값의 형식이 틀리면 버린다. */
export function readAccess(body: unknown): RequestAccessJson | null {
	const read = v.safeParse(v.object({ writable: v.boolean(), held: v.optional(v.boolean(), false), canCreate: v.exactOptional(v.boolean()) }), body);
	return read.success ? read.output : null;
}

/** 목록의 한 줄. number 는 저장된 덱에서 몇 번째 슬라이드인지이고, 가리킨 구간이 없거나 찾지 못했으면 null 이다 */
export type ListedJson = {
	readonly id: string; readonly etag: string; readonly at: string; readonly text: string;
	readonly status: 'open' | 'doing' | 'done'; readonly reply: string | null;
	readonly segment: string | null; readonly beat?: number; readonly number: number | null;
};

const listSchema = v.object({
	writable: v.boolean(), held: v.optional(v.boolean(), false),
	requests: v.array(v.object({
		deck: v.nullable(v.string()), id: v.nullable(v.string()), etag: v.string(),
		// 이 판이 모르는 꼴의 요청 하나 때문에 나머지를 못 보이지 않는다
		request: v.fallback(v.nullable(v.object({
			at: v.string(), text: v.string(), status: v.picklist(['open', 'doing', 'done']), reply: v.exactOptional(v.string()),
			target: v.object({ segment: v.exactOptional(v.string()), beat: v.exactOptional(size) })
		})), null),
		place: v.fallback(v.nullable(v.object({ number: v.exactOptional(count) })), null)
	}))
});

/** 허브의 요청 목록에서 이 덱의 것만 최근 것부터 고른다. held 는 저장이 잠시 보류된 공간인지다. 꼴이 다르면 null 이다 */
export function readListed(body: unknown, deck: string): { readonly writable: boolean; readonly held: boolean; readonly rows: ListedJson[] } | null {
	const read = v.safeParse(listSchema, body);
	if (!read.success) return null;
	const { writable, held, requests } = read.output;
	return { writable, held, rows: requests.flatMap(({ deck: from, id, etag, request, place }): ListedJson[] => {
		if (from !== deck || id === null || request === null) return [];
		const { target: { segment = null, beat }, reply = null, ...rest } = request;
		return [{ id, etag, ...rest, reply, segment, ...(beat !== undefined && { beat }), number: place?.number ?? null }];
	}).toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id)) };
}

/** 답을 받고 다시 연 요청인지. 글에 이전 답이 이어져 있어 글만 고칠 수 없다. 두 머리는 requests 의 request.wire.ts 가 차례로 붙인다 */
export function isReopened(text: string): boolean {
	const again = text.lastIndexOf('\n\n[더 필요한 점]\n');
	return again > 0 && text.slice(0, again).includes('\n\n[이전 답]\n');
}

/** 거절한 답에 적힌 까닭 */
export function readMessage(body: unknown): string | null {
	const read = v.safeParse(v.object({ message: v.pipe(v.string(), v.trim(), v.nonEmpty()) }), body);
	return read.success ? read.output.message : null;
}

/** 요청을 지운 커밋. 되돌릴 때 이것을 지목한다 */
export function readCommit(body: unknown): string | null {
	const read = v.safeParse(v.object({ commit: v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/)) }), body);
	return read.success ? read.output.commit : null;
}
