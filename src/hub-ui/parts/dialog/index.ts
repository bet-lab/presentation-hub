/**
 * 허브의 대화 상자. 받은 부품(`ui/dialog`)을 바로 쓰지 않고 이것을 쓴다. 이름과 쓰는 법은 받은 부품과 같고 창(`Content`)만 다르다.
 * 창 안의 단추와 입력 칸은 기본 높이를 쓴다. 손가락 화면에서 44px 로 키우는 일은 창이 한다.
 * 제목은 `Title` 을 그대로 쓴다. 크기와 굵기는 `hub.css` 가 모든 창에서 하나로 정한다.
 */
export { Close, Description, Footer, Header, Root, Title, Trigger } from '$hub-ui/ui/dialog/index.ts';
export { default as Content } from './DialogContent.svelte';
