import { Accessibility, defaultPreset, PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom';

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

/**
 * 라이브러리의 접근성 플러그인은 뺀다. 끌 수 있는 단추의 aria-pressed를 끄는 중인지로 덮어써 고른 구간을 알릴 수 없고, 영어 안내를 붙인다.
 * 안내와 알림은 구간 목록이 한다. Safari에서도 단추에 초점이 가도록 끄는 단추에 tabindex를 직접 적는다.
 */
export const dragPlugins = defaultPreset.plugins.filter((plugin) => plugin !== Accessibility);
