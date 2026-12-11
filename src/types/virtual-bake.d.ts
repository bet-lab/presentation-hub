// 굽기(scripts/bake/build.ts)가 만드는 장면 목록. 굽는 장면만 들고, 함수들은 이미 불러온 모듈을 바로 돌려준다.
// 장면 폴더의 경로(dir)는 싣지 않는다.
declare module 'virtual:bake-scenes' {
	export const scenes: readonly import('virtual:scenes').SceneEntry[];
}
