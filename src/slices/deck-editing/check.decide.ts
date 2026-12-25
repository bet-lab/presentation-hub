// 읽기·쓰기에 공통인 덱 검사. 멈춤점 차례, range 안, range[0] 과 같은 멈춤점, 구간 id 겹침, 장면 칸, 덧씌운 값을 본다.
// 모습에 거는 검사는 쓰는 모습과 쓰지 않는 버전에 똑같이 건다.
import {
	KeptShape, KeptTake, PartSegment, StandaloneSegment, Unset, type Beat, type Deck, type Segment, type SegmentBody
} from './deck.model.ts';
import {
	AdjustedFieldMissing,
	BeatAtRangeStart,
	BeatOrder,
	BeatOutOfRange,
	DeckAccepted,
	DeckRejected,
	DuplicateSegmentId,
	KeptFieldsDiffer,
	KeptLook,
	MissingProp,
	PartAdjustDiffers,
	PartCanvasDiffers,
	SceneVersionNewer,
	UnknownProp,
	UnknownScene,
	UsedLook,
	WrongPropValue,
	type DeckError,
	type DeckWarning,
	type LookPlace
} from './issue.model.ts';
import { Position, type Canvas } from './progress.values.ts';
import { PropPath, type Props, type FieldName, type PropValue } from './props.values.ts';
import {
	BeatField,
	BooleanField,
	VariantField,
	type DeclaredField,
	ColorField,
	ListField,
	MediaField,
	NumberField,
	SelectField,
	TextField,
	type Field,
	type SceneMeta,
	type SceneMetas
} from './scene-meta.model.ts';

const bodyOf = (segment: Segment): SegmentBody => {
	if (segment instanceof StandaloneSegment || segment instanceof PartSegment) return segment.body;
	const unreachable: never = segment;
	return unreachable;
};

/** 멈춤점은 range[0] 보다 크고 range[1] 이하이며, 앞 멈춤점보다 크다 */
const beatErrors = (body: SegmentBody, look: LookPlace): DeckError[] => {
	const errors: DeckError[] = [];
	let previous: Beat | null = null;
	for (const [beat, at] of Position.each(body.beats)) {
		if (previous !== null && !beat.at.isAfter(previous.at)) errors.push(new BeatOrder(look, at));
		if (body.range.startsAt(beat.at)) errors.push(new BeatAtRangeStart(look, at));
		else if (!body.range.contains(beat.at)) errors.push(new BeatOutOfRange(look, at, body.range));
		previous = beat;
	}
	return errors;
};

/** 뒤 구간이 앞 구간과 같은 id 를 가지면 뒤 구간을 가리킨다 */
const duplicateIds = (bodies: readonly (readonly [SegmentBody, Position])[]): DeckError[] => {
	const errors: DeckError[] = [];
	for (const [body, at] of bodies) {
		const first = bodies.find(([other]) => other.id.equals(body.id));
		if (first !== undefined && first[1] !== at) errors.push(new DuplicateSegmentId(at, first[1], body.id));
	}
	return errors;
};

/** 값 하나를 그 칸의 선언으로 본다. 목록은 항목마다 들어간다 */
const valueErrors = (field: Field, value: PropValue, body: SegmentBody, look: LookPlace, path: PropPath): DeckError[] => {
	if (field instanceof ListField) {
		const items = value.items();
		if (items === null) return [new WrongPropValue(look, path, field)];
		return Position.each(items).flatMap(([item, at]) => valueErrors(field.item, item, body, look, path.item(at)));
	}
	if (field instanceof VariantField) {
		const props = value.asProps();
		if (props === null) return [new WrongPropValue(look, path, field)];
		const tag = props.get(field.tag);
		if (tag === null) return [new MissingProp(look, path.child(field.tag), body.scene)];
		const selected = field.cases.find((option) => tag.isName(option.name));
		if (!selected) return [new WrongPropValue(look, path.child(field.tag), field.selector)];
		return propErrors(body, look, props, selected.fields, path, field.tag);
	}
	if (field instanceof BeatField) return value.isBeat(body.beats) ? [] : [new WrongPropValue(look, path, field)];
	if (field instanceof TextField) return value.isText() ? [] : [new WrongPropValue(look, path, field)];
	if (field instanceof BooleanField) return value.isBoolean() ? [] : [new WrongPropValue(look, path, field)];
	if (field instanceof MediaField) return value.isMediaRef() ? [] : [new WrongPropValue(look, path, field)];
	if (field instanceof NumberField) return field.bounds.admits(value) ? [] : [new WrongPropValue(look, path, field)];
	if (field instanceof ColorField || field instanceof SelectField) {
		return field.choices.admits(value) ? [] : [new WrongPropValue(look, path, field)];
	}
	const unreachable: never = field;
	return unreachable;
};

/** 선언한 칸은 모두 있어야 하고 값이 맞아야 한다. 선언에 없는 열쇠는 오타로 본다 */
const propErrors = (
	body: SegmentBody, look: LookPlace, props: Props, fields: readonly DeclaredField[], parent?: PropPath, tag?: FieldName
): DeckError[] => {
	const errors: DeckError[] = [];
	for (const declared of fields) {
		const path = parent?.child(declared.name) ?? PropPath.field(declared.name);
		const value = props.get(declared.name);
		// 결함이 아주 많을 수 있어 인자로 펼치지 않고 하나씩 넣는다
		const found = value === null ? [new MissingProp(look, path, body.scene)] : valueErrors(declared.field, value, body, look, path);
		for (const error of found) errors.push(error);
	}
	for (const name of props.names()) {
		if (tag?.equals(name) || fields.some((field) => field.name.equals(name))) continue;
		errors.push(new UnknownProp(look, parent?.child(name) ?? PropPath.field(name), body.scene));
	}
	return errors;
};

