import type { RequestHandler } from './$types';

// 발표자 보기의 지금 화면과 다음 화면이 iframe으로 여는 문서다. stage-build의 cardDocument가 404·503을 가른다.
export const GET: RequestHandler = ({ locals, params }) => locals.hub.card(params.id);
