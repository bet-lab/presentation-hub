// hub-ui 밖의 파일은 이 규칙이 보지 않는다
export const load = (): Promise<Response> => fetch('/x');
