/** 최종본의 기록(final.json)과 요청 본문의 꼴이다. 파일의 형식은 docs/handbook/domain.md 에 있다. */
import * as v from 'valibot';

/** 보관한 날짜와 무작위 여덟 글자다. 서버만 짓고 다시 쓰지 않는다. */
const ID = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/;
export const isFinalId = (id: string) => ID.test(id);

const NAME_LIMIT = 60;
/** 이름으로 쓸 수 있게 다듬은 글이다. 비거나 두 줄이거나 60자를 넘으면 null이다. 눈에 보이는 글자가 없는 이름도 빈 것이다. */
export function finalName(raw: string): string | null {
	const name = raw.normalize('NFC').trim();
	return name.isWellFormed() && [...name].length <= NAME_LIMIT && /[^\p{Cf}\p{Z}]/u.test(name) && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)
		? name : null;
}
export const NAME_RULE = '최종본의 이름을 ' + NAME_LIMIT + '자까지의 한 줄로 적어 주세요.';

/** 최종본 하나를 이루는 파일이다. 그림은 확장자가 종류를 정한다. */
export const FINAL_FILES = { record: 'final.json', html: 'deck.html', deck: 'deck.json' } as const;
const COVER_TYPES = new Map([['png', 'image/png'], ['webp', 'image/webp'], ['jpg', 'image/jpeg'], ['avif', 'image/avif']]);
/** 그 종류의 그림을 둘 파일의 이름이다. 모르는 종류면 null이다. */
export function coverFile(type: string | null): string | null {
	const [extension] = [...COVER_TYPES].find(([, mime]) => mime === type) ?? [];
	return extension === undefined ? null : 'cover.' + extension;
}
/** 최종본 폴더 안의 이름이 그림이면 그 종류다. */
export const coverType = (file: string): string | null => COVER_TYPES.get(/^cover\.([a-z]+)$/.exec(file)?.[1] ?? '') ?? null;

/** 저장소 안의 경로가 허브가 만드는 최종본의 파일이면 그 최종본의 id와 파일 이름이다. */
export function finalPath(path: string): { id: string; file: string } | null {
	const [folder, id, file, ...rest] = path.split('/');
	if (folder !== 'finals' || rest.length || !id || !file || !isFinalId(id)) return null;
	return file === FINAL_FILES.record || file === FINAL_FILES.html || file === FINAL_FILES.deck || coverType(file) ? { id, file } : null;
}

const Count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const Hash = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const RecordShape = v.object({
	v: v.literal(1),
	id: v.string(),
	name: v.pipe(v.string(), v.nonEmpty()),
	made: v.pipe(v.string(), v.isoTimestamp()),
	deck: v.object({ id: v.string(), title: v.string() }),
	commit: v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)),
	html: v.object({ sha256: Hash, size: Count }),
	slides: Count,
	stops: Count
});
export type FinalRecordJson = v.InferOutput<typeof RecordShape>;
type RecordRead = { ok: true; record: FinalRecordJson; raw: object } | { ok: false; message: string };

/** 폴더의 이름과 다른 기록은 받지 않는다. raw에는 모르는 칸까지 그대로 있다. */
export function readFinalRecord(raw: unknown, id: string): RecordRead {
	const refuse = (message: string) => ({ ok: false, message }) as const;
	if (!raw || typeof raw !== 'object') return refuse('기록이 JSON 객체가 아닙니다.');
	if ('v' in raw && typeof raw.v === 'number' && raw.v > 1) return refuse('이 허브보다 새로운 버전으로 만든 최종본입니다. 허브를 갱신해 주세요.');
	const parsed = v.safeParse(RecordShape, raw);
	if (!parsed.success) return refuse('기록의 칸이 맞지 않습니다: ' + (v.getDotPath(parsed.issues[0]) ?? '전체'));
	return parsed.output.id === id ? { ok: true, record: parsed.output, raw } : refuse('기록의 id 가 폴더의 이름과 다릅니다.');
}

/** 탭으로 들여 쓰고 줄바꿈으로 끝낸다. */
export const formatFinalRecord = (record: object) => JSON.stringify(record, null, '\t') + '\n';

/** anyway는 거절한 까닭을 보고도 보관하겠다고 한 구운 파일의 sha256이다. */
const KeepShape = v.strictObject({
	deck: v.string(), etag: v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/)), name: v.string(),
	anyway: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)))
});
/** 보관 요청의 본문이다. 이름은 다듬기 전의 글이다. */
export function keepInput(raw: unknown): v.InferOutput<typeof KeepShape> | null {
	const parsed = v.safeParse(KeepShape, raw);
	return parsed.success ? parsed.output : null;
}
