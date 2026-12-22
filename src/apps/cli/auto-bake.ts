import { autoBakeMain } from '../../slices/stage-build/index.server.ts';
import { bakePorts } from './bake-ports.ts';

await autoBakeMain(process.stdin, process.stdout, bakePorts);
