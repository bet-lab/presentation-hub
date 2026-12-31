/** 명령과 화면이 같은 토큰 생성 실패를 구별한다. */
export class ThemeTokensError extends Error {
	declare private readonly nominal: void;

	static from(reason: string) {
		return new ThemeTokensError(reason);
	}
}
