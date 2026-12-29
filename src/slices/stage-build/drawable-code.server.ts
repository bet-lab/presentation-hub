// 그려 보면 앞뒤가 같은지 알 수 있는 장면인지 코드의 글로 가린다. 그려 보는 쪽은 발표를 처음부터 끝까지 한 번 넘기며 무대가 건네는 시각만
// 흐르게 한다. 그래서 눌러야 나타나는 것, 제 시계로 움직이는 것, 화면에 나오지 않고 다른 기능이 읽는 것이 있으면 그림이 같아도 장면이
// 같다고 할 수 없다. 글에 비슷한 낱말만 있어도 그런 장면으로 본다. 틀려도 앞 모습이 하나 더 남을 뿐이다.
// 묶은 글은 아주 길 수 있다. 걸리는 시간이 글의 길이에 비례하도록, 되풀이하는 낱말마다 뒤를 끝까지 읽게 되는 식을 쓰지 않는다.
import { QUIET_EVENT } from '../../platform/quiet-events.ts';

/** 창 전체에서 듣는 포인터. 켜지 않은 도구처럼 듣기만 하고 아무 일도 하지 않는 처리기가 있어, 그려 보는 쪽이 하나씩 확인한다 */
const POINTER = /^(?:click|(?:pointer|mouse)[a-z]+)$/;
const LISTENER = /\baddEventListener\(\s*(?:(['"`])([\w:-]+)\1)?/g;
const WINDOW = /(?:^|[^\w$.])(?:window|document|globalThis|self)\??\.$/;
const BEFORE = 60;

/** at 에서 부르는 것이 창의 것인지. 부르는 자리의 바로 앞만 본다 */
function onWindow(code: string, at: number): boolean {
	const before = code.slice(Math.max(0, at - BEFORE), at).trimEnd();
	return before.endsWith('.') ? WINDOW.test(before) : before !== '' || at < BEFORE;
}

/** 요소에서 입력을 듣거나, 포인터가 아닌 입력을 듣거나, 무엇을 듣는지 글자로 적지 않았다 */
const listens = (code: string): boolean => [...code.matchAll(LISTENER)].some(({ index, 2: name }) =>
	name === undefined || !(QUIET_EVENT.test(name) || (POINTER.test(name) && onWindow(code, index))));

/** 컴포넌트가 듣는 입력과, 가리키거나 골랐을 때의 스타일 */
const INPUT = [
	/\$\.delegated?\(/,
	/\$\.event\((?!\s*['"](?:load|error|resize|loadeddata|visibilitychange|(?:webgl)?context(?:lost|restored))['"])/,
	/\bon(?:click|dblclick|auxclick|contextmenu|pointer[a-z]+|mouse[a-z]+|touch[a-z]+|key[a-z]+|wheel|drag[a-z]*|drop|input|beforeinput|change|focus[a-z]*|blur|submit|scroll[a-z]*)\b/,
	/\$\.bind_(?:value|checked|group|files|select_value|focused|content_editable|property)\b/,
	/:(?:hover|active|focus(?:-visible|-within)?|checked|target|fullscreen)\b/i
];
/** 누르거나 채울 수 있는 요소, 제 시계로 도는 요소 */
const ELEMENTS = [
	/<(?:a|audio|button|details|dialog|embed|iframe|input|label|marquee|object|select|summary|textarea|video|animate\w*|set)[\s/>]/i,
	/\bcreateElement(?:NS)?\((?:[^,()]*,\s*)?['"`](?:a|button|details|dialog|input|label|marquee|object|select|summary|textarea|animate\w*|set)['"`]/i,
	/['"`](?:audio|embed|iframe|video)['"`]/, /\bnew Audio\b/, /\bfollowClip\b/
];
/** 브라우저의 시계로 움직인다. 무대는 멈춘 자리에서만 맞춰 주므로 넘기는 사이의 모습을 다시 만들 수 없다 */
const MOTION = [
	/@keyframes\b/i, /\b(?:animation|transition)[a-z-]{0,40}['"]?\s*[:=,]/i, /\.animate\(/, /\b(?:Animation|KeyframeEffect)\b/, /\bstartViewTransition\b/
];
/** 문서 밖의 것을 받거나 읽는다 */
const OUTSIDE = [
	/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|SharedWorker|Worker|BroadcastChannel|localStorage|sessionStorage|indexedDB|geolocation)\b/,
	/\blocation\??\.(?:hash|search|href|pathname|host|hostname|origin)\b/
];
/** 전역 객체 names 에 allowed 말고 다른 것을 묻거나, 객체를 통째로 담거나 넘긴다. 글이나 주석에 든 같은 낱말은 지나간다 */
const asks = (names: string, allowed: string): RegExp[] => [
	new RegExp(`(?<![\\w$./-])(?:${names})(?:\\??\\.(?!(?:${allowed}))[\\w$]|\\[)`),
	new RegExp(`(?:[=>([{,:?!&|]|\\.\\.\\.|\\b(?:return|typeof|in|of))\\s?(?:${names})\\b(?!\\??\\.|[["'\`:])`)
];
/**
 * 창과 기기의 형편에 따라 달라진다. 견줄 때는 창 하나로만 본다. 물을 수 있는 이름이 많아 창과 문서는 장면이 그리는 데 쓰는 것만 지나간다:
 * 요소를 만들어 붙이기, 글꼴 받기, 누른 자리의 요소 찾기, 꺼진 도구의 표시 보기, 화면의 배율에 맞춰 선명하게 그리기. sceneStyle 은 장면을 묶을
 * 때 스타일을 싣는 줄이다
 */
const WINDOWED = [
	...asks('document', String.raw`createElement(?:NS)?\(|(?:add|remove)EventListener\(|fonts\b|elementsFromPoint\(|body\.append\(|documentElement(?:\.(?:get|has)Attribute\(|,)`),
	...asks('window|globalThis|self', String.raw`(?:(?:add|remove)EventListener|devicePixelRatio|matchMedia|sceneStyle)\b`),
	...asks('screen', '(?!)'),
	/\bownerDocument\b(?!\??\.createElement(?:NS)?\()|\bdefaultView\b/,
	/\bmatchMedia\b(?!\(\s?(['"`])\(resolution:[^()]*\)\1\s?\))/,
	/\b(?:(?:inner|outer)(?:Width|Height)|visualViewport|fullscreenElement|activeElement|hasFocus|navigator)\b/,
	/@media\b/i, /[\s:(,+*/-][\d.]+[dls]?v(?:w|h|min|max|i|b)\b/i
];
/** 묶지 않고 남긴 패키지. 안에서 무엇을 듣고 어떻게 움직이는지 글에 없다. 허브가 주는 것 가운데 입력을 듣지 않는 것만 지나간다 */
const PACKAGE = [
	/(?:^[ \t]*import|\bfrom)[ \t]*(['"`])(?!(?:svelte(?:\/(?:easing|internal\/[\w/-]+))?|@presentation-hub\/scene-kit(?:\/[\w/-]+)?)\1)[\w@$#~./-]+\1/m,
	/\bimport\s*\(/
];
/** 그림에 나오지 않는다. 고칠 물체를 고를 때의 이름, 모핑이 잇는 자리, 편집 화면에서만 보이는 것이다 */
const UNSEEN = [
	/\bdata-(?:object|anchor)\b/, /\bdataset(?:\??\.|\s?(?:\?\.)?\[\s?['"`])(?:object|anchor)\b/,
	/\b(?:drawObject|useObjectAt|objectAt|collectAnchor)\b/, /['"`]edit['"`]/
];

const UNDRAWABLE = [...INPUT, ...ELEMENTS, ...MOTION, ...OUTSIDE, ...WINDOWED, ...PACKAGE, ...UNSEEN];

/** 묶은 장면의 글 하나를 본다. 그려 보면 가릴 수 있으면 true 다 */
export const isDrawable = (code: string): boolean => !listens(code) && !UNDRAWABLE.some((pattern) => pattern.test(code));
