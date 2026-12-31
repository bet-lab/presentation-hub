// 선택·끌기는 여기까지 오지 않는다. 한 번 확정한 변경은 이전 판과 함께 하나의 후보가 된다.
import type { PartName, SegmentId } from './deck-id.values.ts';
import { KeptTake, PartSegment, StandaloneSegment, Unset, type Segment, type SegmentBody } from './deck.model.ts';
import {
	CannotSplit, Changed, Duplicate, DuplicateRedrawn, HasTakes, Insert, InvalidCopies, InvalidParts, LinkedSegment, MixedFit, MoveSegments, NoCanvas, NoPart,
	NotABeat, OtherScene, OutsideDeck, Remove, RepeatedSegment, Restore, RestoreDeck, RestoreSegment, SegmentGone, SegmentsGone, SetAdjust, SetBeats, SetCanvas, SetDeck, SetEnter, SetEnters, SetFit,
	SetFrame, SetLinks, SetNotes, SetProps, SetRange, SetSkip, Split, SpreadAdjust, SwapScene, UnlinkPart, WrongShift, type Edit, type Entry, type Refusal, type Revision
} from './edit.model.ts';
import { Fields } from './edit.values.ts';
import { Position } from './progress.values.ts';
import { CanContinue, type SceneMetas } from './scene-meta.model.ts';

const partOf = (segment: Segment): PartName | null => segment instanceof PartSegment ? segment.part : null;

const partsIn = (deck: Revision): PartName[] =>
	deck.entries.flatMap(({ segment }) => segment instanceof PartSegment ? [segment.part] : []);

/** 모든 버전의 비율에 같은 규칙을 건다. 쓰는 버전의 모습은 구간 자신이 갖는다 */
function reshaped({ segment, original }: Entry, shape: (look: Fields, made: SegmentBody['made']) => Fields): Fields {
	return shape(original, segment.body.made).eachTake((look, index) => {
		const take = segment instanceof StandaloneSegment ? segment.takes[index] : undefined;
		return take instanceof KeptTake ? shape(look, take.body.made) : look;
	});
}

/** 다른 판이나 덱에서 온 구간. 만든 비율은 받는 덱과 다를 때만 적고, 전부터 적혀 있던 맞춤은 그대로 둔다 */
function placedOn(deck: Revision, op: Duplicate | RestoreSegment, made: SegmentBody['made'], row: Fields): Fields {
	const from = op instanceof RestoreSegment ? op.version : op.clip;
	if ((made instanceof Unset ? from.canvas : made.canvas).equals(deck.canvas)) return row.madeOnDeck();
	return made instanceof Unset ? row.madeOn(from.canvas, op instanceof DuplicateRedrawn) : row;
}

/** 복사한 묶음의 첫 등장 순서로 새 이름을 하나씩 쓴다. 서로 다른 묶음을 한 이름으로 합치지 않는다 */
function copiedRows(deck: Revision, op: Duplicate): Fields[] | InvalidCopies | InvalidParts {
	const { clip, ids, parts } = op;
	const originalIds = new Set(clip.entries.map(({ segment }) => segment.body.id.text));
	if (!clip.entries.length || ids.length !== clip.entries.length || ids.some((id) => originalIds.has(id.text))) {
		return new InvalidCopies();
	}
	const counts = new Map<PartName['text'], number>();
	for (const name of partsIn(clip)) counts.set(name.text, (counts.get(name.text) ?? 0) + 1);
	const groups = [...counts].filter(([, count]) => count > 1 || !deck.id.equals(clip.id));
	const used = new Set([...partsIn(deck), ...partsIn(clip)].map((part) => part.text));
	if (groups.length !== parts.length || new Set(parts.map((part) => part.text)).size !== parts.length ||
		parts.some((part) => used.has(part.text))) return new InvalidParts();
	const renamed = new Map(groups.map(([name], index) => [name, parts[index]]));
	return clip.entries.map(({ segment, original }, index) => {
		const next = ids[index];
		if (!next) throw new Error('복사할 구간 수와 새 id 수가 다르다');
		const name = partOf(segment);
		const copied = original.asCopy(next, name ? renamed.get(name.text) ?? null : null);
		return placedOn(deck, op, segment.body.made, copied);
	});
}

