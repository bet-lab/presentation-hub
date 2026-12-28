/** 수집 출처가 장면인 자료가 그 장면을 가리키는 꼴이다. 타일의 그림과, 장면을 지워도 되는지의 판정이 함께 쓴다. */
const PREFIX = 'scene:';

/** 출처(`collected.how`)로 적은 장면의 id다. 장면이 아니면 null이다. */
export const sceneOf = (how: string) => how.startsWith(PREFIX) ? how.slice(PREFIX.length) : null;
