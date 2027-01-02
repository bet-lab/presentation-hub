import { matchesSegment } from './mark-request.wire.ts';
import { readNoteApproval, type NoteAccepted, type NoteDraft, type NoteRequest } from './note-agent.wire.ts';
import { originalIndex, type NoteChange, type NoteFile } from './notes.wire.ts';

/** 현재 구간·진행도를 원본과 대조한다. 옛 요청은 같은 태그로 검증된 자리만 쓴다. */
export function sameNotePosition(file: NoteFile, { segmentId, progress, segment, beat }: NoteRequest) {
	if (segmentId === undefined && progress === undefined) return true;
	return segmentId !== undefined && progress !== undefined &&
		matchesSegment(file.segments[originalIndex(file, segment, segmentId)], { segmentId, progress, segment, beat, at: 0 });
}

/** 검증된 노트 전문을 원래 요청한 슬라이드 또는 멈춤점의 칸에만 배정한다. */
export function approvedNoteChange(item: NoteRequest, choice: NoteDraft['scope'], edited?: NoteAccepted): NoteChange | null {
	const accepted = readNoteApproval(item, choice, edited);
	if (!accepted) return null;
	const change: NoteChange = {};
	if (accepted.note !== undefined) change[item.field] = accepted.note;
	if (accepted.props) change.props = accepted.props;
	return change;
}