/** 지금 자리에서 값만 바꾼다. 지금 없으면 그 판에서 앞에 있던 구간들 가운데 가장 뒤에 있는 것 뒤에 넣는다 */
function withPast(deck: Revision, op: RestoreSegment): Fields[] | SegmentGone | LinkedSegment {
	const { version, id } = op;
	const isTarget = ({ segment }: Entry) => segment.body.id.equals(id);
	const from = version.entries.findIndex(isTarget);
	const past = version.entries[from];
	if (!past) return new SegmentGone(id);
	const row = reshaped(past, (look, made) => placedOn(deck, op, made, look));
	const now = deck.entries.find(isTarget);
	const names = [now, past].flatMap((entry) => (entry && partOf(entry.segment)?.text) ?? []);
	const linked = deck.entries.filter((entry) => entry !== now && names.some((name) => name === partOf(entry.segment)?.text));
	/** 빠진 자리를 다른 구간이 맡았으면 겹친다. 남은 구간이 모두 그 판에서 맡던 범위 그대로인지 본다 */
	const isSame = (entry: Entry) => row.linksWith(entry.original) &&
		version.entries.some((then) => then.segment.body.id.equals(entry.segment.body.id) && then.original.coversWith(entry.original));
	const isKept = now ? row.linksWith(now.original) && row.coversWith(now.original) : linked.every(isSame);
	if (linked.length && !isKept) return new LinkedSegment(id);
	// 한 장의 내용만 돌릴 때는 지금 구역을 유지한다. 사라진 장을 되살릴 때만 지난 소속도 되살린다.
	const rows = deck.entries.map((entry) => entry === now ? row.inSectionOf(entry.original) : entry.original);
	if (now) return rows;
	const before = version.entries.slice(0, from);
	const after = deck.entries.findLastIndex(({ segment }) => before.some((entry) => entry.segment.body.id.equals(segment.body.id)));
	return rows.toSpliced(after + 1, 0, row);
}

/** 고른 구간과 그 자리. 없거나 두 번 고른 구간이 있으면 거절한다 */
function chosen(deck: Revision, ids: readonly SegmentId[]): (readonly [Entry, Position])[] | SegmentGone | RepeatedSegment {
	const rows = Position.each(deck.entries);
	const found: (readonly [Entry, Position])[] = [];
	for (const id of ids) {
		const row = rows.find(([entry]) => entry.segment.body.id.equals(id));
		if (!row) return new SegmentGone(id);
		if (found.includes(row)) return new RepeatedSegment(id);
		found.push(row);
	}
	return found;
}

/** 고른 구간 가운데 그 구간 자신이거나 그 구간과 이어진 것. 없으면 null */
const pickedWith = (picked: readonly (readonly [Entry, Position])[], entry: Entry): Entry | null =>
	picked.map(([one]) => one).find((one) => {
		const part = partOf(one.segment);
		return one === entry || (part !== null && part.text === partOf(entry.segment)?.text);
	}) ?? null;

/** 구간마다 만든 비율을 적는다. 새 비율로 만든 구간은 적을 것이 없다 */
function onCanvas(deck: Revision, op: SetCanvas): Fields | SegmentGone | RepeatedSegment {
	const redraw = chosen(deck, op.redraw);
	if (!Array.isArray(redraw)) return redraw;
	const rows = deck.entries.map((entry) => {
		const redrawn = pickedWith(redraw, entry) !== null;
		return reshaped(entry, (look, made) => {
			const canvas = made instanceof Unset ? deck.canvas : made.canvas;
			return canvas.equals(op.canvas) ? look.madeOnDeck() : look.madeOn(canvas, redrawn);
		});
	});
	return deck.original.onCanvas(op.canvas).withSegments(rows);
}

