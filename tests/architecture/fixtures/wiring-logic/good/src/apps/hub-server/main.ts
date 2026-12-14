import { createServer } from 'node:http';
import { scan } from '../../slices/a/index.server.ts';

const port = Number(process.env.PORT ?? 4173);
createServer((request, response) => scan(request, response)).listen(port);
