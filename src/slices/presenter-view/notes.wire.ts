import { StopNotes } from './boot.model.ts';
import { NoteText } from './boot.values.ts';

/** 빈 칸은 그 노트를 지운다. 화면은 확인한 글자 칸만 받으며 다른 속성은 원문 그대로 둔다. */
export type NoteChange = { notes?: string; beatNotes?: string; props?: Record<string, string> };
const text = (raw: string | undefined, old: NoteText | null): NoteText | null => {
	if (raw === undefined) return old;
	const value = NoteText.parse(raw);
	return value instanceof NoteText ? value : null;
};

export function withNotes(stop: StopNotes, change: NoteChange): StopNotes {
	return new StopNotes(stop.segment, stop.beat, text(change.notes, stop.notes), text(change.beatNotes, stop.beatNotes), stop.anchor);
}

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** 허브가 검사를 끝내지 못해 바꾸지 않은 까닭. 읽지 못하면 null이다 */
export const readReason = (raw: unknown): string | null =>
	record(raw) && typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason : null;

// 발표 문서가 확인한 순서다. JSON으로 저장하는 원문에 섞이지 않는다.
const presented = Symbol('presented');
export type NoteFile = { segments: Record<string, unknown>[]; [presented]?: (string | undefined)[] };

/** 발표 순번은 원본 순번과 다를 수 있다. 옛 문서에만 번호를 쓰고, 제외가 있으면 추측하지 않는다. */
export function originalIndex(file: NoteFile, segment: number, id?: string) {
	const order = file[presented];
	if (order) return id !== undefined && order[segment] === id ? file.segments.findIndex(row => !row.skip && row.id === id) : -1;
	if (id === undefined) return file.segments.some((row) => row.skip) ? -1 : segment;
	let shown = 0;
	for (const [index, row] of file.segments.entries()) {
		if (row.skip) continue;
		if (shown++ === segment) return row.id === id ? index : -1;
	}
	return -1;
}

/** GET 으로 받은 원문에서 쓰는 버전의 두 칸만 찾는다. 저장할 덱의 검사는 PUT 쪽이 맡는다. */
export function readNoteFile(raw: unknown, id: string, stops?: readonly StopNotes[]): NoteFile | null {
	if (!record(raw) || raw.v !== 1 || raw.id !== id || !Array.isArray(raw.segments) || !raw.segments.every(record)) return null;
	const file: NoteFile = { ...raw, segments: raw.segments };
	if (stops) {
		const order = [];
		for (const stop of stops) order[stop.segment.value] = stop.anchor?.id;
		file[presented] = order;
	}
	return file;
}

function put(row: Record<string, unknown>, value: string): void {
	if (value.trim()) row.notes = value;
	else delete row.notes;
}

/** 경로를 임의로 순회하지 않는다. 기존 문자열, 글 목록 한 줄, 자유 배치의 글 상자만 연다. */
function screenText(row: Record<string, unknown>, key: string, replacement?: string): string | null {
	const props = row.props;
	if (!record(props) || !key.isWellFormed()) return null;
	const match = /^([A-Za-z_][A-Za-z0-9_]*)\[(0|[1-9]\d*)\](\.text)?$/.exec(key);
	const name = match?.[1] ?? key;
	if (['__proto__', 'constructor', 'prototype'].includes(name) || !Object.hasOwn(props, name)) return null;
	const value = props[name];
	const valid = (text: unknown): text is string => typeof text === 'string' && text.isWellFormed() && !text.startsWith('media:');
	if (replacement !== undefined && !valid(replacement)) return null;
	if (!match) {
		if (key.includes('[') || !valid(value)) return null;
		if (replacement !== undefined) props[name] = replacement;
		return value;
	}
	const index = Number(match[2]);
	if (Object.hasOwn(props, key) || !Array.isArray(value) || !Number.isSafeInteger(index) || !Object.hasOwn(value, index)) return null;
	const part: unknown = value[index];
	if (!match[3]) {
		if (!valid(part)) return null;
		if (replacement !== undefined) value[index] = replacement;
		return part;
	}
	if (name !== 'boxes' || row.scene !== 'free-layout' || !record(part) || part.kind !== 'text' || !valid(part.text)) return null;
	const text = part.text;
	if (replacement !== undefined) part.text = replacement;
	return text;
}

/** 요청이 다룬 칸만 원문에서 읽는다. 발표자 표시의 자리와 파일의 멈춤점은 한 칸 차이다. */
export function requestedValues(file: NoteFile, target: {
	segment: number; segmentId?: string; beat: number; field: 'notes' | 'beatNotes'; props: Record<string, string>
}) {
	const row = file.segments[originalIndex(file, target.segment, target.segmentId)];
	if (!row || !Array.isArray(row.beats) || !record(row.props)) return null;
	const at: unknown = target.field === 'notes' ? row : row.beats[target.beat - 1];
	if (!record(at) || (at.notes !== undefined && typeof at.notes !== 'string')) return null;
	const props: Record<string, string> = {};
	for (const key of Object.keys(target.props)) {
		const text = screenText(row, key);
		if (text === null) return null;
		props[key] = text;
	}
	return { note: at.notes ?? '', props };
}

/** 0은 도착 화면이다. 첫 멈춤점(1)이 beats[0]이다. 실패해도 읽어 둔 원문은 바꾸지 않는다. */
export function changeNotesAt(file: NoteFile, segment: number, beat: number, change: NoteChange): NoteFile | null {
	const next = structuredClone(file);
	const row = next.segments[segment];
	if (!row || !Array.isArray(row.beats) || beat > row.beats.length) return null;
	if (change.notes !== undefined) put(row, change.notes);
	if (change.beatNotes !== undefined) {
		const stop: unknown = row.beats[beat - 1];
		if (!record(stop)) return null;
		put(stop, change.beatNotes);
	}
	for (const [key, text] of Object.entries(change.props ?? {})) {
		if (screenText(row, key, text) === null) return null;
	}
	return next;
}
