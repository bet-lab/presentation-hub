// 에이전트 대화에 붙여 넣는 글. 편집 화면에서 복사한 슬라이드의 주소와 첫 줄이 같다.
import { writeClipboard } from '$hub-ui/parts/clipboard.ts';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { showResult } from '$hub-ui/parts/result-toast.ts';

/** 덱의 제목과 파일, 편집 화면의 주소다. page 는 다른 앱에서도 열리게 호스트까지 적는다 */
export const deckReference = ({ id, name, workspace }: { id: string; name: string; workspace?: string }, page: string) =>
	`덱 「${name}」 (decks/${id}/deck.json${workspace === undefined ? '' : ', 실험 ' + workspace})\n  ${page}\n`;

export async function copyDeckReference(text: string): Promise<void> {
	try {
		await writeClipboard(text);
		showResult('주소를 복사했습니다. 에이전트 대화에 붙여넣으세요.', { id: 'deck-clip' });
	} catch {
		showFailure('주소를 클립보드에 담지 못했습니다.', () => void copyDeckReference(text));
	}
}
