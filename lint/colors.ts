// CSS Color 4 <named-color>. transparent 와 currentColor 는 고정 팔레트 색이 아니다.
import parse from 'postcss-value-parser';
import palette from 'tailwindcss/colors';

const NAMES = new Set(`aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown
burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod
darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue
firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew
hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray
lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid
mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise
palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown
salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan
teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(/\s+/));

const COLOR_PROPERTY =
	/^(?:--.+|(?:[\w-]+-)?color|background(?:-image)?|border(?:-(?:left|right|top|bottom|(?:inline|block)(?:-start|-end)?|image(?:-source)?))?|outline|(?:text|box)-shadow|text-(?:decoration|emphasis)|column-rule|fill|stroke|filter|caret)$/i;

/** 색을 받는 속성 안의 낱말만 본다. url, 문자열, 주석과 var(--red)의 변수 이름은 색이 아니다. */
export const namedColors = (property: string, value: string): string[] => {
	if (!COLOR_PROPERTY.test(property)) return [];
	const found: string[] = [];
	parse(value).walk((node) => {
		if (node.type === 'function' && node.value.toLowerCase() === 'url') return false;
		if (node.type === 'word' && NAMES.has(node.value.toLowerCase())) found.push(node.value);
	});
	return found;
};

// 설치된 Tailwind 의 색 계열과 실제 단계만 받는다. bg-background 등 허브 토큰과 text-sm 등 크기는 제외한다.
const PALETTE = new Set(['black', 'white', ...Object.entries(palette).flatMap(([family, shades]) =>
	typeof shades === 'string' ? [] : Object.keys(shades).map((shade) => `${family}-${shade}`)
)]);
const COLOR_UTILITY =
	/^(?:bg|text|decoration|placeholder|border(?:-[xytrblse])?|divide|outline|(?:inset-)?ring(?:-offset)?|(?:inset-|drop-|text-)?shadow|from|via|to|accent|caret|fill|stroke)$/;

/** 변형을 벗긴 유틸리티가 기본 팔레트 색을 지정하는가 */
export const usesPalette = (utility: string): boolean => {
	const match = /^([\w-]+?)-([a-z]+(?:-\d+)?)(?:\/.+)?$/.exec(utility);
	return match !== null && COLOR_UTILITY.test(match[1] ?? '') && PALETTE.has(match[2] ?? '');
};

/** 색을 받을 수 있는 Tailwind 임의 값. font-[red] 같은 글꼴 이름은 제외한다. */
export const hasNamedUtilityColor = (name: string, value: string): boolean =>
	COLOR_UTILITY.test(name) && namedColors('color', value.replace(/^color:/, '')).length > 0;
