/** 사람이 손대지 않아도 오는 사건의 이름. 이 밖의 사건을 듣는 장면은 넘겨 보기만 해서는 모습을 다 볼 수 없다 */
export const QUIET_EVENT = /^(?:load|error|resize|loadeddata|change|visibilitychange|(?:webgl)?context(?:lost|restored))$/;
