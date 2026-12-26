/** 판정의 저장은 다른 항목으로 넘어간 뒤에도 이어진다. 남은 초안을 세고, 보고 있지 않은 항목의 실패를 알린다. */
import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
import { draftState } from './drafts.client.ts';

type State = Parameters<typeof draftState>[0];
const key = (id: string) => 'judgment/' + id;

/** 상태마다 몇 개인지 적는다. 초안이 없으면 비어 있다. */
export function countUnsaved(editors: Iterable<State>) {
	const states = Array.from(editors, draftState);
	return ['저장 중', '저장 안 됨', '저장 전'].flatMap((name) => {
		const { length } = states.filter((state) => state === name);
		return length ? [` · ${name} ${length}개`] : [];
	}).join('');
}

/** 초안은 그 항목에 남아 있으므로 그리로 가는 단추를 준다. */
export function warnUnsaved({ id, title }: { id: string; title: string }, editor: State | undefined, open: (id: string) => void) {
	if (!editor?.draft || !(editor.failure || editor.remote)) return;
	showFailure(`「${title}」의 판정을 저장하지 못했습니다. ${editor.failure || '다른 곳에서 먼저 바꿨습니다.'}`, () => open(id), '열기', key(id));
}

/** 그 항목을 열었거나 화면을 떠나면 알림이 할 일이 없다. */
export function clearUnsaved(id: string) {
	clearFailure(key(id));
}
