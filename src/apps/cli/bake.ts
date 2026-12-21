#!/usr/bin/env node
import { bakeMain } from '../../slices/stage-build/index.server.ts';
import { bakePorts } from './bake-ports.ts';

process.exitCode = await bakeMain(process.argv.slice(2), process.env, process.cwd(), import.meta.url, bakePorts);
