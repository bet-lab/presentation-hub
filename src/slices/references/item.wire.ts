/** v1 항목의 파일 꼴과 판정 편집 경계. 원본과 조각은 한 판의 항목을 모두 읽은 뒤 결정한다. */
import * as v from 'valibot';
import { issue, jsonTree, pointer } from './file.values.ts';
import {
	Asset, Deck, Disliked, Effect, Liked, ReasonBook, Site, Taste, Undecided,
	type LibraryItem, type Opinion
} from './item.model.ts';
import { ItemId, OriginalIds, PieceId, ReasonWord } from './item.values.ts';
import { allowedReasons, nextReasons } from './marks.decide.ts';
import { missingOriginal, pieces } from './piece.decide.ts';

const text = v.string();
const name = v.pipe(text, v.check((value) => value.trim().length > 0));
const media = v.pipe(text, v.regex(/^media:[0-9a-f]{64}$/));
const color = v.pipe(text, v.hexColor());
const finite = v.pipe(v.number(), v.finite());
const positive = v.pipe(finite, v.gtValue(0));
const nonNegative = v.pipe(finite, v.minValue(0));
const proportion = v.pipe(nonNegative, v.maxValue(1));
const count = v.pipe(nonNegative, v.safeInteger());
const id = v.pipe(text, v.check((value) => ItemId.parse(value) !== null));
const timestamp = v.pipe(text, v.isoTimestamp(), v.check((value) => {
	const date = value.slice(0, 10);
	return Number.isFinite(Date.parse(value)) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
}));
const address = v.pipe(text, v.url(), v.check((value) => {
	const url = URL.parse(value);
	return url !== null && /^https?:\/\//i.test(value) && !/[\s\\]/u.test(value) && !url.username && !url.password;
}));

/** 항목의 url 칸에 적을 수 있는 웹 주소인가. */
export const isWebAddress = (value: string): boolean => v.is(address, value);

/** 꼴이 같은 낱말도 목록에 두 번 적으면 거절한다. 차례는 그대로 둔다. */
function unique(values: string[]): boolean {
	return new Set(values).size === values.length;
}

const labels = v.pipe(v.array(name), v.check(unique));
const reasonWords = v.pipe(v.array(v.pipe(text, v.check((value) => ReasonWord.parse(value) !== null))), v.check(unique));
const marks = v.pipe(v.unknown(), v.check((value) => !Array.isArray(value)), v.strictObject({
	like: v.exactOptional(v.nullable(v.boolean())),
	reasons: v.exactOptional(reasonWords),
	note: v.exactOptional(text)
}));
const patchSchema = v.pipe(v.strictObject({
	favorite: v.exactOptional(v.boolean()),
	marks: v.exactOptional(v.pipe(marks, v.minEntries(1))),
	newReasons: v.exactOptional(reasonWords)
}), v.minEntries(1));

const common = {
	v: v.literal(1),
	id,
	title: name,
	url: v.exactOptional(address),
	collected: v.strictObject({ at: timestamp, how: name }),
	tags: labels,
	favorite: v.exactOptional(v.boolean()),
	media: v.array(media),
	notes: v.exactOptional(text),
	marks: v.exactOptional(marks),
	rights: v.strictObject({ note: name, license: v.exactOptional(name) })
};

const captures = {
	captures: v.exactOptional(v.array(media)),
	recording: v.exactOptional(media),
	colors: v.exactOptional(v.array(color)),
	fonts: v.exactOptional(v.array(name))
};
const site = v.pipe(v.strictObject(captures), v.minEntries(1));
const effect = v.pipe(v.strictObject({
	...captures,
	action: v.exactOptional(name),
	use: v.exactOptional(name),
	clip: v.exactOptional(v.pipe(
		v.strictObject({ from: nonNegative, to: positive }),
		v.forward(v.check(({ from, to }) => from < to), ['to'])
	))
}), v.minEntries(1));

/** PDF에서 잰 값마다 출처와 쪽 사이의 흩어짐을 남긴다. 글이 없으면 알 수 없는 값은 생략한다. */
function measured<T extends v.GenericSchema>(value: T) {
	return v.strictObject({ value, source: v.picklist(['pdf', 'image', 'manual']), spread: nonNegative });
}

