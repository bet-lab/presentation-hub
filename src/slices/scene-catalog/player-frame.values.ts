// 허브 화면이 iframe 으로 띄운 플레이어 문서의 파일. 이름은 세대 안의 경로(assets/_player-<해시>.js 등)이고 세대 id 를 담지 않는다.

/** 플레이어 문서가 싣는 파일(js·css) 하나의 세대 안 이름 */
export class PlayerFileName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static of(text: string): PlayerFileName {
		return new PlayerFileName(text);
	}

	equals(other: PlayerFileName): boolean {
		return this.text === other.text;
	}
}
