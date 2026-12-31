import type { DeckJson, JsonObject, JsonValue, LookJson, SegmentJson } from './format.wire.ts';
import { formats, moveMarks, type TextStep } from './emphasis.client.ts';
import { Adjustments, pointerOf } from './overlay.values.ts';
import type { SceneMetaJson, SceneMetaListJson } from './ports.ts';
import { isJsonObject, Props } from './props.values.ts';
import { bodyTexts, declared, fold } from './segment-search.client.ts';
import type { Followers } from './take-follow.client.ts';

export type ReplaceText = {
	kind: 'replaceText'; query: string; to: string; one?: number;
	notes: boolean; source: boolean; sensitive: boolean;
	followers: Record<string, Followers>;
	remaining?: Record<string, number[]>;
};
type Place = { kind: 'prop'; path: (string | number)[] } | { kind: 'notes' | 'source' } | { kind: 'beat'; index: number };
type Cell = {
	text: string; label: string; emphasis?: true; place: Place | null;
	takes: { index: number; name: string }[];
};
export type TextHit = { row: number; id: string; column: number; cell: Cell; blocked?: 'missing' | 'version'; start: number; end: number; key: string };

/** 문맥을 자르기 전에 짝을 이룬 강조 표시를 걷는다. 찾은 위치와 바꿀 글은 원문 기준으로 둔다. */
export function contextOf({ cell: { text, label, emphasis: literal }, start, end }: TextHit) {
	let from = start, to = end;
	const emphasis = /\*\*(.+?)\*\*/g;
	const plain = literal ? text : text.replace(emphasis, (pair, body: string, at: number) => {
		for (const marker of [at, at + pair.length - 2]) {
			from -= Math.min(2, Math.max(0, start - marker));
			to -= Math.min(2, Math.max(0, end - marker));
		}
		return body;
	});
	return {
		label: label.replace(emphasis, '$1'),
		before: (from > 24 ? '…' : '') + plain.slice(Math.max(0, from - 24), from),
		match: plain.slice(from, to) || text.slice(start, end),
		after: plain.slice(to, to + 40) + (plain.length > to + 40 ? '…' : '')
	};
}

const letters = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** 조합한 글로 찾되 바뀌지 않는 앞뒤 글은 원문 그대로 둔다. */
function positions(text: string, needle: string, sensitive: boolean, accept?: (start: number) => boolean) {
	const composed = text.normalize();
	const value = sensitive ? composed : fold(composed);
	const found: { start: number; end: number }[] = [];
	let at = value.indexOf(needle);
	if (at < 0) return found;
	const offsets = new Map<number, number>([[0, 0]]);
	let length = 0;
	for (const { segment, index } of letters.segment(text)) {
		length += segment.normalize().length;
		offsets.set(length, index + segment.length);
	}
	while (at >= 0) {
		const start = offsets.get(at), end = offsets.get(at + needle.length);
		if (start !== undefined && end !== undefined && (!accept || accept(start))) {
			found.push({ start, end });
			at = value.indexOf(needle, at + needle.length);
		} else at = value.indexOf(needle, at + 1);
	}
	return found;
}

function needleOf(op: ReplaceText) {
	return op.sensitive ? op.query.normalize() : fold(op.query.normalize());
}

export function outside(deck: DeckJson, op: ReplaceText) {
	const needle = needleOf(op);
	const count = (text?: string) => text && needle ? positions(text, needle, op.sensitive).length : 0;
	let notes = 0, source = 0;
	for (const row of deck.segments) {
		if (!op.notes) {
			notes += count(row.notes);
			for (const beat of row.beats) notes += count(beat.notes);
		}
		if (!op.source) source += count(row.source);
	}
	return [notes && '노트에 ' + notes + '곳', source && '출처에 ' + source + '곳'].filter(Boolean).join(', ');
}

type Metas = Map<string, SceneMetaJson>;
const fieldsOf = (metas: Metas, look: LookJson, scene = look.scene) => {
	const meta = metas.get(scene);
	return meta?.version === look.sceneVersion ? meta.fields : undefined;
};

/** 목록 길이까지 같아야 같은 자리다. 따라갈 버전에서도 글이라고 선언한 칸만 허용한다. */
const signature = ({ path, lengths, text }: ReturnType<typeof declared>[number]) => JSON.stringify([path, lengths, text]);

function cells(segment: SegmentJson, metas: Metas, op: ReplaceText): Cell[] {
	const fields = fieldsOf(metas, segment);
	const follow = op.followers[segment.id];
	const others = (segment.takes ?? []).flatMap((take, index) => {
		if (take.use || !follow || !Object.hasOwn(follow, take.id)) return [];
		const other = fieldsOf(metas, take, follow[take.id]);
		return other ? [{ index, name: take.name, keys: new Set(declared(take.props, other).map(signature)) }] : [];
	});
	const result: Cell[] = fields ? declared(segment.props, fields).map((item) => ({
		text: item.text, label: item.label, ...(item.emphasis && { emphasis: true as const }), place: { kind: 'prop', path: item.path },
		takes: others.filter(({ keys }) => keys.has(signature(item))).map(({ index, name }) => ({ index, name }))
	})) : bodyTexts(segment.props, undefined).map((text) => ({ text, label: '본문', place: null, takes: [] }));
	function add(text: string | undefined, label: string, place: Place) {
		if (text) result.push({ text, label, place: fields ? place : null, takes: [] });
	}
	if (op.notes) {
		add(segment.notes, '슬라이드 노트', { kind: 'notes' });
		segment.beats.forEach(({ notes }, index) => add(notes, (index + 1) + '번째 멈춤점 노트', { kind: 'beat', index }));
	}
	if (op.source) add(segment.source, '출처', { kind: 'source' });
	return result;
}