const point = { x: measured(nonNegative), y: measured(nonNegative) };
const stroke = v.strictObject({ color: measured(color), width: measured(nonNegative) });
const measurements = v.pipe(v.strictObject({
	palette: v.exactOptional(v.array(v.strictObject({
		role: v.picklist(['background', 'text', 'fill', 'accent']), color: measured(color), share: measured(proportion)
	}))),
	type: v.exactOptional(v.array(v.strictObject({
		role: name, size: measured(positive), font: v.exactOptional(measured(name)),
		weight: v.exactOptional(measured(v.pipe(positive, v.maxValue(1000))))
	}))),
	layout: v.exactOptional(v.pipe(v.strictObject({
		margins: v.exactOptional(v.strictObject({
			top: measured(nonNegative), right: measured(nonNegative),
			bottom: measured(nonNegative), left: measured(nonNegative)
		})),
		title: v.exactOptional(v.strictObject({ ...point, maxWidth: measured(positive) })),
		columns: v.exactOptional(v.strictObject({
			count: measured(v.pipe(count, v.minValue(1))), gap: measured(nonNegative)
		})),
		pageNumber: v.exactOptional(v.strictObject(point)),
		sourceLine: v.exactOptional(v.strictObject(point))
	}), v.minEntries(1))),
	chart: v.exactOptional(v.pipe(v.strictObject({
		axis: v.exactOptional(stroke),
		grid: v.exactOptional(stroke),
		bars: v.exactOptional(v.array(measured(color))),
		lines: v.exactOptional(v.array(measured(color))),
		tickFont: v.exactOptional(measured(name)),
		tabular: v.exactOptional(measured(v.boolean()))
	}), v.minEntries(1)))
}), v.minEntries(1));

const page = v.pipe(v.strictObject({
	image: media,
	overlay: v.exactOptional(media),
	text: v.exactOptional(text),
	note: v.exactOptional(text),
	width: v.exactOptional(positive),
	height: v.exactOptional(positive),
	characters: v.exactOptional(measured(count)),
	imageArea: v.exactOptional(measured(nonNegative))
}), v.check(({ width, height }) => (width === undefined) === (height === undefined)));

const deck = v.strictObject({
	maker: v.exactOptional(name),
	pdf: v.exactOptional(media),
	extraction: v.exactOptional(media),
	pages: v.pipe(v.array(page), v.nonEmpty()),
	measurements: v.exactOptional(measurements)
});
const asset = v.variant('kind', [
	v.strictObject({ kind: v.picklist(['image', 'video', 'svg']), value: media }),
	v.strictObject({ kind: v.literal('palette'), value: v.pipe(v.array(color), v.nonEmpty()) }),
	v.strictObject({ kind: v.literal('scale'), value: v.pipe(v.array(positive), v.nonEmpty()) }),
	v.strictObject({ kind: v.literal('font'), value: name })
]);
const taste = v.strictObject({
	folder: name,
	pieces: v.pipe(v.array(v.pipe(text, v.check((value) => PieceId.parse(value) !== null))), v.nonEmpty(), v.check(unique))
});
const item = v.variant('kind', [
	v.strictObject({ ...common, kind: v.literal('site'), detail: v.exactOptional(site) }),
	v.strictObject({ ...common, kind: v.literal('deck'), detail: v.exactOptional(deck) }),
	v.strictObject({ ...common, kind: v.literal('effect'), detail: v.exactOptional(effect) }),
	v.strictObject({ ...common, kind: v.literal('asset'), from: id, detail: v.exactOptional(asset) }),
	v.strictObject({ ...common, kind: v.literal('taste'), from: id, detail: v.exactOptional(taste) })
]);

/** 한 파일이 가진 모든 칸. 종류에 맞는 세부 값과 원본만 노출한다. */
export type LibraryItemJson = v.InferOutput<typeof item>;
/** 수집한 내용은 건드리지 못하는 변경 요청이다. newReasons는 이번 판정에 고른 이유 가운데 목록에 없어 함께 더할 낱말이다. */
export type ItemPatchJson = v.InferOutput<typeof patchSchema>;

/** 스키마로 확인한 값을 도메인에서 쓰기 위한 변환이다. 실패는 경계와 생성 규칙이 어긋난 결함이다. */
function checked<T>(value: T | null): T {
	if (value === null) throw new Error('항목의 값 검사가 서로 다르다.');
	return value;
}

/** 쪽과 template은 파일에 있는 차례로만 만든다. */
function modelOf(value: LibraryItemJson): LibraryItem {
	const key = checked(ItemId.parse(value.id));
	switch (value.kind) {
		case 'site': return new Site(key);
		case 'deck': return new Deck(key, value.detail?.pages.map((_, index) => PieceId.page(index)) ?? []);
		case 'effect': return new Effect(key);
		case 'asset': return new Asset(key, checked(ItemId.parse(value.from)));
		case 'taste': return new Taste(key, checked(ItemId.parse(value.from)),
			value.detail?.pieces.map((piece) => checked(PieceId.parse(piece))) ?? []);
	}
	const exhaustive: never = value;
	return exhaustive;
}

/** 검증한 파일에서 묶음, 테마와 요청에 넘길 이름만 고른다. */
export function itemPieces(value: LibraryItemJson): string[] {
	return pieces(modelOf(value)).map((piece) => piece.text);
}

