// Unqueue's no-wallet testnet demo server.
//
// Public state reads work with only the committed config/testnet.mjs or a local
// deployments/<name>.json. Scenario and sandbox writes require the role secrets
// below; they are loaded from the environment only and are never written to
// disk or returned by the API:
//   DEMO_ADMIN_SECRET, DEMO_AGENT_SECRET, DEMO_HOLDER_SECRET,
//   DEMO_LP_SECRET, DEMO_RWA_ISSUER_SECRET, DEMO_USDC_ISSUER_SECRET
//
// Run: npm start

import { appendFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createDemo, loadDeployment, ROLE_SECRET_NAMES } from './demo-core.mjs';
import { createDemoApi } from './demo-api.mjs';
import { createSandbox } from './sandbox-core.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const deploymentName = process.env.DEPLOYMENT ?? 'testnet';
const publicPath = path.join(root, 'web', 'public');
const evidencePath = path.join(root, 'docs', 'TESTNET-EVIDENCE.md');
const deployment = await loadDeployment({ root, deploymentName });

const demo = createDemo({
  deployment,
  deploymentName,
  env: process.env,
  onEvidence: (text) => appendFile(evidencePath, text),
});
const sandbox = createSandbox({
  deployment,
  env: process.env,
});
const api = createDemoApi({
  demo,
  sandbox,
  cooldownMs: Number(process.env.DEMO_SCENARIO_COOLDOWN_MS ?? 10_000),
  sandboxCooldownMs: Number(process.env.DEMO_SANDBOX_COOLDOWN_MS ?? 60_000),
});

const staticTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

function json(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  response.end(JSON.stringify(body));
}

function readBody(request, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const error = new Error('request body too large');
        error.statusCode = 413;
        reject(error);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

async function staticFile(response, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (relative.includes('..') || relative.includes('\\')) return false;
  try {
    const data = await readFile(path.join(publicPath, relative));
    const contentType = staticTypes[path.extname(relative).toLowerCase()] ?? 'application/octet-stream';
    response.writeHead(200, {
      'content-type': contentType,
      'x-content-type-options': 'nosniff',
      'cache-control': relative.startsWith('fonts/') ? 'public, max-age=86400' : 'no-cache',
    });
    response.end(data);
    return true;
  } catch {
    return false;
  }
}

const httpServer = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  try {
    const body = request.method === 'POST' ? await readBody(request) : null;
    const result = await api.handle({
      method: request.method,
      pathname: url.pathname,
      clientKey: request.socket.remoteAddress ?? 'unknown',
      headers: request.headers,
      body,
    });
    if (result) {
      response.writeHead(result.status, result.headers);
      response.end(JSON.stringify(result.body));
      return;
    }
    if (request.method === 'GET' && await staticFile(response, url.pathname)) return;
    json(response, 404, { error: 'not found' });
  } catch (error) {
    console.error(error);
    json(response, error.statusCode ?? 500, { error: error.message, details: error.details ?? null });
  }
});

httpServer.listen(Number(process.env.PORT ?? 8080), () => {
  const configured = Object.values(demo.secretsConfigured).filter(Boolean).length;
  const sandboxConfigured = Object.values(sandbox.meta().secrets).filter((value) => value === 'valid').length;
  console.log(`Unqueue demo: http://localhost:${process.env.PORT ?? 8080}`);
  console.log(`Deployment: ${deploymentName}; scenario secrets configured: ${configured}/${Object.keys(ROLE_SECRET_NAMES).length}; sandbox secrets configured: ${sandboxConfigured}/4`);
});
