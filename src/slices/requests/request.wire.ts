/** 참조 글과 파일이 같은 대상 해석기를 쓴다. 파일의 꼴과 현재 목록에서의 존재는 따로 검사한다. */
import * as v from 'valibot';
import { markName } from './object.values.ts';
import { ItemTarget, SetTarget, ThemeTarget, type ReferenceTarget } from './reference.values.ts';
import { DoingRequest, DoneRequest, OpenRequest, RequestBody, type RequestRecord } from './request.model.ts';
import { RequestId, RequestedAt, RequestText, type RequestIssueJson } from './request.values.ts';
import { checkDeckTarget, checkLibraryTarget } from './target.decide.ts';
import {
	ChangedObject, MarkOutsideCanvas, MissingBeat, MissingItem, MissingPiece, MissingScene, MissingSegment, MissingSet, MissingTheme,
	OutsideCanvas, type DeckTargetError, type ReferenceTargetError
} from './target.model.ts';
import {
	BeatAt, DeckTargets, Focus, LibraryTarget, LiveReference, Mark, MarkNumber, Marks, PickedObject, ReferenceList, Region, SceneTarget, SegmentTarget,
	type CodeJson, type ReferenceCatalogJson, type RegionJson,
	type RequestCatalogJson, type RequestScopeJson, type RequestTarget
} from './target.values.ts';

export type { RequestIssueJson, ReferenceCatalogJson, RequestCatalogJson, RequestScopeJson };

const itemFields = { item: v.string(), piece: v.exactOptional(v.string()) };
const themeFields = { theme: v.string() };
const setSchema = v.pipe(v.strictObject({ set: v.string() }), v.transform(SetTarget.parse));
const referenceSchema = v.union([
	v.pipe(v.strictObject(itemFields), v.transform(ItemTarget.parse)), setSchema,
	v.pipe(v.strictObject(themeFields), v.transform(ThemeTarget.parse))
]);

/** 복사한 참조 글과 라이브러리 요청이 공유하는 대상이다. */
export type ReferenceTargetJson = v.InferInput<typeof referenceSchema>;

/** 누른 물체다. 모르는 것은 칸을 적지 않는다. */
export type ObjectJson = { name: string; id?: string; data?: Record<string, string>; from?: string; code?: CodeJson };

/** 글의 번호(①)가 가리키는 자리다. 물체를 눌렀으면 object가 있고, 영역은 그 둘레다. */
export type MarkJson = { n: number; region: RegionJson; object?: ObjectJson };

/** 표시를 남긴 그림의 좌표계와 그 안의 표시다. */
type MarkedPicture = { canvas: { w: number; h: number }; marks: MarkJson[] };
/** 수정 범위는 바깥 대상이 정한다. 예시 장면이나 원본 그림은 같은 자리를 찾을 때만 쓴다. */
export type FocusJson = MarkedPicture & { progress?: number; scene?: string; picture?: string };
/** 실험과 같은 구간의 라이브 원본을 고정한다. */
export type LiveReferenceJson = MarkedPicture & { segment: string; beat?: number; revision: string };

/** 참조 글은 그대로 두고 요청에서만 표시를 더한다. 번호 표시는 단일 영역·물체와 섞지 않는다. */
export type RequestTargetJson = { library: true } | { set: string } | { scene: string; focus?: FocusJson } |
	{ item: string; piece?: string; focus?: FocusJson } | { theme: string; focus?: FocusJson } |
	{ segment: string; beat?: number; region?: RegionJson; object?: ObjectJson; marks?: MarkJson[]; reference?: LiveReferenceJson };

/** 파일에 작업 공간과 덱 이름은 중복 기록하지 않는다. */
export type RequestJson = { id: string; at: string; target: RequestTargetJson; text: string } & (
	{ status: 'open' | 'doing'; reply?: never } | { status: 'done'; reply: string }
);

/** 폴더를 직접 복사하면 같은 요청 id가 다른 덱에도 생긴다. 경로로 가른다. */
export type RequestLocationJson = { deck: string | null; id: string };

const ANSWERED = '\n\n[이전 답]\n';
const AGAIN = '\n\n[더 필요한 점]\n';