function fitted(deck: Revision, op: SetFit): Fields | SegmentGone | RepeatedSegment | NoCanvas | MixedFit {
	const picked = chosen(deck, [...op.keep, ...op.redraw]);
	if (!Array.isArray(picked)) return picked;
	const keep = picked.slice(0, op.keep.length);
	const redraw = picked.slice(op.keep.length);
	for (const [entry, at] of picked) {
		if (entry.segment.body.made instanceof Unset) return new NoCanvas(at);
		if (pickedWith(keep, entry) && pickedWith(redraw, entry)) return new MixedFit(at);
	}
	return deck.original.withSegments(deck.entries.map((entry) => {
		if (!pickedWith(picked, entry)) return entry.original;
		const redrawn = pickedWith(redraw, entry) !== null;
		return reshaped(entry, (look, made) => made instanceof Unset ? look : look.madeOn(made.canvas, redrawn));
	}));
}

/** 내용과 장면이 바뀌면 덧씌운 값도 같은 요소를 따라간다. 이어진 구간은 내용이 하나라 고른 구간의 내용에서 견준다 */
function rewritten({ segment, original }: Entry, from: Segment, op: SetProps | SwapScene | SetAdjust): Fields {
	const { props, adjust, annotations } = segment.body;
	if (op instanceof SetAdjust) return original.with(op.change);
	if (op instanceof SwapScene) return original.with(op.change).withProps(props, annotations.keptIn(props)).withAdjust(adjust.keptIn(props));
	const before = from.body.props;
	return original.withProps(op.props, annotations.follow(before, op.props, op.list, op.edits)).withAdjust(adjust.follow(before, op.props, op.list));
}

/** 받는 구간마다 그 요소들의 값만 바꾼다 */
function spreadRows(deck: Revision, from: readonly [Entry, Position], op: SpreadAdjust): Fields[] | SegmentGone | RepeatedSegment | OtherScene {
	const to = chosen(deck, op.to);
	if (!Array.isArray(to)) return to;
	const { scene, sceneVersion, props } = from[0].segment.body;
	for (const [{ segment: { body } }, at] of to) {
		if (!body.scene.equals(scene) || !body.sceneVersion.equals(sceneVersion)) return new OtherScene(at);
	}
	return deck.entries.map((entry) => {
		if (!pickedWith(to, entry)) return entry.original;
		const { body } = entry.segment;
		const isLinked = pickedWith([from], entry) !== null;
		return entry.original.withAdjust(op.spreads.reduce(
			(adjust, spread) => isLinked ? adjust.accept(spread, props) : adjust.receive(spread, props, body.props), body.adjust
		));
	});
}

