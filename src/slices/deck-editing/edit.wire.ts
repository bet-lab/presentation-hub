// 연산 인자의 모양만 읽는다. 칸·멈춤점·전환·파일 판은 여기서 재정의하지 않고 결과 덱에서 검사한다.
import * as v from 'valibot';
import { InvalidValue, PartName, SceneId, SegmentId } from './deck-id.values.ts';
import {
	CannotSplit, Duplicate, DuplicateRedrawn, HasTakes, Insert, InvalidCopies, InvalidParts, LinkedSegment, MixedFit, MoveSegments, NoCanvas, NoPart,
	NotABeat, OtherScene, OutsideDeck, Remove, RepeatedSegment, Restore, RestoreDeck, RestoreSegment, SegmentGone, SegmentsGone, SetAdjust, SetBeats, SetCanvas, SetDeck, SetEnter, SetEnters, SetFit,
	SetFrame, SetLinks, SetNotes, SetProps, SetRange, SetSkip, Split, SpreadAdjust, SwapScene, UnlinkPart, WrongShift, type Edit, type Refusal, type Revision
} from './edit.model.ts';
import { TextEdits } from './emphasis.values.ts';
import { Fields, Slot } from './edit.values.ts';
import { ListShift, Spread } from './overlay.values.ts';
import { Canvas, Progress } from './progress.values.ts';
import { Props } from './props.values.ts';
import type { SceneMetas } from './scene-meta.model.ts';

type Errors = { ok: false; errors: { rule: string; path: string; message: string }[] };
const fail = (rule: string, path: string, message: string): Errors => ({ ok: false, errors: [{ rule, path, message }] });

// 장면 판을 옮긴 뒤에도 나눈 구간을 검사할 때와 같은 열쇠를 대조한다.
export function linkedFields(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) {
	return new Fields(a).linksWith(new Fields(b));
}

export function refusalJson(refused: Refusal): Errors {
	if (refused instanceof SegmentGone) return fail('segment-not-found', '/id', `슬라이드를 찾을 수 없다. ${refused.id.text}`);
	if (refused instanceof SegmentsGone) {
		return fail('segment-not-found', '/ids', `슬라이드를 찾을 수 없다. ${refused.ids.map(({ text }) => text).join(', ')}`);
	}
	if (refused instanceof OutsideDeck) return fail('invalid-position', '/index', '슬라이드를 넣을 위치가 덱 밖이다');
	if (refused instanceof NoPart) return fail('no-part', `/segments/${refused.at.index}/part`, '이어진 슬라이드가 없다');
	if (refused instanceof CannotSplit) return fail('cannot-split', `/segments/${refused.at.index}/scene`, '이어 가기를 선언한 장면만 나눌 수 있다');
	if (refused instanceof HasTakes) {
		return fail('has-takes', `/segments/${refused.at.index}/takes`,
			'버전이 여러 개인 슬라이드는 나눌 수 없습니다. 쓰지 않는 버전을 삭제하거나, 슬라이드를 복제해 그 사본을 나누세요.');
	}
	if (refused instanceof NotABeat) return fail('not-a-beat', `/segments/${refused.at.index}/beats`, '나눌 위치가 이 슬라이드의 멈춤 지점에 없다');
	if (refused instanceof InvalidParts) return fail('invalid-part', '/part', '원래 연결과 겹치지 않는 새 이름을 연결마다 하나씩 준다');
	if (refused instanceof InvalidCopies) return fail('invalid-copy', '/ids', '복사할 슬라이드마다 원본과 다른 새 id를 하나씩 준다');
	if (refused instanceof RepeatedSegment) return fail('repeated-segment', '/ids', `같은 슬라이드를 두 번 골랐다. ${refused.id.text}`);
	if (refused instanceof NoCanvas) return fail('no-canvas', `/segments/${refused.at.index}/canvas`, '덱과 같은 비율로 만든 슬라이드라 맞춤을 고를 수 없다');
	if (refused instanceof MixedFit) return fail('mixed-fit', `/segments/${refused.at.index}/canvas`, '이어진 슬라이드는 맞춤을 한 가지로 고른다');
	if (refused instanceof OtherScene) return fail('other-scene', `/segments/${refused.at.index}/scene`, '장면과 장면 버전이 같은 슬라이드에만 값을 적용한다');
	if (refused instanceof WrongShift) return fail('list-mismatch', '/list', '끼우거나 빼거나 옮긴 항목이 새 내용의 목록과 맞지 않는다');
	if (refused instanceof LinkedSegment) return fail('linked-segment', '/id', `이어진 슬라이드는 함께 되돌린다. ${refused.id.text}`);
	const unreachable: never = refused;
	return unreachable;
}