type MediaRole = 'image' | 'video' | 'svg' | 'pdf' | 'extraction';

/** 메모 안의 문자열은 빼고 실제 매체 칸을 읽는다. 같은 해시라도 쓰인 위치와 용도는 합치지 않는다. */
export function itemMediaUses(value: LibraryItemJson) {
	const file = checked(ItemId.parse(value.id)).path();
	const uses: { file: string; path: string; sha256: string; role: MediaRole }[] = [];
	function add(path: string, role: MediaRole, ref?: string) {
		if (ref !== undefined) uses.push({ file, path, role, sha256: ref.slice('media:'.length) });
	}
	if (value.kind === 'site' || value.kind === 'effect') {
		add('/detail/recording', 'video', value.detail?.recording);
		value.detail?.captures?.forEach((ref, i) => add('/detail/captures/' + i, 'image', ref));
	} else if (value.kind === 'deck') {
		add('/detail/pdf', 'pdf', value.detail?.pdf);
		add('/detail/extraction', 'extraction', value.detail?.extraction);
		value.detail?.pages.forEach((entry, i) => {
			add(`/detail/pages/${i}/image`, 'image', entry.image);
			add(`/detail/pages/${i}/overlay`, 'image', entry.overlay);
		});
	} else if (value.kind === 'asset') {
		const detail = value.detail;
		if (detail && (detail.kind === 'image' || detail.kind === 'video' || detail.kind === 'svg')) {
			add('/detail/value', detail.kind, detail.value);
		}
	} else if (value.kind === 'taste') {
		// 캔버스에서 쓴 그림의 주소와 이 목록은 checkCanvases에서 대조한다.
		value.media.forEach((ref, i) => add('/media/' + i, 'image', ref));
	} else {
		const exhaustive: never = value;
		return exhaustive;
	}
	return uses;
}

/** 빠진 매체는 항목의 목록 대신 실제로 사용한 칸을 짚는다. */
function mediaIssues(file: string, value: LibraryItemJson) {
	const declared = new Set(value.media);
	return itemMediaUses(value).flatMap(({ path, sha256 }) => declared.has('media:' + sha256) ? [] : [
		issue(file, path, 'missing-media', '세부 값에서 쓴 매체를 media 목록에도 적는다.')
	]);
}

/** null과 생략은 저장할 때 구별하되, 둘 다 까닭을 고를 수 없다. */
function opinion(like: boolean | null | undefined): Opinion {
	if (like === true) return new Liked();
	if (like === false) return new Disliked();
	return new Undecided();
}

/** 잘못된 까닭을 조용히 지우지 않고 낱말마다 위치를 돌려준다. */
function marksIssues(file: string, book: ReasonBook, value: LibraryItemJson['marks'], previous?: LibraryItemJson['marks']) {
	const allowed = new Set(allowedReasons(book, opinion(value?.like)).map((word) => word.text));
	// 방향을 바꿀 때 이전 선택을 함께 보낼 수 있다. 등록된 낱말인지 먼저 본 뒤 전환 규칙이 비운다.
	if (previous) {
		for (const word of allowedReasons(book, opinion(previous.like))) allowed.add(word.text);
	}
	return value?.reasons?.flatMap((word, i) => allowed.has(word) ? [] : [
		issue(file, '/marks/reasons/' + i, 'unknown-reason', '해당 판정의 까닭 목록에서 고른다.')
	]) ?? [];
}

/** 파일 경로와 각 칸의 오류를 모으되 입력값이나 내부 예외를 메시지로 보내지 않는다. */
function formatIssues(file: string, errors: readonly v.BaseIssue<unknown>[]) {
	return errors.map((error) => {
		const path = pointer(error.path);
		if (error.expected === 'never') return issue(file, path, 'unknown-field', '허용하지 않는 칸이다.');
		if (error.path?.at(-1)?.origin === 'key') return issue(file, path, 'missing-field', '필수 칸이 빠졌다.');
		return issue(file, path, 'item-format', '항목의 칸이 정해진 형식에 맞지 않는다.');
	});
}

/** 항목 스키마는 값 변환 없이 검증만 한다. 스키마 순서로 재조립한 출력 대신 원문의 칸 순서를 쓴다. */
function validItem(file: string, raw: unknown, issues: ReturnType<typeof issue>[]): raw is LibraryItemJson {
	const result = v.safeParse(item, raw);
	if (!result.success) {
		for (const problem of formatIssues(file, result.issues)) issues.push(problem);
		return false;
	}
	if (jsonTree(raw)) return true;
	issues.push(issue(file, '', 'json', '올바른 JSON 값이어야 한다.'));
	return false;
}

