import { StopNotes } from './boot.model.ts';
import { NoteText } from './boot.values.ts';

/** 빈 칸은 그 노트를 지운다. 손대지 않은 칸은 줄바꿈과 공백까지 원문 그대로 둔다. */
export type NoteChange = { notes?: string; beatNotes?: string };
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

export type NoteFile = { segments: Record<string, unknown>[] };

/** GET 으로 받은 원문에서 쓰는 버전의 두 칸만 찾는다. 저장할 덱의 검사는 PUT 쪽이 맡는다. */
export function readNoteFile(raw: unknown, id: string): NoteFile | null {
	if (!record(raw) || raw.v !== 1 || raw.id !== id || !Array.isArray(raw.segments) || !raw.segments.every(record)) return null;
	return { ...raw, segments: raw.segments };
}

function put(row: Record<string, unknown>, value: string): void {
	if (value.trim()) row.notes = value;
	else delete row.notes;
}

/** 0은 도착 화면이다. 첫 멈춤점(1)이 beats[0]이다. 실패해도 읽어 둔 원문은 바꾸지 않는다. */
export function changeNotes(file: NoteFile, target: StopNotes, change: NoteChange): NoteFile | null {
	const next = structuredClone(file);
	const row = next.segments[target.segment.value];
	if (!row || !Array.isArray(row.beats)) return null;
	if (change.notes !== undefined) put(row, change.notes);
	if (change.beatNotes !== undefined) {
		const beat: unknown = row.beats[target.beat.value - 1];
		if (!record(beat)) return null;
		put(beat, change.beatNotes);
	}
	return next;
}
