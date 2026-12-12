// 플러그인 경계의 꼴이라 값 클래스가 아니라 원시값이다.
export type Canvas = { width: 1280; height: 720 | 800 };

export type SceneInput<P = Record<string, unknown>> = {
	progress: number;
	time: number;
	props: P;
	phase: 'entering' | 'active' | 'leaving' | 'idle';
	mode: 'present' | 'edit' | 'capture';
	seed: number;
	canvas: Canvas;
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