// 다시 열 때 이어 붙인 답과 더 필요한 점은 원래 본문에 포함하지 않는다.
export function keepsText(text: string, original: string) {
	return text === original || (text.startsWith(original + ANSWERED) && latestAsk(text) !== null);
}

/** 답이 모자란 요청을 다시 열 때의 글이다. 이전 답과 더 필요한 점을 이어 적어, 화면과 명령이 같은 파일에서 지나온 말을 모두 읽는다. */
export function continued(text: string, reply: string, more: string) {
	return text + ANSWERED + reply + AGAIN + more;
}

/** 다시 연 요청에서 마지막으로 적은 더 필요한 점이다. 다시 연 적이 없으면 null이다. */
export function latestAsk(text: string) {
	const at = text.lastIndexOf(AGAIN);
	return at > 0 && text.slice(0, at).includes(ANSWERED) ? text.slice(at + AGAIN.length) : null;
}

/** API와 검사 명령에서 같은 파일 위치와 진단을 사용한다. */
export type RequestResult = { ok: true; value: RequestJson } | { ok: false; issues: RequestIssueJson[] };

/** 대상만 검사할 때는 대상 객체의 안쪽부터 위치를 센다. */
type TargetIssue = { path: string; message: string };

/** JSON 객체가 아닌 배열과 클래스 인스턴스는 대상이 될 수 없다. */
function plainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object') return false;
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/** 참조 글과 파일 양쪽에서 임의의 추가 칸이나 잘못된 이름을 거절한다. */
function readReference(raw: unknown): ReferenceTarget | null {
	if (!plainObject(raw)) return null;
	const result = v.safeParse(referenceSchema, raw);
	return result.success ? result.output : null;
}

/** 항목 전체를 가리키면 piece 키 자체를 생략한다. */
function referenceJson(target: ReferenceTarget): ReferenceTargetJson {
	if (target instanceof ItemTarget) return { item: target.item, ...(target.piece && { piece: target.piece }) };
	if (target instanceof SetTarget) return { set: target.set };
	if (target instanceof ThemeTarget) return { theme: target.theme };
	const unreachable: never = target;
	return unreachable;
}

/** 글은 주소가 아니다. 공백을 잘라 내거나 이스케이프를 풀어 다른 이름으로 해석하지 않는다. */
export function parseReference(raw: unknown): ReferenceTargetJson | null {
	if (typeof raw !== 'string') return null;
	const parts = /^(item|set|theme):([^/]+)(?:\/([^/]+))?$/.exec(raw);
	if (!parts) return null;
	const [, prefix, id, piece] = parts;
	const target = readReference({ [prefix]: id, ...(piece !== undefined && { piece }) });
	return target && referenceJson(target);
}

/** 요청에서 가져온 표시도 전부 검사하되 참조 글에는 항목·조각·묶음·테마의 원래 주소만 쓴다. */
export function formatReference(raw: unknown): string | null {
	if (!plainObject(raw)) return null;
	const result = v.safeParse(requestReferenceSchema, raw, { abortPipeEarly: true });
	const target = result.success && result.output;
	if (!target) return null;
	if (target instanceof ItemTarget) return `item:${target.item}${target.piece ? '/' + target.piece : ''}`;
	if (target instanceof SetTarget) return `set:${target.set}`;
	if (target instanceof ThemeTarget) return `theme:${target.theme}`;
	const unreachable: never = target;
	return unreachable;
}

