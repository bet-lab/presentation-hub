import type { SceneObject } from './contract.ts';

/** 그리는 자리에서 붙이는 이름표. 둘레는 그린 그림에서 재므로 적지 않는다 */
export type ObjectLabel = Omit<SceneObject, 'rect'>;

/** 무대가 물체를 찾거나 이름을 검사할 때만 컨텍스트에 이 이름의 함수를 단다. 장면 묶음마다 kit 사본이 따로 들어 모듈의 값은 나눠 쓰지 못한다 */
const OBJECT = Symbol.for('presentation-hub.object');

/**
 * 2D 캔버스에 물체 하나를 그리는 코드를 감싸 이름을 붙인다. 화면에 그릴 때는 draw 를 부르기만 한다.
 * 감싸지 않은 그림도 누르면 그린 코드의 줄이 간다. 번호나 값이 있는 물체에만 쓴다. 겹쳐 감싸면 안쪽에서 그린 것은 안쪽 물체의 것이다
 */
export function drawObject(context: CanvasRenderingContext2D, label: ObjectLabel, draw: () => void): void {
	const noting: CanvasRenderingContext2D & { [OBJECT]?(label: ObjectLabel, draw: () => void): void } = context;
	if (noting[OBJECT]) noting[OBJECT](label, draw);
	else draw();
}
