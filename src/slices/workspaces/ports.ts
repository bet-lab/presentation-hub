// 밖에서 받는 함수. 배선이 stage-build 의 세대 풀(GenerationPool)의 start·stop 을 넣는다.
// 감시 한도의 결정은 이 슬라이스가, 감시와 세대는 stage-build 가 갖는다. 오가는 값은 JSON 이다.

/** 그 이름의 작업 공간을 contentRoot 로 감시 빌드한다. 이미 시작한 이름이면 바로 ok 다 */
export type StartWorkspaceBuild = (o: { name: string; contentRoot: string }) => Promise<{ ok: true } | { ok: false; message: string }>;

/** 그 이름의 감시 빌드를 멈춘다. 시작하지 않은 이름이면 아무것도 하지 않는다 */
export type StopWorkspaceBuild = (o: { name: string }) => Promise<void>;
