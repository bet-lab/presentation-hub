import { PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom';

/**
 * 마우스와 펜은 옮겨야 끌기가 시작된다. 라이브러리의 기본값은 0.2초만 눌러도 끌기로 바꾼다.
 * 그러면 천천히 누르거나 화면이 바빠 놓기가 늦게 전해질 때 고르기가 사라진다.
 * 손가락은 화면을 넘기는 동작과 구별하려고 잠시 눌러야 집는다.
 */
export const dragSensors = [PointerSensor.configure({
	activationConstraints: ({ pointerType }) => [pointerType === 'touch'
		? new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })
		: new PointerActivationConstraints.Distance({ value: 5 })]
})];
