// 밖에서 받는 함수. 슬라이스끼리 import하지 않으므로 꼴은 JSON 과 바이트로 받는다.
// 부르는 쪽(시험 도움 파일, 5단계의 배선)이 허브 설정과 장면 목록 함수를 묶어 인자 하나짜리 함수로 넘긴다.

/**
 * 진입점(boot(scenes) 를 내보내는 모듈의 절대 경로)과 sceneIds 의 장면을 청크 하나로 묶는다.
 * leftovers 는 그 청크와 CSS 밖에 남은 산출물의 이름이다.
 */
export type BuildSingleFile = (req: {
	entry: string;
	sceneIds: string[];
}) => Promise<
	| {
			ok: true;
			js: string;
			css: string;
			leftovers: string[];
			theme?: { tokens: Record<string, string>; fontNotices: string[] };
	  }
	| { ok: false; errors: { rule: string; scene: string | null; message: string }[] }
>;

/** 매체의 바이트와 형식. 열쇠는 64자 소문자 sha256 이다. 없으면 null 이다 */
export type ReadMedia = (sha256: string) => Promise<{ bytes: Uint8Array; type: string } | null>;
