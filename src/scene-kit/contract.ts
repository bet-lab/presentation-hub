// 플러그인 경계의 꼴이라 값 클래스가 아니라 원시값이다.
export type Canvas = { width: 1280; height: 720 | 800 };

// props 와 canvas 는 값이다. 바뀌면 호출하는 쪽이 새 객체로 넘긴다.
// scene-kit 은 props 를 참조로, canvas 를 width·height 값으로 비교한다.
// 같은 props 를 제자리에서 고쳐 다시 넘기면 바뀐 것으로 보지 않는다. Readonly 는 얕으니 안쪽 값도 고치지 않는다.
export type SceneInput<P = Record<string, unknown>> = {
	progress: number;
	time: number;
	readonly props: Readonly<P>;
	readonly marks?: readonly { at: string; text: string; nth?: number; bold?: true; accent?: true }[];
	phase: 'entering' | 'active' | 'leaving' | 'idle';
	mode: 'present' | 'edit' | 'capture';
	seed: number;
	readonly canvas: Readonly<Canvas>;
};

/** 준비된 명령형 장면에서 얻은 앵커 하나. 함수와 버퍼는 플레이어 문서 안에서만 쓴다 */
export type SceneAnchor = {
	/** 장면 왼쪽 위 기준 논리 px. 모두 유한한 수이고 폭과 높이는 양수다 */
	readonly rect: Readonly<{ x: number; y: number; width: number; height: number }>;
	/**
	 * 무대가 논리 폭·높이에 맞춰 배율을 건 독립 투명 버퍼에 이 그림만 한 번 그린다.
	 * 앵커 왼쪽 위가 (0, 0)이다. 동기 호출 뒤에는 버퍼를 보관하거나 다시 그리지 않는다.
	 * void 는 비동기 함수도 받으므로 반환형을 undefined 로 한정한다.
	 */
	draw(context: CanvasRenderingContext2D): undefined;
	/**
	 * 짝을 확정한 뒤 원본에서 이 그림만 가리고, 종료·취소 때 쓸 복구 함수를 돌려준다.
	 * 가리기와 복구 모두 다른 앵커의 가림 상태와 나머지 그림을 그대로 둔다.
	 */
	hide(): () => void;
};

/**
 * 이름을 붙인 물체 하나. 누른 자리에서 무엇을 가리키는지 사람과 에이전트가 알아볼 이름과 자료다. 이름이 없는 그림도 종류와 그린 코드의
 * 줄이 저절로 가므로, 번호나 값이 있어 줄만으로는 가를 수 없는 물체에만 붙인다. 2D 캔버스는 drawObject 로, WebGL 은 objectAt 으로 붙인다.
 * HTML 과 SVG 는 요소에 data-object, data-object-id, data-object-from, data-object-<자료 이름> 을 단다.
 */
export type SceneObject = {
	/** 물체의 이름. 예: 막대, 건물 */
	readonly name: string;
	/** 이름이 같은 물체가 여럿일 때 가르는 번호나 자리. 가려지거나 옅어져도 바뀌지 않아야 한다 */
	readonly id?: string | number;
	/** 물체의 자료. 예: { 값: 42 } */
	readonly data?: Readonly<Record<string, string | number | boolean>>;
	/** 이 물체의 값이 덱 파일에 있는 자리. 구간의 props 에서 시작하는 JSON 포인터다. 예: /values/1/2 */
	readonly from?: string;
	/** 장면 왼쪽 위 기준 논리 px. 지금 보이는 물체의 둘레다 */
	readonly rect: Readonly<{ x: number; y: number; width: number; height: number }>;
};

/** 장면 왼쪽 위 기준 논리 px 의 한 점에서 맨 앞에 보이는 물체를 찾는다. 없으면 null 이다 */
export type ObjectAt = (x: number, y: number) => SceneObject | null;

// update 는 그 값으로 다 그렸을 때 끝나는 약속을 돌려줄 수 있다. 돌려주지 않으면 돌아온 순간 준비된 것이다.
// ready 는 첫 그리기의 약속이다. 거절은 실패다. 무대의 준비됨이 이 약속과 update 가 돌려준 약속을 기다린다.
export type MountedScene<P> = {
	ready?: Promise<void>;
	/** 선언한 이름으로 현재 그림을 찾는다. 보이지 않거나 따로 그릴 수 없으면 null 이다 */
	collectAnchor?(name: string): SceneAnchor | null;
	/** 마지막으로 그린 그림에서 그 점의 물체를 찾는다. 발표와 그림에는 쓰지 않고, 고칠 물체를 누를 때만 부른다 */
	objectAt?: ObjectAt;
	update(input: SceneInput<P>): void | Promise<void>;
	destroy(): void;
};

export type Mount<P = Record<string, unknown>> = (
	target: HTMLElement,
	input: SceneInput<P>
) => MountedScene<P>;
