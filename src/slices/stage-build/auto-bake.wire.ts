import * as v from 'valibot';
import { GenerationId, InvalidGenerationId } from './generation.values.ts';

// 서버와 자식이 주고받는 JSON 이다. 파일의 자리는 요청으로 고정하고 답에는 덱·매체 바이트나 경로를 담지 않는다.
const Name = v.pipe(v.string(), v.minLength(1));
const Path = v.pipe(Name, v.excludes('\0'));
// pins 는 라이브 세대가 가진 묶은 장면의 열쇠다(ManifestJson.pins). 덱에서 다시 구하면 그 뒤에 지운 버전 때문에 세대 id 가 달라진다.
// notes 가 false 면 두 파일에서 발표자 노트를 뺀다.
const Request = v.strictObject({
	hubRoot: Path, contentRoot: Path, cacheDir: Path, stagingDir: Path, id: Name, pins: v.exactOptional(v.array(Name)), notes: v.exactOptional(v.boolean())
});
export type AutoBakeRequestJson = v.InferOutput<typeof Request>;

export function readAutoBakeRequest(value: unknown, isAbsolute: (path: string) => boolean): AutoBakeRequestJson | null {
	const parsed = v.safeParse(Request, value);
	if (!parsed.success) return null;
	const { hubRoot, contentRoot, cacheDir, stagingDir } = parsed.output;
	return [hubRoot, contentRoot, cacheDir, stagingDir].every(isAbsolute) ? parsed.output : null;
}

const Hash = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const Media = v.strictObject({ ref: v.pipe(v.string(), v.regex(/^media:[0-9a-f]{64}$/)), pixels: v.boolean() });
const SegmentIds = v.pipe(v.array(Name), v.minLength(1));
const Success = v.strictObject({
	ok: v.literal(true),
	id: Name,
	title: Name,
	theme: Name,
	generationId: v.pipe(v.string(), v.check((id) => !(GenerationId.parse(id) instanceof InvalidGenerationId))),
	deckHash: Hash,
	mediaHash: Hash,
	media: v.array(Media),
	aliases: v.record(Hash, Hash),
	segmentIds: SegmentIds,
	stopSegmentIds: SegmentIds,
	canvas: v.strictObject({ w: v.literal(1280), h: v.picklist([720, 800]) }),
	hasPlaceholder: v.boolean(),
	htmlHash: Hash,
	zipHash: Hash
});
const Result = v.variant('ok', [
	Success,
	v.strictObject({ ok: v.literal(false), reason: v.picklist(['busy', 'aborted', 'failed']), message: Name })
]);
export type AutoBakeResultJson = v.InferOutput<typeof Result>;
export type BakeSelectionJson = Pick<v.InferOutput<typeof Success>, 'media' | 'aliases'>;

export function readAutoBakeResult(value: unknown, id: string): AutoBakeResultJson | null {
	const parsed = v.safeParse(Result, value);
	if (!parsed.success) return null;
	const result = parsed.output;
	if (!result.ok) return result;
	if (id !== result.id || !result.title.trim()) return null;
	// 구간마다 도착 자리가 있고, 다음 구간으로 넘어간 뒤 앞 구간의 자리가 다시 나타날 수 없다.
	const { segmentIds, stopSegmentIds, media, aliases } = result;
	if (new Set(segmentIds).size !== segmentIds.length) return null;
	const arrivals = stopSegmentIds.filter((name, i) => name !== stopSegmentIds[i - 1]);
	if (arrivals.length !== segmentIds.length || arrivals.some((name, i) => name !== segmentIds[i])) return null;
	const selected = new Set(Object.values(aliases));
	if (selected.size !== media.length || media.some(({ ref }) => !selected.delete(ref.slice('media:'.length)))) return null;
	return result;
}