/** 파일과 단독 대상의 판정이 같은 위치와 문구를 돌려준다. */
function diagnostic(error: ReferenceTargetError | DeckTargetError | null): TargetIssue | null {
	if (!error) return null;
	if (error instanceof MissingItem) return { path: '/item', message: `목록에서 항목을 찾을 수 없다 (${error.target.item})` };
	if (error instanceof MissingPiece) {
		return { path: '/piece', message: `항목에서 조각을 찾을 수 없다 (${error.target.item}/${error.target.piece})` };
	}
	if (error instanceof MissingSet) return { path: '/set', message: `묶음을 찾을 수 없다 (${error.target.set})` };
	if (error instanceof MissingTheme) return { path: '/theme', message: `테마를 찾을 수 없다 (${error.target.theme})` };
	if (error instanceof MissingScene) return { path: '/scene', message: '장면 목록에서 장면을 찾을 수 없다' };
	if (error instanceof MissingSegment) return { path: '/segment', message: '가리키는 곳이 이 덱에 없다' };
	if (error instanceof MissingBeat) return { path: '/beat', message: '가리키는 진행도에서 멈추지 않는다' };
	if (error instanceof OutsideCanvas) return { path: '/region', message: '선택 영역이 이 덱의 캔버스를 벗어난다' };
	if (error instanceof ChangedObject) {
		const { target, object, mark } = error;
		const at = mark ? '/marks/' + target.marks?.rows.indexOf(mark) : '';
		const name = (mark ? markName(mark.number.value) + ' ' : '') + object.name;
		return {
			path: at + '/object/from',
			message: `${name}의 원본 자료가 바뀌었거나 사라졌습니다. 위치만 보고 수정하지 마세요. 쓴 글은 두고 현재 그림에서 다시 선택해 주세요.`
		};
	}
	if (error instanceof MarkOutsideCanvas) {
		return { path: '/marks', message: `${markName(error.mark.number.value)} 표시가 이 덱의 캔버스를 벗어난다` };
	}
	const unreachable: never = error;
	return unreachable;
}

/** 참조 글과 요청에서 항목별 조각을 같은 규칙으로 판정한다. */
function referenceIssue(target: ReferenceTarget, catalog: ReferenceCatalogJson): TargetIssue | null {
	return diagnostic(checkLibraryTarget(target, new ReferenceList(catalog)));
}

/** 저장·반영 직전의 같은 작업 공간에서 읽은 목록을 넘긴다. */
export function checkReference(raw: unknown, catalog: ReferenceCatalogJson): TargetIssue | null {
	const target = readReference(raw);
	return target ? referenceIssue(target, catalog) : { path: '', message: '참조 대상의 형식을 확인한다' };
}

const deckName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 내용 루트에서 시작하는 두 경로만 만든다. 절대 경로나 경로 조각을 인자로 받지 않는다. */
export function requestPath(deck: string | null, id: string): string | null {
	if (!RequestId.parse(id)) return null;
	if (deck === null) return `library/requests/${id}.json`;
	return typeof deck === 'string' && deckName.test(deck) ? `decks/${deck}/requests/${id}.json` : null;
}

/** 전체 상대 경로가 발급할 수 있는 이름인지 대조한다. 경로를 보정하지 않는다. */
export function parseRequestPath(file: string): RequestLocationJson | null {
	const match = /^(?:decks\/([^/]+)|library)\/requests\/([^/]+)\.json$/.exec(file);
	if (!match) return null;
	const [, deck = null, id] = match;
	return requestPath(deck, id) === file ? { deck, id } : null;
}

const regionSchema = v.pipe(
	v.strictObject({ x: v.number(), y: v.number(), w: v.number(), h: v.number() }),
	v.transform(Region.parse), v.custom<Region>((value) => value instanceof Region, '위치와 넓이가 유효한 영역을 적는다')
);
const beatSchema = v.pipe(v.number(), v.transform(BeatAt.parse),
	v.custom<BeatAt>((value) => value instanceof BeatAt, '멈춤점은 0보다 크고 1 이하인 진행도로 적는다'));
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const codeLine = { file: v.pipe(v.string(), v.nonEmpty()), line: count };
const codeSchema = v.pipe(
	v.strictObject({
		...codeLine, nth: v.exactOptional(count), of: v.exactOptional(count), by: v.exactOptional(v.array(v.strictObject(codeLine)))
	}),
	v.check(({ nth, of }) => (nth ?? 0) <= (of ?? 0) && (nth === undefined) === (of === undefined), '차례는 그 줄이 그린 수와 함께, 그 수를 넘지 않게 적는다')
);
const objectSchema = v.pipe(
	v.strictObject({
		name: v.string(), id: v.exactOptional(v.string()), data: v.exactOptional(v.record(v.string(), v.string())),
		from: v.exactOptional(v.pipe(v.string(), v.startsWith('/', '덱의 자리는 구간의 props 에서 시작하는 JSON 포인터로 적는다'))),
		code: v.exactOptional(codeSchema)
	}),
	v.transform(({ code, ...object }) => PickedObject.parse(object, code)), v.custom<PickedObject>((value) => value instanceof PickedObject, '물체의 이름을 적는다')
);
const markSchema = v.pipe(
	v.strictObject({
		n: v.pipe(v.number(), v.transform(MarkNumber.parse),
			v.custom<MarkNumber>((value) => value instanceof MarkNumber, '번호는 1부터 20까지의 정수로 적는다')),
		region: regionSchema, object: v.exactOptional(objectSchema)
	}),
	v.transform(({ n, region, object }) => new Mark(n, region, object))
);
const marksSchema = v.pipe(v.array(markSchema), v.transform((rows: Mark[]) => Marks.parse(rows)),
	v.custom<Marks>((value) => value instanceof Marks, '번호 표시는 하나 이상을 작은 번호부터, 번호마다 하나씩 적는다'));