// 장을 옮겨도 같은 칸을 따라간다. 되돌리거나 다시 실행하면 그 글에 남긴 자리도 돌아온다.
const address = (id: string, place: Place | null, text: string) => JSON.stringify([id, place, text]);

/** 바꾼 칸에만 남은 위치를 기록한다. 다른 편집으로 글이 달라진 칸은 처음부터 찾는다. */
export function continuation(hits: TextHit[], op: ReplaceText, plan = replacement(hits, op)) {
	const remaining = { ...op.remaining };
	let next: Cursor | undefined;
	let starts: number[] = [];
	if (op.one !== undefined) {
		const chosen = hits[op.one];
		const delta = op.to.length - (chosen.end - chosen.start);
		const shifted = (hit: TextHit) => hit.start + (hit.key === chosen.key && hit.start > chosen.start ? delta : 0);
		starts = hits.filter((hit) => hit.row === chosen.row && hit.key === chosen.key && hit.start !== chosen.start).map(shifted);
		for (let step = 1; step < hits.length; step++) {
			const hit = hits[(op.one + step) % hits.length];
			if (hit.key === chosen.key && hit.start === chosen.start) continue;
			if (!hit.cell.place || hit.cell.text.slice(hit.start, hit.end) === op.to) continue;
			next = { ...hit, start: shifted(hit) };
			break;
		}
	}
	for (const { rows, text } of plan.changes) {
		for (const { id, cell } of rows.values()) remaining[address(id, cell.place, text)] = starts;
	}
	return { remaining, next };
}

export type Cursor = Pick<TextHit, 'id' | 'row' | 'column' | 'cell' | 'start'>;

/** 앞쪽 결과 수가 달라져도 보던 칸에서 이어 가고, 그 자리가 없어지면 뒤쪽을 먼저 본다. */
export function locate(hits: TextHit[], cursor: Cursor) {
	const place = JSON.stringify(cursor.cell.place);
	const same = hits.find((hit) => hit.id === cursor.id && hit.cell.place && JSON.stringify(hit.cell.place) === place);
	const column = same?.column ?? cursor.column;
	const row = hits.find((hit) => hit.id === cursor.id)?.row ?? cursor.row;
	const at = hits.findIndex((hit) => hit.row > row || hit.row === row && (
		hit.id !== cursor.id || hit.column > column || hit.column === column && hit.start >= cursor.start
	));
	return at < 0 ? 0 : at;
}

/** 현재 쓰는 모습만 찾는다. 나뉜 장의 본문과 출처는 같은 자리의 같은 원문끼리 한 칸이다. */
export function findText(deck: DeckJson, scenes: SceneMetaListJson, op: ReplaceText): TextHit[] {
	if (!op.query) return [];
	const needle = needleOf(op);
	const metas = new Map(scenes.scenes.map((meta) => [meta.id, meta]));
	return deck.segments.flatMap((segment, row) => cells(segment, metas, op).flatMap((cell, column) => {
		const { id, part } = segment;
		const shared = part && (cell.place?.kind === 'prop' || cell.place?.kind === 'source');
		const starts = op.remaining?.[address(id, cell.place, cell.text)];
		const allowed = starts && new Set(starts);
		const spans = positions(cell.text, needle, op.sensitive, allowed ? (start) => allowed.has(start) : undefined);
		const group = shared ? ['part', part, spans.map(({ start }) => start)] : ['id', id];
		const key = JSON.stringify([group, cell.place, cell.text]);
		const blocked: TextHit['blocked'] = cell.place ? undefined : metas.has(segment.scene) ? 'version' : 'missing';
		return spans.map((span) => ({ row, id, column, cell, key, blocked, ...span }));
	}));
}

