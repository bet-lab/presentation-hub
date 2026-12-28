import { MediaQuery } from "svelte/reactivity";

// 사이드바가 시트로 열리는 폭. 첫 그림을 가리는 hub.css와 맞춘다.
const DEFAULT_MOBILE_BREAKPOINT = 1024;

export class IsMobile extends MediaQuery {
	constructor(breakpoint: number = DEFAULT_MOBILE_BREAKPOINT) {
		super(`width < ${breakpoint}px`);
	}
}