const pictureFields = { canvas: v.strictObject({ w: v.number(), h: v.number() }), marks: marksSchema };
const positionFields = { segment: v.string(), beat: v.exactOptional(beatSchema) };
const liveSchema = v.pipe(
	v.strictObject({ ...positionFields, ...pictureFields, revision: v.string() }),
	v.transform(LiveReference.parse),
	v.custom<LiveReference>((value) => value instanceof LiveReference, '라이브 원본의 커밋과 표시 영역을 확인한다')
);
const focus = v.exactOptional(v.pipe(
	v.strictObject({
		...pictureFields, progress: v.exactOptional(v.number()), scene: v.exactOptional(v.string()), picture: v.exactOptional(v.string())
	}),
	v.transform(Focus.parse),
	v.custom<Focus>((value) => value instanceof Focus, '가리킨 그림과 진행도, 표시 영역을 확인한다')
));
const requestReferenceSchema = v.union([
	v.pipe(v.strictObject({ ...itemFields, focus }), v.transform(ItemTarget.parse)), setSchema,
	v.pipe(v.strictObject({ ...themeFields, focus }), v.transform(ThemeTarget.parse))
]);
const segmentSchema = v.pipe(
	v.strictObject({
		...positionFields, region: v.exactOptional(regionSchema), object: v.exactOptional(objectSchema),
		marks: v.exactOptional(marksSchema), reference: v.exactOptional(liveSchema)
	}),
	v.transform(SegmentTarget.parse)
);
const sceneSchema = v.pipe(v.strictObject({ scene: v.string(), focus }), v.transform(SceneTarget.parse));
const librarySchema = v.pipe(v.strictObject({ library: v.literal(true) }), v.transform(() => new LibraryTarget()));

/** 대상부터 스키마를 고르면 잘못된 진행도나 영역의 안쪽까지 위치가 남는다. */
const targetSchema = v.pipe(
	v.lazy((value) => {
		if (!plainObject(value)) return v.never();
		if (Object.hasOwn(value, 'segment')) return segmentSchema;
		if (Object.hasOwn(value, 'scene')) return sceneSchema;
		if (Object.hasOwn(value, 'library')) return librarySchema;
		return requestReferenceSchema;
	}),
	v.custom<RequestTarget>((value) => value !== null, '요청 대상의 형식을 확인한다')
);

/** 진단이 가리키는 칸의 이름을 RFC 6901 JSON 포인터로 인용한다. */
function pointer(path?: readonly { key: unknown }[]): string {
	return (path ?? []).map(({ key }) => '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1')).join('');
}

/** 적지 않은 칸과 빈 자료는 생략한다. */
const objectJson = ({ name, id, data, from, drawnBy }: PickedObject): ObjectJson => ({
	name, ...(id !== undefined && { id }), ...(data && Object.keys(data).length && { data: { ...data } }),
	...(from !== undefined && { from }), ...(drawnBy && { code: drawnBy })
});

/** 번호의 사이가 비어 있어도 원래 번호와 차례를 유지한다. */
const marksJson = (marks: Marks): MarkJson[] => marks.rows.map(({ number, region, object }) => ({
	n: number.value, region: { ...region }, ...(object && { object: objectJson(object) })
}));

