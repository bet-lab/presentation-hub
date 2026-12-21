// 플러그인 경계의 꼴이라 값 클래스가 아니라 원시값이다.
export type Canvas = { width: 1280; height: 720 | 800 };

// props 와 canvas 는 값이다. 바뀌면 호출하는 쪽이 새 객체로 넘긴다.
// scene-kit 은 props 를 참조로, canvas 를 width·height 값으로 비교한다.
// 같은 props 를 제자리에서 고쳐 다시 넘기면 바뀐 것으로 보지 않는다. Readonly 는 얕으니 안쪽 값도 고치지 않는다.
export type SceneInput<P = Record<string, unknown>> = {
	progress: number;
	time: number;
	readonly props: Readonly<P>;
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

// update 는 그 값으로 다 그렸을 때 끝나는 약속을 돌려줄 수 있다. 돌려주지 않으면 돌아온 순간 준비된 것이다.
// ready 는 첫 그리기의 약속이다. 거절은 실패다. 무대의 준비됨이 이 약속과 update 가 돌려준 약속을 기다린다.
export type MountedScene<P> = {
	ready?: Promise<void>;
	/** 선언한 이름으로 현재 그림을 찾는다. 보이지 않거나 따로 그릴 수 없으면 null 이다 */
	collectAnchor?(name: string): SceneAnchor | null;
	update(input: SceneInput<P>): void | Promise<void>;
	destroy(): void;
};

export type Mount<P = Record<string, unknown>> = (
	target: HTMLElement,
	input: SceneInput<P>
) => MountedScene<P>;
