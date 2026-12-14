// 규칙이 글자로 읽는 예시 설정이다. 도구가 이 파일을 실행해도 아무것도 쓰지 않도록
// 진짜 sveltekit 플러그인을 가져오지 않고 같은 이름의 빈 함수를 쓴다.
const sveltekit = (options: object) => ({ name: 'example', options });

export default {
	plugins: [sveltekit({ files: { hooks: { client: 'src/client-hooks' }, serviceWorker: 'src/worker' } })]
};