/** 진행도 0과 진행도를 모르는 경우를 구별한다. */
function focusJson({ canvas, marks, progress, scene, picture }: Focus): FocusJson {
	return { canvas, marks: marksJson(marks), ...(progress !== undefined && { progress }), ...(scene && { scene }), ...(picture && { picture }) };
}

/** 라이브의 표시와 예시 그림의 위치를 원래 요청 대상과 구별해 쓴다. */
function targetJson(target: RequestTarget): RequestTargetJson {
	if (target instanceof LibraryTarget) return { library: true };
	if (target instanceof SegmentTarget) {
		const { segment, beat, region, object, marks, reference } = target;
		return {
			segment, ...(beat && { beat: beat.value }), ...(region && { region: { ...region } }), ...(object && { object: objectJson(object) }),
			...(marks && { marks: marksJson(marks) }),
			...(reference && { reference: {
				segment: reference.segment, ...(reference.beat && { beat: reference.beat.value }),
				canvas: reference.canvas, marks: marksJson(reference.marks), revision: reference.revision
			} })
		};
	}
	if (target instanceof SetTarget) return referenceJson(target);
	const address = target instanceof SceneTarget ? { scene: target.scene } : referenceJson(target);
	return { ...address, ...(target.focus && { focus: focusJson(target.focus) }) };
}

/** 파일을 읽는 단계에서도 대상과 폴더가 맞아야 한다. */
function matchesFolder(deck: string | null, target: RequestTarget): boolean {
	return target instanceof SceneTarget || (deck !== null) === (target instanceof SegmentTarget);
}

/** 작업 공간과 폴더를 먼저 확인한 뒤 그 덱의 구간과 실제 멈춤점만 찾는다. */
function targetIssue(scope: RequestScopeJson, target: RequestTarget, catalog: RequestCatalogJson): TargetIssue | null {
	if (scope.workspace !== catalog.workspace) return { path: '', message: '요청과 목록의 작업 공간이 다르다' };
	if (!matchesFolder(scope.deck, target)) return { path: '', message: '요청 폴더와 대상의 종류가 다르다' };
	if (target instanceof LibraryTarget) return null;
	const list = target instanceof SceneTarget ? '장면' : target instanceof ItemTarget || target instanceof SetTarget ? '참고' : null;
	if (list !== null && catalog.unread?.includes(list)) return { path: '', message: `${list} 목록을 읽지 못해 대상을 확인할 수 없다` };
	if (target instanceof SceneTarget && scope.deck === null) {
		return catalog.scenes.includes(target.scene) ? null : diagnostic(new MissingScene());
	}
	if (!(target instanceof SegmentTarget || target instanceof SceneTarget)) return referenceIssue(target, catalog);
	const deck = catalog.decks.find(({ id }) => id === scope.deck);
	if (!deck) return { path: '', message: '요청을 담은 덱을 찾을 수 없다' };
	return diagnostic(checkDeckTarget(target, new DeckTargets(deck, catalog.scenes)));
}

/** 화면에서 선택한 대상 하나를 검사한다. 저장할 때에는 파일과 함께 다시 검사한다. */
export function checkRequestTarget(scope: RequestScopeJson, raw: unknown, catalog: RequestCatalogJson): TargetIssue | null {
	const result = v.safeParse(targetSchema, raw, { abortPipeEarly: true, message: '요청 대상의 형식을 확인한다' });
	if (!result.success) return { path: pointer(result.issues[0].path), message: result.issues[0].message };
	return targetIssue(scope, result.output, catalog);
}

const textSchema = v.pipe(v.string(), v.transform(RequestText.parse),
	v.custom<RequestText>((value) => value instanceof RequestText, '비어 있지 않은 글을 적는다'));