const target = v.pipe(v.unknown(), v.transform(SegmentId.parse), v.custom<SegmentId>((value) => value instanceof SegmentId));
const targets = v.pipe(v.array(target), v.minLength(1), v.check((ids) => new Set(ids.map(({ text }) => text)).size === ids.length));
const place = v.pipe(v.unknown(), v.transform(Slot.parse), v.custom<Slot>((value) => value instanceof Slot));
const part = v.pipe(v.unknown(), v.transform(PartName.parse), v.custom<PartName>((value) => value instanceof PartName));
const canvas = v.pipe(
	v.strictObject({ w: v.unknown(), h: v.unknown() }),
	v.transform(({ w, h }) => Canvas.parse(w, h)),
	v.custom<Canvas>((value) => value instanceof Canvas)
);
const shift = v.pipe(v.unknown(), v.transform(ListShift.parse), v.custom<ListShift>((value) => value instanceof ListShift));
const props = v.pipe(v.unknown(), v.transform(Props.parse), v.custom<Props>((value) => value instanceof Props));
const required = v.nonOptional(v.unknown());
const action = v.variant('kind', [
	v.strictObject({ kind: v.literal('insert'), id: target, index: place, side: v.optional(v.picklist(['before', 'after'])), scene: v.string(), seed: required, props: required }),
	v.strictObject({ kind: v.literal('move'), ids: targets, index: place, side: v.optional(v.picklist(['before', 'after'])) }),
	v.strictObject({
		kind: v.literal('duplicate'), index: place, ids: v.array(target), parts: v.array(part),
		clip: v.strictObject({ deckId: v.string(), canvas: v.optional(required), sections: v.optional(v.array(required)), cutSections: v.optional(v.array(v.string())), segments: v.array(required) }),
		redraw: v.optional(v.literal(true))
	}),
	v.strictObject({ kind: v.literal('remove'), ids: targets }),
	v.strictObject({ kind: v.literal('setSkip'), ids: targets, skip: v.nullable(v.literal(true)) }),
	v.strictObject({ kind: v.literal('split'), id: target, at: v.number(), newId: target, part: v.optional(part) }),
	v.strictObject({ kind: v.literal('unlinkPart'), id: target }),
	v.strictObject({
		kind: v.literal('setProps'), id: target, props, list: v.optional(shift),
		edits: v.optional(v.strictObject({ at: v.string(), tail: v.optional(v.string()), steps: v.array(v.strictObject({
			start: v.pipe(v.number(), v.safeInteger()), end: v.pipe(v.number(), v.safeInteger()), insert: v.string()
		})) }))
	}),
	v.strictObject({ kind: v.literal('setMarks'), id: target, marks: v.nullable(v.array(required)) }),
	v.strictObject({ kind: v.literal('setLinks'), id: target, links: v.array(required) }),
	v.strictObject({ kind: v.literal('setAdjust'), id: target, adjust: v.nullable(v.array(required)) }),
	v.strictObject({
		kind: v.literal('spreadAdjust'), id: target, ids: v.array(target),
		items: v.pipe(v.array(v.strictObject({
			place: v.strictObject({ at: v.string(), text: v.optional(v.string()), tag: v.optional(v.string()), of: v.optional(v.number()) }),
			values: v.nullable(v.strictObject({
				font: v.optional(required), size: v.optional(required), weight: v.optional(required), align: v.optional(required),
				move: v.optional(required), width: v.optional(required), cols: v.optional(required), swap: v.optional(required)
			}))
		})), v.minLength(1))
	}),
	v.strictObject({ kind: v.literal('swapScene'), id: target, scene: v.string() }),
	v.strictObject({ kind: v.literal('setBeats'), id: target, beats: required }),
	v.strictObject({ kind: v.literal('setRange'), id: target, range: required }),
	v.strictObject({ kind: v.literal('setEnter'), id: target, enter: required }),
	v.strictObject({ kind: v.literal('setEnters'), items: v.pipe(v.array(v.strictObject({ id: target, enter: required })), v.minLength(1)) }),
	v.strictObject({ kind: v.literal('setNotes'), id: target, notes: required }),
	v.strictObject({ kind: v.literal('setFrame'), id: target, source: v.optional(required), pageFrame: v.optional(required) }),
	v.strictObject({
		kind: v.literal('setDeck'), runs: v.optional(required), title: v.optional(required), theme: v.optional(required),
		pageFrame: v.optional(required), footer: v.optional(required), firstPage: v.optional(required), type: v.optional(required),
		language: v.optional(required)
	}),
	v.strictObject({ kind: v.literal('setCanvas'), canvas, redraw: v.array(target) }),
	v.strictObject({ kind: v.literal('setFit'), keep: v.array(target), redraw: v.array(target) }),
	v.strictObject({ kind: v.literal('restoreDeck'), deck: required }),
	v.strictObject({ kind: v.literal('restoreSegment'), deck: required, id: target }),
	v.strictObject({ kind: v.literal('restore'), deck: v.record(v.string(), required), expected: v.string() })
]);

