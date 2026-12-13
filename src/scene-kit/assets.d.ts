// 장면 폴더의 작은 자산(그림, 글꼴)을 import 하면 빌드는 그 파일의 주소를 글로 준다. 내용 폴더의 타입 검사가 그것을
// 알도록 모듈을 선언한다. 내용 폴더의 tsconfig.json 이 include 로 이 파일(.hub/scene-kit/assets.d.ts)을 읽는다.
// 영상과 소리는 import 하지 않고 mediaUrl() 로 받으므로 여기에 두지 않는다.
// 허브 자신의 타입 검사는 Vite 의 선언을 쓰므로 이 파일을 읽지 않는다(허브 tsconfig.json 의 exclude).

declare module '*.svg' {
	const url: string;
	export default url;
}

declare module '*.png' {
	const url: string;
	export default url;
}

declare module '*.jpg' {
	const url: string;
	export default url;
}

declare module '*.jpeg' {
	const url: string;
	export default url;
}

declare module '*.gif' {
	const url: string;
	export default url;
}

declare module '*.webp' {
	const url: string;
	export default url;
}

declare module '*.avif' {
	const url: string;
	export default url;
}

declare module '*.woff' {
	const url: string;
	export default url;
}

declare module '*.woff2' {
	const url: string;
	export default url;
}

declare module '*.ttf' {
	const url: string;
	export default url;
}

declare module '*.otf' {
	const url: string;
	export default url;
}
