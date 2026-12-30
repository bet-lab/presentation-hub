/**
 * 허브의 대화 상자. 받은 부품(`ui/dialog`)을 바로 쓰지 않고 이것을 쓴다. 이름과 쓰는 법은 받은 부품과 같고 창(`Content`)만 다르다.
 * 창 안의 단추와 입력 칸은 기본 높이를 쓴다. 손가락 화면에서 44px 로 키우는 일은 창이 한다.
 * 제목은 `Title` 을 그대로 쓴다. 크기와 굵기는 `hub.css` 가 모든 창에서 하나로 정한다.
 */
export { Close, Description, Footer, Header, Root, Title, Trigger } from '$hub-ui/ui/dialog/index.ts';
export { default as Content } from './DialogContent.svelte';

/**
 * 연 뒤에 내용이 더 오는 창의 `class`. 창의 위쪽을 고정해 아래로만 늘린다. 가운데에 두면 커질 때마다 위아래로 밀려 누르려던 단추가 옮겨 간다.
 * 17rem 은 이런 창 가운데 긴 것의 절반쯤이라, 다 채운 모습이 거의 가운데에 온다. 화면이 낮으면 위아래 5% 만 남기고 모두 쓴다.
 * 위에 알림이 떠 있으면 그 아래에서 시작한다.
 */
export const STEADY = '[--top:max(5dvh,50dvh-17rem,var(--toast-room,0px))] top-(--top) max-h-[calc(95dvh-var(--top))] translate-y-0';
