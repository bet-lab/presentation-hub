import type { DeckJson, JsonObject, JsonValue, LookJson, SegmentJson } from './format.wire.ts';
import { Adjustments } from './overlay.values.ts';
import type { SceneMetaJson, SceneMetaListJson } from './ports.ts';
import { isJsonObject, Props } from './props.values.ts';
import { bodyTexts, declared, fold } from './segment-search.client.ts';
import type { Followers } from './take-follow.client.ts';

export type ReplaceText = {
	kind: 'replaceText'; query: string; to: string; one?: number;
	notes: boolean; source: boolean; sensitive: boolean;
	followers: Record<string, Followers>;
	remaining?: string[];
};
type Place = { kind: 'prop'; path: (string | number)[] } | { kind: 'notes' | 'source' } | { kind: 'beat'; index: number };
type Cell = {
	text: string; label: string; place: Place | null;
	takes: { index: number; name: string }[];
};
export type TextHit = { row: number; id: string; cell: Cell; blocked?: 'missing' | 'version'; start: number; end: number; key: string };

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
		text: item.text, label: item.label, place: { kind: 'prop', path: item.path },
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

const address = (row: number, place: Place | null, start: number) => JSON.stringify([row, place, start]);

/** 이번 검색에서 남은 자리만 따라간다. 같은 칸의 뒤쪽과 함께 쓰는 장에서도 원문 위치를 옮긴다. */
export function continuation(hits: TextHit[], op: ReplaceText) {
	const remaining: string[] = [];
	let next = 0;
	if (op.one !== undefined) {
		const chosen = hits[op.one];
		const delta = op.to.length - (chosen.end - chosen.start);
		for (const [i, hit] of hits.entries()) {
			const same = hit.key === chosen.key;
			if (same && hit.start === chosen.start) continue;
			if (i < op.one) next++;
			const shift = same && hit.start > chosen.start ? delta : 0;
			remaining.push(address(hit.row, hit.cell.place, hit.start + shift));
		}
	}
	return { remaining, next };
}

/** 현재 쓰는 모습만 찾는다. 나뉜 장의 본문과 출처는 같은 자리의 같은 원문끼리 한 칸이다. */
export function findText(deck: DeckJson, scenes: SceneMetaListJson, op: ReplaceText): TextHit[] {
	if (!op.query) return [];
	const needle = needleOf(op);
	const remaining = op.remaining && new Set(op.remaining);
	const metas = new Map(scenes.scenes.map((meta) => [meta.id, meta]));
	return deck.segments.flatMap((segment, row) => cells(segment, metas, op).flatMap((cell) => {
		const { id, part } = segment;
		const shared = part && (cell.place?.kind === 'prop' || cell.place?.kind === 'source');
		const key = JSON.stringify([shared ? ['part', part] : ['id', id], cell.place, cell.text]);
		const blocked: TextHit['blocked'] = cell.place ? undefined : metas.has(segment.scene) ? 'version' : 'missing';
		const accept = (start: number) => !remaining || !cell.place || remaining.has(address(row, cell.place, start));
		return positions(cell.text, needle, op.sensitive, accept).map((span) => ({ row, id, cell, key, blocked, ...span }));
	}));
}

/** 같은 원문에서 겹치지 않는 자리만 한 번씩 자른다. 새로 넣은 글은 다시 찾지 않는다. */
export function replacement(hits: TextHit[], op: ReplaceText) {
	const chosen = op.one === undefined ? null : hits[op.one];
	const edits = new Map<string, { before: string; rows: Map<number, Cell>; spans: Map<number, number> }>();
	const positions = hits.filter(({ key, cell, start, end, row }) => {
		if (!cell.place || (chosen !== null && (chosen?.key !== key || chosen.start !== start))) return false;
		if (cell.text.slice(start, end) === op.to) return false;
		const edit = edits.get(key) ?? { before: cell.text, rows: new Map(), spans: new Map() };
		edit.rows.set(row, cell);
		edit.spans.set(start, end);
		edits.set(key, edit);
		return true;
	});
	const changes = Array.from(edits.values(), ({ before, rows, spans }) => {
		let from = 0, text = '';
		for (const [start, end] of spans) {
			text += before.slice(from, start) + op.to;
			from = end;
		}
		return { rows, text: text + before.slice(from) };
	});
	const shared = new Set<string>();
	for (const { rows } of changes) {
		if (rows.size > 1) shared.add('함께 쓰는 슬라이드 ' + [...rows.keys()].map((row) => row + 1 + '번').join(', '));
		for (const [row, cell] of rows) for (const take of cell.takes) shared.add((row + 1) + '번의 다른 버전 ‘' + take.name + '’');
	}
	return { positions, changes, values: changes.length, shared: [...shared] };
}

/** 덱 사본에서 선언을 따라 찾은 글만 쓴다. 덧씌운 값은 한 칸씩 고칠 때처럼 바뀐 글을 따라간다. */
export function replaceText(deck: DeckJson, scenes: SceneMetaListJson, op: ReplaceText): DeckJson {
	const { changes } = replacement(findText(deck, scenes, op), op);
	const next = structuredClone(deck);
	const adjusted = new Map<LookJson, JsonObject>();
	function write(look: LookJson, path: (string | number)[], text: string) {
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
	for (const { rows, text } of changes) for (const [row, { place, takes }] of rows) {
		const segment = next.segments[row];
		if (place?.kind === 'prop') {
			write(segment, place.path, text);
			for (const { index } of takes) {
				const take = segment.takes?.[index];
				if (take && !take.use) write(take, place.path, text);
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
