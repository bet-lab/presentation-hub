// 구간 찾기. 번호, 제목, 본문, 노트, 출처, 장면 이름에서 찾고, 제목 밖에서 찾았으면 맞은 자리의 글을 함께 준다.
import type { SegmentJson } from './format.wire.ts';
import type { FieldJson } from './ports.ts';

type Fields = Record<string, FieldJson>;
type Searched = { id: string; title: string; scene: string; index: number; segment: SegmentJson };
/** 맞은 자리의 이름과 그 글. hit는 맞은 낱말이다 */
export type Excerpt = { place: string; parts: { text: string; hit: boolean }[] };
export type Found<T> = { row: T; excerpt: Excerpt | null };

/** 견주고 보일 때 쓰는 한 줄 */
export const line = (text: string) => text.normalize().trim().replace(/\s+/g, ' ');

/** 대소문자를 가리지 않는다. 맞은 자리를 원문에서 잘라야 하므로 글의 길이를 지킨다. */
export function fold(text: string) {
	const lower = text.toLocaleLowerCase();
	if (lower.length === text.length) return lower;
	return Array.from(text, (letter) => {
		const small = letter.toLocaleLowerCase();
		return small.length === letter.length ? small : letter;
	}).join('');
}

/** 장면이 글이라고 선언한 칸의 값. 매체, 색, 글꼴과 고르는 값은 사람이 쓴 글이 아니다. */
type Path = (string | number)[];
type Written = { emphasis?: true; text: string; label: string; path: Path; lengths: number[] };

function written(value: unknown, field: FieldJson, path: Path, lengths: number[]): Written[] {
	if (field.kind === 'text') return typeof value === 'string' ? [{ text: value, label: field.label, path, lengths, ...(field.emphasis && { emphasis: true }) }] : [];
	if (field.kind === 'list') return Array.isArray(value)
		? value.flatMap((item, i) => written(item, field.item, [...path, i], [...lengths, value.length])) : [];
	if (field.kind !== 'variant' || typeof value !== 'object' || value === null) return [];
	const props = Object.fromEntries(Object.entries(value));
	const tag = String(props[field.tag]);
	return Object.hasOwn(field.cases, tag) ? declared(props, field.cases[tag], path, lengths) : [];
}

export const declared = (props: Record<string, unknown>, fields: Fields, path: Path = [], lengths: number[] = []): Written[] =>
	Object.entries(fields).flatMap(([name, field]) => Object.hasOwn(props, name) ? written(props[name], field, [...path, name], lengths) : []);

const coded = /^(media:|--|#[0-9a-f]{3,8}$)/i;

/** 장면을 찾지 못하면 무슨 칸인지 모른다. 참조와 색, 변수의 꼴이 아닌 글을 모두 본다. */
function loose(value: unknown): string[] {
	if (typeof value === 'string') return coded.test(value) ? [] : [value];
	return typeof value === 'object' && value !== null ? Object.values(value).flatMap(loose) : [];
}

/** 사람이 쓴 본문. fields를 모르면 값의 꼴로 가린다 */
export const bodyTexts = (props: Record<string, unknown>, fields: Fields | undefined): string[] => fields ? declared(props, fields).map(({ text }) => text) : loose(props);

/** 맞은 낱말이 한 줄의 앞쪽에 보이게 앞을 낱말 사이에서 줄인다. */
export function excerpt(text: string, folded: string, words: readonly string[]): Excerpt['parts'] {
	const first = Math.min(...words.map((word) => folded.indexOf(word)).filter((at) => at >= 0));
	const space = first <= 10 ? -1 : folded.indexOf(' ', first - 10);
	const start = first <= 10 ? 0 : space < 0 || space >= first ? first : space + 1;
	return marked(text, folded, words, start, Math.min(text.length, first + 120));
}

/** 글의 start부터 end까지를 맞은 낱말과 나머지로 나눈다. 앞을 줄였으면 줄임표로 시작한다 */
export function marked(text: string, folded: string, words: readonly string[], start = 0, end = text.length): Excerpt['parts'] {
	const parts: Excerpt['parts'] = start ? [{ text: '…', hit: false }] : [];
	for (let at = start; at < end;) {
		const word = words.filter((item) => folded.startsWith(item, at)).sort((a, b) => b.length - a.length)[0];
		const hit = word !== undefined;
		const next = at + (word?.length ?? 1);
		const last = parts.at(-1);
		if (last && last.hit === hit && !hit) last.text += text.slice(at, next);
		else parts.push({ text: text.slice(at, next), hit });
		at = next;
	}
	return parts;
}

/** 낱말이 이 글들에 모두 들어 있으면 가장 많이 든 글의 맞은 자리를 준다. */
function covered(words: readonly string[], places: readonly [string, readonly (string | undefined)[]][]): Excerpt | null {
	const texts = places.flatMap(([place, values]) => values.filter((value) => value !== undefined).map((value) => {
		const text = line(value);
		const folded = fold(text);
		return { place, text, folded, count: words.filter((word) => folded.includes(word)).length };
	}));
	if (!words.every((word) => texts.some(({ folded }) => folded.includes(word)))) return null;
	const best = texts.reduce((most, item) => item.count > most.count ? item : most);
	return { place: best.place, parts: excerpt(best.text, best.folded, words) };
}

/**
 * 띄어 쓴 낱말이 모두 들어 있는 구간을 덱의 차례로 준다. 제목, 본문, 노트, 출처에서는 낱말마다 다른 자리에 있어도 된다.
 * 장면 이름과 id는 낱말이 모두 그 안에 있을 때만 찾는다. 수만 적으면 그 번호의 구간이 맨 앞이고, 그때는 장면 이름과 id를 보지 않는다.
 */
export function searchRows<T extends Searched>(rows: readonly T[], query: string, fieldsOf: (scene: string) => Fields | undefined): Found<T>[] {
	const words = fold(line(query)).split(' ').filter(Boolean);
	if (!words.length) return rows.map((row) => ({ row, excerpt: null }));
	const number = words.length === 1 && /^\d+$/.test(words[0]) ? Number(words[0]) : null;
	const found: Found<T>[] = [];
	for (const row of rows) {
		if (row.index + 1 === number) {
			found.unshift({ row, excerpt: null });
			continue;
		}
		const title = fold(line(row.title));
		const rest = words.filter((word) => !title.includes(word));
		if (!rest.length) {
			found.push({ row, excerpt: null });
			continue;
		}
		const { props, notes, beats, source, scene } = row.segment;
		const own = covered(rest, [
			['본문', bodyTexts(props, fieldsOf(scene))], ['노트', [notes, ...beats.map((beat) => beat.notes)]], ['출처', [source]]
		]);
		const match = own ?? (number === null ? covered(words, [['컴포넌트', [row.scene]]]) ?? covered(words, [['id', [row.id]]]) : null);
		if (match) found.push({ row, excerpt: match });
	}
	return found;
}