/** 적용과 되돌리기 모두 입력을 바꾸지 않는다. 반환된 후보는 판독기를 통과해야 확정된다. */
export function decideEdit(deck: Revision, op: Edit | Restore, scenes: SceneMetas): Changed | Refusal {
	const inverse = new Restore(deck.original);
	if (op instanceof Restore) return new Changed(op.original, inverse);
	if (op instanceof RestoreDeck) return new Changed(op.version.original, inverse);
	if (op instanceof SetDeck) return new Changed(deck.original.with(op.change), inverse);

	if (op instanceof SetCanvas || op instanceof SetFit) {
		const next = op instanceof SetCanvas ? onCanvas(deck, op) : fitted(deck, op);
		return next instanceof Fields ? new Changed(next, inverse) : next;
	}

	const rows = deck.entries.map((entry) => entry.original);
	const changed = (next: Fields[]): Changed => new Changed(deck.original.withSegments(next), inverse);
	if (op instanceof RestoreSegment) {
		const next = withPast(deck, op);
		return Array.isArray(next) ? changed(next) : next;
	}
	if (op instanceof Insert || op instanceof Duplicate) {
		if (op.at.index > rows.length) return new OutsideDeck();
		const added = op instanceof Insert ? [op.segment] : copiedRows(deck, op);
		if (added instanceof InvalidCopies || added instanceof InvalidParts) return added;
		return changed(rows.slice(0, op.at.index).concat(added, rows.slice(op.at.index)));
	}

	if (op instanceof MoveSegments || op instanceof Remove) {
		const picked: Fields[] = [];
		const rest: Fields[] = [];
		for (const { segment, original } of deck.entries) {
			(op.ids.some((id) => id.equals(segment.body.id)) ? picked : rest).push(original);
		}
		if (picked.length !== op.ids.length) {
			return new SegmentsGone(op.ids.filter((id) => !deck.entries.some(({ segment }) => id.equals(segment.body.id))));
		}
		if (op instanceof Remove) return changed(rest);
		if (op.at.index > rest.length) return new OutsideDeck();
		return changed(rest.toSpliced(op.at.index, 0, ...picked));
	}

	if (op instanceof SetSkip) {
		const picked = chosen(deck, op.ids);
		if (!Array.isArray(picked)) return picked;
		for (const [{ original }, at] of picked) rows[at.index] = original.with(op.change);
		return changed(rows);
	}

	if (op instanceof SetEnters) {
		const picked = chosen(deck, op.enters.map(({ id }) => id));
		if (!Array.isArray(picked)) return picked;
		picked.forEach(([{ original }, at], index) => { rows[at.index] = original.with(op.enters[index].change); });
		return changed(rows);
	}

	const target = Position.each(deck.entries).find(([entry]) => entry.segment.body.id.equals(op.id));
	if (!target) return new SegmentGone(op.id);
	const [{ segment, original }, at] = target;
	const part = partOf(segment);
	if (op instanceof SpreadAdjust) {
		const next = spreadRows(deck, target, op);
		return Array.isArray(next) ? changed(next) : next;
	}
	if (op instanceof SetProps && op.list && !op.list.fits(segment.body.props, op.props)) return new WrongShift();
	if (op instanceof UnlinkPart) {
		if (!part) return new NoPart(at);
		rows[at.index] = original.unlinked();
	} else if (op instanceof Split) {
		if (segment instanceof StandaloneSegment && segment.takes.length) return new HasTakes(at);
		const scene = scenes.find(segment.body.scene);
		if (!(scene?.continuation instanceof CanContinue)) return new CannotSplit(at);
		const boundary = Position.each(segment.body.beats).find(([beat]) => beat.at.equals(op.at));
		if (!boundary) return new NotABeat(at);
		const group = part ?? op.part;
		if (!group || (!part && partsIn(deck).some((other) => other.text === group.text))) return new InvalidParts();
		rows.splice(at.index, 1, ...original.split(segment.body.range, op.at, boundary[1], op.next, group));
		return new Changed(deck.original.withSegments(rows).withSplit(op.id, op.next), inverse);
	} else if (op instanceof SetProps || op instanceof SwapScene || op instanceof SetAdjust || op instanceof SetFrame) {
		for (const [entry, position] of Position.each(deck.entries)) {
			const selected = position.index === at.index;
			if (!selected && (!part || partOf(entry.segment)?.text !== part.text)) continue;
			if (op instanceof SetFrame) {
				const shared = entry.original.with(op.shared);
				rows[position.index] = selected ? shared.with(op.local) : shared;
			} else {
				rows[position.index] = rewritten(entry, segment, op);
			}
		}
	} else if (op instanceof SetBeats || op instanceof SetRange || op instanceof SetEnter || op instanceof SetNotes || op instanceof SetLinks) {
		rows[at.index] = original.with(op.change);
	} else {
		const unreachable: never = op;
		return unreachable;
	}
	return changed(rows);
}