/** 같은 원문에서 겹치지 않는 자리만 한 번씩 자른다. 새로 넣은 글은 다시 찾지 않는다. */
export function replacement(hits: TextHit[], op: ReplaceText) {
	const chosen = op.one === undefined ? null : hits[op.one];
	const edits = new Map<string, { before: string; rows: Map<number, TextHit>; spans: Map<number, number> }>();
	const positions = hits.filter((hit) => {
		const { key, cell, start, end, row } = hit;
		if (!cell.place || (chosen !== null && (chosen?.key !== key || chosen.start !== start))) return false;
		if (cell.text.slice(start, end) === op.to) return false;
		const edit = edits.get(key) ?? { before: cell.text, rows: new Map(), spans: new Map() };
		edit.rows.set(row, hit);
		edit.spans.set(start, end);
		edits.set(key, edit);
		return true;
	});
	const changes = Array.from(edits.values(), ({ before, rows, spans }) => {
		let from = 0, text = '';
		for (const [start, end] of [...spans].sort(([a], [b]) => a - b)) {
			text += before.slice(from, start) + op.to;
			from = end;
		}
		// 뒤에서부터 고치면 앞에서 찾은 자리를 그대로 쓸 수 있다.
		const steps = [...spans].sort(([a], [b]) => b - a).map(([start, end]) => ({ start, end, insert: op.to }));
		return { rows, text: text + before.slice(from), steps };
	});
	const parts = new Set<string>();
	const bySlide = new Map<number, Set<string>>();
	for (const { rows } of changes) {
		if (rows.size > 1) parts.add('함께 쓰는 슬라이드 ' + [...rows.keys()].map((row) => row + 1 + '번').join(', '));
		for (const [row, { cell }] of rows) {
			if (!cell.takes.length) continue;
			const names = bySlide.get(row) ?? new Set<string>();
			for (const take of cell.takes) names.add(take.name);
			bySlide.set(row, names);
		}
	}
	const versions = Array.from(bySlide, ([row, names]) => ({ row, names: [...names] })).sort((a, b) => a.row - b.row);
	const shared = parts.size || versions.length ? { parts: [...parts], versions } : null;
	return { positions, changes, values: changes.length, shared };
}

/** 미리보기와 실제 편집에서 같은 칸과 교체 위치를 쓴다. */
function changedMarks(look: LookJson, path: (string | number)[], before: string, text: string, steps: TextStep[]) {
	return moveMarks(look.marks ?? [], pointerOf(path), before, text, steps);
}

export function previewMarks(deck: DeckJson, plan: ReturnType<typeof replacement>) {
	return plan.changes.flatMap(({ rows, text, steps }) => [...rows].flatMap(([row, { cell }]) => {
		if (cell.place?.kind !== 'prop') return [];
		const { path } = cell.place;
		const at = pointerOf(path), segment = deck.segments[row];
		const looks = [{ look: segment, name: '' }, ...cell.takes.flatMap(({ index, name }) => {
			const take = segment.takes?.[index];
			return take && !take.use ? [{ look: take, name }] : [];
		})];
		return looks.flatMap(({ look, name }) => {
			if (!look.marks?.some((mark) => mark.at === at)) return [];
			const styles = formats(changedMarks(look, path, cell.text, text, steps), at, text);
			const runs = [];
			for (let start = 0; start < text.length;) {
				let end = start + 1;
				while (styles[start] === styles[end]) end++;
				runs.push({ start, text: text.slice(start, end), bold: !!(styles[start] & 1), accent: !!(styles[start] & 2) });
				start = end;
			}
			return [{ row, label: cell.label, name, runs }];
		});
	}));
}

/** 덱 사본에서 선언을 따라 찾은 글만 쓴다. 덧씌운 값은 한 칸씩 고칠 때처럼 바뀐 글을 따라간다. */
export function replaceText(deck: DeckJson, scenes: SceneMetaListJson, op: ReplaceText): DeckJson {
	const { changes } = replacement(findText(deck, scenes, op), op);
	const next = structuredClone(deck);
	const adjusted = new Map<LookJson, JsonObject>();
	function write(look: LookJson, path: (string | number)[], before: string, text: string, steps: TextStep[]) {
		if (look.marks) {
			const next = changedMarks(look, path, before, text, steps);
			if (next.length) look.marks = next;
			else delete look.marks;
		}
		if (look.adjust && !adjusted.has(look)) adjusted.set(look, structuredClone(look.props));
		let value: JsonValue = look.props;
		for (const key of path.slice(0, -1)) {
			if (typeof key === 'number' && Array.isArray(value)) value = value[key];
			else if (typeof key === 'string' && isJsonObject(value)) value = value[key];
			else return;
		}
		const last = path.at(-1);
		if (typeof last === 'number' && Array.isArray(value)) value[last] = text;
		else if (typeof last === 'string' && isJsonObject(value)) value[last] = text;
	}
	for (const { rows, text, steps } of changes) for (const [row, { cell: { place, takes, text: before } }] of rows) {
		const segment = next.segments[row];
		if (place?.kind === 'prop') {
			write(segment, place.path, before, text, steps);
			for (const { index } of takes) {
				const take = segment.takes?.[index];
				if (take && !take.use) write(take, place.path, before, text, steps);
			}
		} else if (place) {
			const target = place.kind === 'beat' ? segment.beats[place.index] : segment;
			if (place.kind === 'source') {
				if (text) segment.source = text;
				else delete segment.source;
			} else if (text) target.notes = text;
			else delete target.notes;
		}
	}
	for (const [look, props] of adjusted) {
		const before = Props.parse(props), after = Props.parse(look.props);
		if (!(before instanceof Props) || !(after instanceof Props)) continue;
		const { items } = Adjustments.of(look.adjust ?? []).follow(before, after, null);
		if (items.length) look.adjust = [...items];
		else delete look.adjust;
	}
	return next;
}