/** 한 번에 여러 칸의 오류를 모으면서 허용되는 세 상태만 만든다. */
function requestSchema(location: RequestLocationJson) {
	return v.pipe(
		v.strictObject({
			id: v.pipe(v.string(), v.check((id) => id === location.id, '파일 이름과 요청 id가 다르다'),
				v.transform(RequestId.parse), v.custom<RequestId>((value) => value instanceof RequestId)),
			at: v.pipe(v.string(), v.transform(RequestedAt.parse),
				v.custom<RequestedAt>((value) => value instanceof RequestedAt, '시간대가 있는 ISO 시각을 적는다')),
			target: v.pipe(targetSchema,
				v.check((target) => matchesFolder(location.deck, target), '요청 폴더와 대상의 종류가 다르다')),
			text: textSchema,
			status: v.picklist(['open', 'doing', 'done'], '요청 상태는 open, doing, done 중 하나다'),
			reply: v.exactOptional(textSchema)
		}),
		v.forward(v.partialCheck([['status'], ['reply']], ({ status, reply }) =>
			(status === 'done') === (reply !== undefined), '완료한 요청에만 답을 반드시 적는다'), ['reply'])
	);
}

/** 상태 문자열이 모델에 남지 않게 하며 완료 상태에만 답을 넘긴다. */
function record(input: v.InferOutput<ReturnType<typeof requestSchema>>): RequestRecord {
	const body = new RequestBody(input.id, input.at, input.target, input.text);
	if (input.status === 'open') return new OpenRequest(body);
	if (input.status === 'doing') return new DoingRequest(body);
	if (input.reply === undefined) throw new Error('완료 답 검사를 통과한 요청에 답이 없다');
	return new DoneRequest(body, input.reply);
}

/** 설계 8.6절의 키 순서와 상태별 답의 유무를 보존한다. */
function requestJson(request: RequestRecord): RequestJson {
	const { id, at, target, text } = request.body;
	const body = { id: id.value, at: at.value, target: targetJson(target), text: text.value };
	if (request instanceof OpenRequest) return { ...body, status: 'open' };
	if (request instanceof DoingRequest) return { ...body, status: 'doing' };
	if (request instanceof DoneRequest) return { ...body, status: 'done', reply: request.reply.value };
	const unreachable: never = request;
	return unreachable;
}

/** 파일과 각 필드의 형식을 먼저 확인한다. 저장과 반영 후보는 같은 판의 대상을 이어서 확인한다. */
function parseFile(file: string, raw: unknown, current?: { workspace: string | null; catalog: RequestCatalogJson }): RequestResult {
	const location = parseRequestPath(file);
	if (!location) return { ok: false, issues: [{ file, path: '', rule: 'request-path', message: '요청 파일의 경로와 id를 확인한다' }] };
	const result = v.safeParse(requestSchema(location), raw, { abortPipeEarly: true, message: '이 칸의 형식을 확인한다' });
	if (!result.success) return { ok: false, issues: result.issues.map((issue) => ({
		file, rule: 'request-shape', message: issue.type === 'strict_object' && issue.expected === 'never'
			? '지원하지 않는 항목입니다. 허브를 업데이트한 뒤 다시 여세요.' : issue.message,
		path: pointer(issue.path)
	})) };
	const request = record(result.output);
	if (current) {
		const issue = targetIssue({ workspace: current.workspace, deck: location.deck }, request.body.target, current.catalog);
		if (issue) return { ok: false, issues: [{ file, path: '/target' + issue.path, rule: 'request-target', message: issue.message }] };
	}
	return { ok: true, value: requestJson(request) };
}

/** UTF-8과 중복 키를 확인한 JSON을 읽는다. 대상이 사라져도 기존 요청은 목록에서 읽을 수 있다. */
export function readRequest(file: string, raw: unknown): RequestResult {
	return parseFile(file, raw);
}

/** 서버가 확인한 작업 공간과 현재 판의 목록에 대해 파일과 대상을 함께 검사한다. */
export function validateRequest(workspace: string | null, file: string, raw: unknown, catalog: RequestCatalogJson): RequestResult {
	return parseFile(file, raw, { workspace, catalog });
}

/** readRequest 또는 validateRequest가 돌려준 표준 순서의 JSON을 덱과 같은 들여쓰기와 끝 줄바꿈으로 쓴다. */
export function formatRequest(request: RequestJson): string {
	return JSON.stringify(request, null, 2) + '\n';
}
