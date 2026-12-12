// 서버 면. 플레이어와 장면을 세대로 빌드하고, 그 빌드를 따로 된 프로세스로 돌린다.
// 이 면에서 나가는 어느 파일도 맨 위에서 vite 를 불러오지 않는다(서버 프로세스는 vite 를 싣지 않는다).
export { buildGeneration, buildSingleFile } from './builder.server.ts';
export type { BuildLog, SingleFileJson } from './builder.server.ts';
export { builderMain, runBuilderProcess } from './builder-process.server.ts';
export type { ManifestJson } from './generation.values.ts';
export type { BuildErrorJson, BuildJson, BuildRequestJson, BuiltGenerationJson } from './generation.wire.ts';
export type { ListScenes, ListScenesResult, SceneListJson } from './ports.ts';
