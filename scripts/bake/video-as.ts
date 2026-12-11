// inline 으로 구운 파일이 HTML 안에 넣은 영상을 넘기는 주소의 꼴. 아무것도 import 하지 않는 모듈이다. 굽기와 함께
// tests/e2e/offline.spec.ts 와 실제 Safari 시험이 이 값을 읽는데, 이 파일만 부르므로 시험 작업자가 Vite 를 불러오지 않는다.
export type VideoAs = 'data-url' | 'blob-url';

// 잠정 선택: Chrome·WebKit 에서 두 꼴 모두 file:// 오프라인 시험을 통과해, 큰 영상을 긴 문자열 주소로 넘기지 않는
// 'blob-url' 을 골랐다(docs/checks/inline-video.md). 최종 선택은 실제 Safari 결과를 같은 표에 더해 정한다.
// tests/e2e/offline.spec.ts 는 이 값으로 필수 꼴을 정하고, 다른 꼴의 시험에 @observe 꼬리표를 단다.
export const DEFAULT_VIDEO_AS: VideoAs = 'blob-url';
