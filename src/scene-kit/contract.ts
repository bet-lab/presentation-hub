// 플러그인 경계의 꼴이라 값 클래스가 아니라 원시값이다.
export type Canvas = { width: 1280; height: 720 | 800 };

// props 와 canvas 는 값이다. 바뀌면 호출하는 쪽이 새 객체로 넘겨야 하고, scene-kit 은 참조로 비교한다.
// 같은 객체를 제자리에서 고쳐 다시 넘기면 바뀐 것으로 보지 않는다(지원하지 않는다).
export type SceneInput<P = Record<string, unknown>> = {
	progress: number;
	time: number;
	readonly props: Readonly<P>;
	phase: 'entering' | 'active' | 'leaving' | 'idle';
	mode: 'present' | 'edit' | 'capture';
	seed: number;
	readonly canvas: Readonly<Canvas>;
};

// update 는 그 값으로 다 그렸을 때 끝나는 약속을 돌려줄 수 있다. 돌려주지 않으면 돌아온 순간 준비된 것이다.
// ready 는 첫 그리기의 약속이다. 거절은 실패다. 기다리는 쪽(무대의 ready())은 2단계에 짓는다.
export type MountedScene<P> = {
	ready?: Promise<void>;
	update(input: SceneInput<P>): void | Promise<void>;
	destroy(): void;
};

export type Mount<P = Record<string, unknown>> = (
	target: HTMLElement,
	input: SceneInput<P>
) => MountedScene<P>;
