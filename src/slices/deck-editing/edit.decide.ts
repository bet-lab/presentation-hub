// 선택·끌기는 여기까지 오지 않는다. 한 번 확정한 변경은 이전 판과 함께 하나의 후보가 된다.
import type { PartName } from './deck-id.values.ts';
import { PartSegment, type Segment } from './deck.model.ts';
import {
	CannotSplit, Changed, Duplicate, Insert, InvalidCopies, InvalidParts, MoveSegments, NoPart, NotABeat,
	OutsideDeck, Remove, Restore, SegmentGone, SegmentsGone, SetBeats, SetDeck, SetEnter, SetFrame, SetNotes, SetProps,
	SetRange, Split, SwapScene, UnlinkPart, type Edit, type Refusal, type Revision
} from './edit.model.ts';
import { Fields } from './edit.values.ts';
import { Position } from './progress.values.ts';
import { CanContinue, type SceneMetas } from './scene-meta.model.ts';

const partOf = (segment: Segment): PartName | null => segment instanceof PartSegment ? segment.part : null;

const partsIn = (deck: Revision): PartName[] =>
	deck.entries.flatMap(({ segment }) => segment instanceof PartSegment ? [segment.part] : []);

/** 복사한 묶음의 첫 등장 순서로 새 이름을 하나씩 쓴다. 서로 다른 묶음을 한 이름으로 합치지 않는다. */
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
		return original.asCopy(next, name ? renamed.get(name.text) ?? null : null);
	});
}

/** 적용과 되돌리기 모두 입력을 바꾸지 않는다. 반환된 후보는 판독기를 통과해야 확정된다. */
export function decideEdit(deck: Revision, op: Edit | Restore, scenes: SceneMetas): Changed | Refusal {
	const inverse = new Restore(deck.original);
	if (op instanceof Restore) return new Changed(op.original, inverse);
	if (op instanceof SetDeck) return new Changed(deck.original.with(op.change), inverse);

	const rows = deck.entries.map((entry) => entry.original);
	const changed = (next: Fields[]): Changed => new Changed(deck.original.withSegments(next), inverse);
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

	const target = Position.each(deck.entries).find(([entry]) => entry.segment.body.id.equals(op.id));
	if (!target) return new SegmentGone(op.id);
	const [{ segment, original }, at] = target;
	const part = partOf(segment);
	if (op instanceof UnlinkPart) {
		if (!part) return new NoPart(at);
		rows[at.index] = original.unlinked();
	} else if (op instanceof Split) {
		const scene = scenes.find(segment.body.scene);
		if (!(scene?.continuation instanceof CanContinue)) return new CannotSplit(at);
		const boundary = Position.each(segment.body.beats).find(([beat]) => beat.at.equals(op.at));
		if (!boundary) return new NotABeat(at);
		const group = part ?? op.part;
		if (!group || (!part && partsIn(deck).some((other) => other.text === group.text))) return new InvalidParts();
		rows.splice(at.index, 1, ...original.split(segment.body.range, op.at, boundary[1], op.next, group));
	} else if (op instanceof SetProps || op instanceof SwapScene || op instanceof SetFrame) {
		for (const [entry, position] of Position.each(deck.entries)) {
			const selected = position.index === at.index;
			if (!selected && (!part || partOf(entry.segment)?.text !== part.text)) continue;
			const shared = entry.original.with(op instanceof SetFrame ? op.shared : op.change);
			rows[position.index] = op instanceof SetFrame && selected ? shared.with(op.local) : shared;
		}
	} else if (op instanceof SetBeats || op instanceof SetRange || op instanceof SetEnter || op instanceof SetNotes) {
		rows[at.index] = original.with(op.change);
	} else {
		const unreachable: never = op;
		return unreachable;
	}
	return changed(rows);
}
