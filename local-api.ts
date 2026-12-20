import {existsSync} from 'node:fs';
import type {IncomingMessage} from 'node:http';
import {join} from 'node:path';
import {loadEnv, type Plugin, type ViteDevServer} from 'vite';

/**
 * `npm run dev` serves the routes of api/ itself, with the variables of .env.local (the shared Redis), so HK runs
 * without `vercel dev`. Every request counts as the owner's (HK_LOCAL): only this Mac can reach it.
 */

/** Largest body taken. */
const MAX_BYTES = 5 * 1024 * 1024;

const readBody = async (request: AsyncIterable<Buffer>): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('Too big');
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
};

const route = async (server: ViteDevServer, request: IncomingMessage, url: URL, body?: Buffer): Promise<Response> => {
  const name = url.pathname.slice('/api/'.length).replace(/\/$/, '');
  if (!/^[a-z-]+$/.test(name) || !existsSync(join(server.config.root, 'api', `${name}.ts`))) {
    return Response.json({error: 'No such route'}, {status: 404});
  }
  const module = (await server.ssrLoadModule(`/api/${name}.ts`)) as Record<
    string,
    (request: Request) => Promise<Response>
  >;
  const handler = module[request.method ?? 'GET'];
  if (!handler) return Response.json({error: 'Method not allowed'}, {status: 405});
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) if ('string' === typeof value) headers.set(key, value);

  return handler(new Request(url, {method: request.method, headers, body: body ? new Uint8Array(body) : undefined}));
};

export function localApi(mode: string): Plugin {
  return {
    name: 'hk-local-api',
    apply: 'serve',
    configureServer(server) {
      Object.assign(process.env, loadEnv(mode, server.config.root, ''), {HK_LOCAL: '1'});
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`);
        // Only a route (`/api/gear`): the app's own modules under api/ are Vite's to serve.
        if (!/^\/api\/[a-z-]+\/?$/.test(url.pathname)) return next();
        const answer = async () => {
          const hasBody = 'GET' !== request.method && 'HEAD' !== request.method;
          const result = await route(server, request, url, hasBody ? await readBody(request) : undefined);
          response.statusCode = result.status;
          result.headers.forEach((value, key) => response.setHeader(key, value));
          response.end(Buffer.from(await result.arrayBuffer()));
        };
        answer().catch(error => {
          response.statusCode = 500;
          response.end(String(error));
        });
      });
    },
  };
}