export function readEdit(
	input: unknown,
	scenes: SceneMetas,
	readClip: (clip: { deckId: string; canvas?: unknown; sections?: unknown[]; cutSections?: string[]; segments: unknown[] }) => Revision | Errors,
	readVersion: (deck: unknown) => Revision | Errors,
	matches: (expected: string) => boolean
): Edit | Restore | Errors {
	const parsed = v.safeParse(action, input);
	if (!parsed.success) return {
		ok: false,
		errors: parsed.issues.map((item) => ({
			rule: 'edit-shape',
			path: (item.path ?? []).map(({ key }) => '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1')).join(''),
			message: '편집 연산의 항목이나 값이 올바르지 않다'
		}))
	};
	const op = parsed.output;
	switch (op.kind) {
		case 'restore':
			if (!matches(op.expected)) return fail('stale-inverse', '', '그 뒤 덱이 바뀌었다. 지금 덱의 편집 이력을 사용한다');
			return new Restore(new Fields(op.deck));
		case 'restoreDeck':
		case 'restoreSegment': {
			const version = readVersion(op.deck);
			if ('errors' in version) return version;
			return op.kind === 'restoreDeck' ? new RestoreDeck(version) : new RestoreSegment(version, op.id);
		}
		case 'insert':
		case 'swapScene': {
			const id = SceneId.parse(op.scene);
			const scene = id instanceof InvalidValue ? null : scenes.find(id);
			if (!scene) return fail('scene-not-found', '/scene', '현재 세대에 넣거나 교체할 장면이 없다');
			const ref = { scene: scene.id.text, sceneVersion: scene.version.value };
			if (op.kind === 'swapScene') return new SwapScene(op.id, new Fields(ref));
			return new Insert(op.index, new Fields({
				...ref, id: op.id.text, props: op.props, seed: op.seed,
				beats: scene.defaults.map((at) => ({ at: at.value }))
			}));
		}
		case 'duplicate': {
			const clip = readClip(op.clip);
			if ('errors' in clip) return clip;
			return new (op.redraw ? DuplicateRedrawn : Duplicate)(op.index, clip, op.ids, op.parts);
		}
		case 'move': return new MoveSegments(op.ids, op.index);
		case 'remove': return new Remove(op.ids);
		case 'setSkip': return new SetSkip(op.ids, new Fields({ skip: op.skip }));
		case 'split': {
			const at = Progress.parse(op.at);
			if (at instanceof InvalidValue) return fail('not-a-beat', '/at', '나눌 진행도는 0 이상 1 이하다');
			return new Split(op.id, at, op.newId, op.part ?? null);
		}
		case 'unlinkPart': return new UnlinkPart(op.id);
		case 'setProps': return new SetProps(op.id, op.props, op.list ?? null, op.edits && new TextEdits(op.edits.at, op.edits.steps, op.edits.tail));
		case 'setMarks': return new SetAdjust(op.id, new Fields({ marks: op.marks?.length ? op.marks : null }));
		case 'setLinks': return new SetLinks(op.id, new Fields({ links: op.links.length ? op.links : null }));
		case 'setAdjust': return new SetAdjust(op.id, new Fields({ adjust: op.adjust?.length ? op.adjust : null }));
		case 'spreadAdjust': return new SpreadAdjust(op.id, op.ids, op.items.map(({ place, values }) => Spread.of(place, values)));
		case 'setBeats': return new SetBeats(op.id, new Fields({ beats: op.beats }));
		case 'setRange': return new SetRange(op.id, new Fields({ range: op.range }));
		case 'setEnter': return new SetEnter(op.id, new Fields({ enter: op.enter }));
		case 'setEnters': return new SetEnters(op.items.map(({ id, enter }) => new SetEnter(id, new Fields({ enter }))));
		case 'setNotes': return new SetNotes(op.id, new Fields({ notes: op.notes }));
		case 'setFrame': return new SetFrame(op.id, new Fields({ source: op.source }), new Fields({ pageFrame: op.pageFrame }));
		case 'setDeck': return new SetDeck(new Fields({ runs: op.runs, title: op.title, theme: op.theme, pageFrame: op.pageFrame, footer: op.footer, firstPage: op.firstPage, type: op.type, language: op.language }));
		case 'setCanvas': return new SetCanvas(op.canvas, op.redraw);
		case 'setFit': return new SetFit(op.keep, op.redraw);
	}
}
