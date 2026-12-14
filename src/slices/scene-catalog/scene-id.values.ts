// 장면 id. 폴더 이름이 곧 id 라서, 장면 코드를 돌리지 않고도 목록을 만들 수 있다.

export class InvalidSceneId {
	declare private readonly nominal: void;
}

// 소문자·숫자 덩어리를 `-` 로 잇고, 변형은 `--` 한 번으로만 붙인다(예: panning-board--dense).
const SCENE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

export class SceneId {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: string): SceneId | InvalidSceneId {
		return SCENE_ID.test(raw) ? new SceneId(raw) : new InvalidSceneId();
	}

	equals(other: SceneId): boolean {
		return this.text === other.text;
	}

	// 글자 차례. 목록을 늘 같은 순서로 내기 위해 둔다.
	compareTo(other: SceneId): number {
		if (this.text < other.text) return -1;
		return this.text > other.text ? 1 : 0;
	}
}
