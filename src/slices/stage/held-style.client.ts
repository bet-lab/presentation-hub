// 스타일을 효력을 막은 채 문서에 걸어 읽고, 읽은 뒤에 효력을 주는 길. 테마 스타일(theme.client.ts)과 장면 스타일(place.client.ts)이 함께 쓴다.
// 효력을 막은 스타일은 브라우저가 "읽는 중인 스타일"로 세지 않는다. WebKit 은 읽는 중인 스타일이 문서에 하나라도 있으면 그 사이에 다
// 읽힌 다른 스타일도 쓰지 않으므로, 효력을 가진 채 걸면 옆 구간의 스타일을 받는 동안 지금 구간이 제 스타일 없이 선다.

/**
 * 읽는 동안 효력을 막는 media. 문서는 그 스타일을 받아 읽지만 규칙과 @font-face 를 쓰지 않는다. 링크의 media 속성에 이것을 달아 걸면
 * 읽은 시트의 미디어도 이것이 된다. 효력은 읽은 시트의 미디어를 바꿔 주고(giveEffect), 링크의 속성은 처음 건 그대로 둔다. WebKit 은
 * 링크의 media 속성을 지우면 시트를 새로 만들고 CSS 를 다시 청하기 때문이다
 */
export const HELD_MEDIA = 'not all';

/**
 * 읽은 시트가 효력을 막은 채인가. 링크의 media 속성이 아니라 시트의 미디어로 본다: 효력을 준 뒤에도 링크의 속성에는 HELD_MEDIA 가 남는다
 */
export const withheld = (sheet: CSSStyleSheet): boolean => sheet.media.mediaText === HELD_MEDIA;

/** 효력을 막아 읽은 시트에 효력을 준다. 막지 않은 시트는 그대로 둔다 */
export const giveEffect = (sheet: CSSStyleSheet): void => {
	if (withheld(sheet)) sheet.media.mediaText = 'all';
};
