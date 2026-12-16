// 화면 부품이 함께 쓰는 생김새. 부품(src/hub-ui/ui)의 기본 클래스 위에 얹는 것만 둔다.

/** 입력 칸(글 한 줄, 여러 줄, 고르기, 묶은 입력 칸)의 면과 테두리. 테두리는 놓이는 면과 3:1 이상 벌어진다 */
export const FIELD = 'rounded-lg border-field-border bg-card';

/**
 * 부품이 아닌 조작부(링크, 썸네일, 손잡이)와 채운 단추의 초점 테두리. 요소에서 2px 띄운 2px 선이다.
 * outline-solid 는 부품이 outline-none 으로 꺼 둔 선을 초점 때 다시 켠다
 */
export const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid';