/** 원본이 뒤 파일에 있어도 읽을 수 있게 원본 존재 검사만 두 번째로 미룬다. */
export function readItems(
	inputs: readonly { file: string; raw: unknown }[], book: ReasonBook | null, originals?: readonly string[]
) {
	const issues: ReturnType<typeof issue>[] = [];
	const parsed: { file: string; value: LibraryItemJson; model: LibraryItem }[] = [];
	for (const { file, raw: value } of inputs) {
		if (!validItem(file, value, issues)) continue;
		const model = modelOf(value);
		// 까닭 파일도 잘못됐으면 거기에 의존하지 않는 검사까지만 한다.
		const found = [...mediaIssues(file, value), ...(book ? marksIssues(file, book, value.marks) : [])];
		if (model.id.path() !== file) found.push(issue(file, '/id', 'item-file', '항목 id와 파일 이름이 다르다.'));
		if (!value.id.startsWith(value.kind + '-')) found.push(issue(file, '/id', 'item-kind', '항목 id와 종류가 다르다.'));
		if (value.kind === 'taste' && value.detail && value.detail.folder !== 'library/taste/' + value.id.slice('taste-'.length)) {
			found.push(issue(file, '/detail/folder', 'canvas-folder', '캔버스 폴더는 library/taste/<이름>이어야 한다.'));
		}
		if (!found.length) parsed.push({ file, value, model });
		for (const problem of found) issues.push(problem);
	}
	const sources = new OriginalIds(originals ?? parsed.map(({ value }) => value.id));
	for (const { model, file } of parsed) {
		if (missingOriginal(model, sources)) issues.push(issue(file, '/from', 'missing-original', '같은 판에 수집한 원래 항목이 없다.'));
	}
	if (issues.length) return { ok: false as const, issues };
	return { ok: true as const, value: parsed.map(({ value }) => value) };
}

/** 검사를 통과한 까닭의 차례를 보존한다. */
function chosen(list?: string[]) {
	return list?.map((word) => checked(ReasonWord.parse(word)));
}

/** 생략한 판정 칸의 기본값을 다시 보냈다면 빈 칸을 새로 기록하지 않는다. 까닭의 순서도 판정의 일부다. */
export function sameMarking(before: LibraryItemJson, after: LibraryItemJson): boolean {
	const a = before.marks;
	const b = after.marks;
	return (before.favorite ?? false) === (after.favorite ?? false) && (a?.like ?? null) === (b?.like ?? null) &&
		(a?.note ?? '') === (b?.note ?? '') && JSON.stringify(a?.reasons ?? []) === JSON.stringify(b?.reasons ?? []);
}

/** 고른 방향의 목록에만 새 이유를 잇는다. */
function withReasons(book: ReasonBook, like: boolean | null | undefined, added: readonly string[]) {
	const words = added.map((word) => checked(ReasonWord.parse(word)));
	if (like === true) return new ReasonBook([...book.likes, ...words], book.dislikes);
	return like === false ? new ReasonBook(book.likes, [...book.dislikes, ...words]) : book;
}

/** 기존 판정에서 지정한 칸만 합친다. 반전 요청에 따라온 이전 까닭은 저장하지 않는다. added는 이유 목록에 더할 낱말이다. */
export function editItem(file: string, current: LibraryItemJson, raw: unknown, book: ReasonBook) {
	const parsed = v.safeParse(patchSchema, raw);
	if (!parsed.success) return { ok: false as const, issues: formatIssues(file, parsed.issues) };
	if (!jsonTree(raw)) return { ok: false as const, issues: [issue(file, '', 'json', '올바른 JSON 값이어야 한다.')] };
	const { newReasons = [], ...patch } = parsed.output;
	const value = { ...current, ...patch };
	const like = patch.marks?.like === undefined ? current.marks?.like : patch.marks.like;
	const known = new Set(allowedReasons(book, opinion(like)).map((word) => word.text));
	if (patch.marks) {
		const updated = { ...current.marks, ...patch.marks };
		// 새 이유로 밝힌 낱말만 목록에 있는 것처럼 고를 수 있다. 밝히지 않은 낱말은 잘못 적은 것으로 보고 거절한다.
		const issues = marksIssues(file, withReasons(book, like, newReasons), updated, current.marks);
		if (issues.length) return { ok: false as const, issues };
		const reasons = nextReasons(
			opinion(current.marks?.like), opinion(updated.like), chosen(current.marks?.reasons), chosen(patch.marks.reasons)
		);
		if (reasons) updated.reasons = reasons.map((word) => word.text);
		value.marks = updated;
	}
	const unused = newReasons.flatMap((word, i) => value.marks?.reasons?.includes(word) ? [] : [
		issue(file, '/newReasons/' + i, 'unused-reason', '새 이유는 이번 판정에 고른 것만 목록에 더한다.')
	]);
	if (unused.length) return { ok: false as const, issues: unused };
	return { ok: true as const, value, added: newReasons.filter((word) => !known.has(word)) };
}
