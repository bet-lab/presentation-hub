/** 테마 판정의 저장은 다른 테마로 넘어간 뒤에도 이어진다. 남은 초안을 줄에 적고, 보고 있지 않은 테마의 실패를 알린다. */
import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
import type { ThemeMeta } from './theme.wire.ts';

type State = { readonly draft: unknown; readonly saving: boolean; readonly failure: string; readonly readError: string; readonly remote: unknown };
const key = (id: string) => 'theme-judgment/' + id;

/** 저장된 판정과 구별할 초안의 상태. 초안이 없으면 비어 있다. */
export function unsavedState(editor?: State) {
	if (!editor?.draft) return '';
	return editor.saving ? '저장 중' : editor.failure || editor.readError || editor.remote ? '저장 안 됨' : '저장 전';
}

/** 초안은 그 테마에 남아 있으므로 그리로 가는 단추를 준다. */
export function warnUnsaved({ id, name }: ThemeMeta, editor: State | undefined, open: () => void) {
	if (!editor?.draft || !(editor.failure || editor.remote)) return;
	showFailure(`「${name}」의 판정을 저장하지 못했습니다. ${editor.failure || '다른 곳에서 먼저 바꿨습니다.'}`, open, '열기', key(id));
}

/** 그 테마를 열었거나 화면을 떠나면 알림이 할 일이 없다. */
export const clearUnsaved = (id: string) => clearFailure(key(id));
