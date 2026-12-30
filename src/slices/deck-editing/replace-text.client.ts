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
};
type Place = { kind: 'prop'; path: (string | number)[] } | { kind: 'notes' | 'source' } | { kind: 'beat'; index: number };
type Cell = {
	text: string; label: string; place: Place | null;
	takes: { index: number; name: string }[];
};
export type TextHit = { row: number; id: string; cell: Cell; start: number; end: number; key: string };

const letters = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** 조합한 글로 찾되 바뀌지 않는 앞뒤 글은 원문 그대로 둔다. */
function positions(text: string, needle: string, sensitive: boolean) {
	const composed = text.normalize();
	const value = sensitive ? composed : fold(composed);
	const found: { start: number; end: number }[] = [];
	for (let at = value.indexOf(needle); at >= 0; at = value.indexOf(needle, at + needle.length)) {
		found.push({ start: at, end: at + needle.length });
	}
	if (!found.length || composed === text) return found;
	const offsets = new Map<number, number>([[0, 0]]);
	let end = 0;
	for (const { segment, index } of letters.segment(text)) {
		end += segment.normalize().length;
		offsets.set(end, index + segment.length);
	}
	return found.flatMap((match) => {
		const start = offsets.get(match.start), finish = offsets.get(match.end);
		return start === undefined || finish === undefined ? [] : [{ start, end: finish }];
	});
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

/** 현재 쓰는 모습만 찾는다. 나뉜 장의 본문과 출처는 같은 자리의 같은 원문끼리 한 칸이다. */
export function findText(deck: DeckJson, scenes: SceneMetaListJson, op: ReplaceText): TextHit[] {
	if (!op.query) return [];
	const needle = op.sensitive ? op.query.normalize() : fold(op.query.normalize());
	const metas = new Map(scenes.scenes.map((meta) => [meta.id, meta]));
	return deck.segments.flatMap((segment, row) => cells(segment, metas, op).flatMap((cell) => {
		const { id, part } = segment;
		const shared = part && (cell.place?.kind === 'prop' || cell.place?.kind === 'source');
		const key = JSON.stringify([shared ? ['part', part] : ['id', id], cell.place, cell.text]);
		return positions(cell.text, needle, op.sensitive).map((span) => ({ row, id, cell, key, ...span }));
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
