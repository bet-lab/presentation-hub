// 밖에서 받는 함수와 값. 슬라이스끼리 import하지 않으므로 꼴은 JSON 으로 받는다.

/** 같은 원본을 여러 칸에서 쓸 때도 용도와 진단 위치는 각 칸에 속한다. */
export type LibraryMediaUse = {
	file: string; path: string; sha256: string; role: 'image' | 'video' | 'svg' | 'pdf' | 'extraction';
};

/** git 워크트리의 맨 위인 폴더. commonDir 는 그 리포의 워크트리들이 함께 쓰는 git 폴더의 실제 경로, branch 는 체크아웃한 브랜치(분리된 HEAD 면 null)다 */
export type CheckoutJson = { commonDir: string; branch: string | null };

/** 폴더가 git 워크트리의 맨 위이면 그 체크아웃, 아니면(하위 폴더, 리포가 아님, 없는 폴더) null 이다. 배선이 workspaces 의 readCheckout 을 넣는다 */
export type ReadCheckout = (folder: string) => Promise<CheckoutJson | null>;

/**
 * 내용 폴더의 덱이 가리키는 매체. 덱마다 구간 차례로 적고, segment 는 구간 id(읽지 못했으면 null)다. unreadable 은 덱 파일을
 * 읽지 못한 덱의 id 다. 배선이 deck-catalog 의 listDeckMedia 가 낸 값을 넘긴다
 */
export type DeckMediaJson = {
	decks: { id: string; media: { segment: string | null; skipped?: true; sha256: string }[] }[];
	unreadable: string[];
};
