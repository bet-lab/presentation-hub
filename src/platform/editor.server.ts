/** 지금 처리하는 요청을 누가 보냈는지 읽고, 그 요청이 만드는 커밋에 남긴다. 권한을 주는 데에는 쓰지 않는다. */
import { AsyncLocalStorage } from 'node:async_hooks';

/** 허브가 스스로 하거나 같은 기기의 명령이 시킨 일의 저자다. 커밋한 쪽은 늘 허브다. */
export const HUB_NAME = 'Presentation Hub';
export const HUB_EMAIL = 'hub@localhost';

const LOGIN = 'tailscale-user-login';
const NAME = 'tailscale-user-name';
const PROXY = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', LOGIN, NAME];
const MAX_LETTERS = 80;

/**
 * 다른 기기에서 온 요청은 프록시를 거친다. 허브가 이 기기에서만 듣고, Tailscale Serve가 이 헤더들을 늘 새로 적기 때문이다. 보낸 쪽이 Host를
 * 이 기기의 주소로 꾸며도 여기서 드러난다.
 */
export const forwarded = (headers: Headers): boolean => PROXY.some((name) => headers.has(name));

/** Tailscale은 ASCII 밖의 글자가 든 이름을 `=?utf-8?q?…?=`로 적는다(RFC 2047). 읽을 수 없으면 빈 글이다. */
function decoded(raw: string): string {
	try {
		return raw.replace(/=\?utf-8\?q\?([^?]*)\?=(?:\s+(?==\?utf-8\?q\?))?/gi, (_, word: string) =>
			decodeURIComponent(word.replaceAll('%', '%25').replaceAll('_', ' ').replaceAll('=', '%')));
	} catch {
		return '';
	}
}

/** 커밋의 저자로 쓸 수 있는 글만 남긴다. 이메일은 내용 저장소를 받는 모두에게 보이므로 @ 앞만 쓴다. */
function readable(raw: string): string | null {
	const text = raw.replace(/([^\s@<>()]*)@[^\s@<>()]*/g, '$1').replace(/[\p{Cf}<>]/gu, '').replace(/[\p{C}\s]+/gu, ' ').trim();
	const name = [...text].slice(0, MAX_LETTERS).join('').trim();
	// Git은 앞뒤의 문장 부호를 떼어 내고, 남는 글자가 없으면 커밋하지 않는다.
	return /[\p{L}\p{N}]/u.test(name) ? name : null;
}

/** 이 요청을 보낸 사람의 이름이다. Tailscale이 사람을 적지 않았으면(태그를 단 기기) null이다. */
export const editorName = (headers: Headers): string | null =>
	readable(decoded(headers.get(NAME) ?? '')) ?? readable(headers.get(LOGIN) ?? '');

/** 이미 만든 커밋에서 읽은 저자다. 허브가 한 일이면 null이다. 허브 밖에서 만든 커밋의 이름에는 이메일이 들어 있을 수 있어 똑같이 거른다. */
export const editorOf = (author: string): string | null => author === HUB_NAME ? null : readable(author);

const editing = new AsyncLocalStorage<string | null>();

/** job과 거기서 시작한 일이 만드는 커밋에 이 이름을 적는다. */
export const byEditor = <T>(name: string, job: () => T): T => editing.run(name, job);

/** 요청을 처리하다가 다른 사람이 고친 것을 대신 저장할 때 쓴다. 요청한 사람이 고친 것으로 남지 않는다. */
export const byHub = <T>(job: () => T): T => editing.run(null, job);

/** 지금 하는 일을 시킨 사람이다. 허브가 스스로 하는 일과 같은 기기의 명령에는 없다. */
export const nameOfEditor = (): string | null => editing.getStore() ?? null;

const NO_NAME = '고치는 사람의 이름을 알 수 없어 저장하지 않았습니다. Tailscale에 사람 계정으로 로그인한 기기에서 열어 주세요.';

/**
 * 고치는 요청을 보낸 사람의 이름으로 처리한다. 다른 기기에서 왔는데 이름이 없으면 처리하지 않는다. 읽기와, 콘텐츠를 고치지 않는다고 부르는 쪽이
 * 알려 준 요청(harmless)은 이름이 없어도 된다. 거절의 본문은 화면과 명령이 함께 읽는다.
 */
export async function edited(request: Request, run: () => Response | Promise<Response>, harmless = false): Promise<Response> {
	const { method, headers } = request;
	if (harmless || method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || !forwarded(headers)) return run();
	const name = editorName(headers);
	if (name !== null) return byEditor(name, run);
	return Response.json({ state: 'rejected', code: 'no-name', message: NO_NAME }, { status: 403, headers: { 'cache-control': 'no-store' } });
}

/** Git이 새 커밋에 적을 저자다. 커밋한 쪽은 부르는 쪽이 허브로 둔다. */
export const authorEnvironment = () => ({ GIT_AUTHOR_NAME: nameOfEditor() ?? HUB_NAME, GIT_AUTHOR_EMAIL: HUB_EMAIL });