/**
 * 모습이 가리키는 장면으로 본다. 없는 장면이나 장면보다 새 판의 구간은 경고만 내고, 낮은 판의 구간은
 * 장면 모듈의 migrate 를 부르는 stage 가 옮기므로 칸을 보지 않는다.
 */
const sceneFindings = (body: SegmentBody, scene: SceneMeta | null, look: LookPlace): (DeckError | DeckWarning)[] => {
	if (scene === null) return [new UnknownScene(look, body.scene)];
	if (body.sceneVersion.isNewerThan(scene.version)) {
		return [new SceneVersionNewer(look, body.scene, body.sceneVersion, scene.version)];
	}
	if (body.sceneVersion.isOlderThan(scene.version)) return [];
	return propErrors(body, look, body.props, scene.fields);
};

/** 덧씌운 값이 가리키는 칸이 내용에 있는지. 낮은 판의 구간은 옮긴 뒤의 칸을 알 수 없어 보지 않는다 */
const adjustWarnings = (body: SegmentBody, scene: SceneMeta | null, look: LookPlace): DeckWarning[] => {
	if (scene !== null && body.sceneVersion.isOlderThan(scene.version)) return [];
	return body.adjust.missingIn(body.props).map((item) => new AdjustedFieldMissing(look, item));
};

const isPropError = (found: DeckError | DeckWarning): boolean =>
	found instanceof MissingProp || found instanceof UnknownProp || found instanceof WrongPropValue;

/**
 * 쓰지 않는 버전은 남길 때의 장면으로 본다. 그때의 장면이 세대에 없으면 지금 장면으로 보되, 그사이 칸이 바뀌었을 수 있으므로
 * 맞지 않는 칸은 버전마다 경고 하나로 알린다.
 */
const keptFindings = ({ body, madeAt }: KeptTake, scenes: SceneMetas, look: KeptLook): (DeckError | DeckWarning)[] => {
	const then = madeAt instanceof Unset ? null : scenes.find(body.scene.pinnedTo(madeAt));
	const scene = then ?? scenes.find(body.scene);
	const found = sceneFindings(body, scene, look);
	const unsure = !(madeAt instanceof Unset) && then === null && found.some(isPropError);
	return [...beatErrors(body, look), ...(unsure ? [new KeptFieldsDiffer(look, body.scene)] : found), ...adjustWarnings(body, scene, look)];
};

const segmentFindings = (segment: Segment, scenes: SceneMetas, at: Position): (DeckError | DeckWarning)[] => {
	const body = bodyOf(segment);
	const scene = scenes.find(body.scene);
	const look = new UsedLook(at);
	const takes = segment instanceof StandaloneSegment ? Position.each(segment.takes) : [];
	return [
		...beatErrors(body, look),
		...sceneFindings(body, scene, look),
		...adjustWarnings(body, scene, look),
		...takes.flatMap(([take, place]) => (take instanceof KeptTake ? keptFindings(take, scenes, new KeptLook(at, place)) : []))
	];
};

/** 이어진 구간은 같은 part 의 바로 앞 구간과 같은 비율, 같은 값으로 그려야 화면이 튀지 않는다 */
const partWarnings = (deck: Deck): DeckWarning[] => {
	const drawnOn = (body: SegmentBody): Canvas => (body.made instanceof KeptShape ? body.made.canvas : deck.canvas);
	const last = new Map<string, readonly [SegmentBody, Position]>();
	return Position.each(deck.segments).flatMap(([segment, at]) => {
		if (!(segment instanceof PartSegment)) return [];
		const { body, part } = segment;
		const before = last.get(part.text);
		last.set(part.text, [body, at]);
		if (before === undefined) return [];
		const [other, place] = before;
		return [
			...(drawnOn(body).equals(drawnOn(other)) ? [] : [new PartCanvasDiffers(at, place, part)]),
			...(body.adjust.equals(other.adjust) ? [] : [new PartAdjustDiffers(at, place, part)])
		];
	});
};

/** 덱을 장면 메타로 검사한다. 오류가 하나라도 있으면 거절하고, 없으면 경고와 함께 받는다 */
export function checkDeck(deck: Deck, scenes: SceneMetas): DeckAccepted | DeckRejected {
	const found: (DeckError | DeckWarning)[] = [
		...Position.each(deck.segments).flatMap(([segment, at]) => segmentFindings(segment, scenes, at)),
		...duplicateIds(Position.each(deck.segments.map(bodyOf))),
		...partWarnings(deck)
	];
	const errors: DeckError[] = [];
	const warnings: DeckWarning[] = [];
	for (const item of found) {
		if (
			item instanceof UnknownScene || item instanceof KeptFieldsDiffer || item instanceof SceneVersionNewer ||
			item instanceof AdjustedFieldMissing || item instanceof PartCanvasDiffers || item instanceof PartAdjustDiffers
		) warnings.push(item);
		else errors.push(item);
	}
	return errors.length === 0 ? new DeckAccepted(warnings) : new DeckRejected(errors);
}
