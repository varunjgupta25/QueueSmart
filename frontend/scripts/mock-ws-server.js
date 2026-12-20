/**
 * Local fake WebSocket server for testing QueueSmart Phase 3 (dev tool, not shipped).
 *
 * Usage:
 *   1. In frontend/src/config.js, temporarily set: export const REALTIME = 'ws';
 *   2. From frontend/, start this server:
 *        node scripts/mock-ws-server.js
 *   3. In another terminal from frontend/, start Vite:
 *        npm run dev
 *
 * Interactive terminal commands:
 *   called <token_id> <counter>        e.g. called T-008 3
 *   soon <token_id> <eta_minutes>      e.g. soon T-008 5
 *   skipped <token_id>                 e.g. skipped T-008
 *   update <service> [token_id...]     e.g. update cash  (or: update cash T-008 T-009)
 *   hello [org_id]                     Re-send hello event
 *   unknown                            Send unknown event payload (resilience test)
 *   badjson                            Send malformed JSON frame (resilience test)
 *   clients                            List connected clients
 *   help                               Show command list
 *   quit                               Stop server
 */

import readline from 'node:readline';
import { WebSocket, WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8000);
const clientsBySocket = new Map(); // WebSocket -> { orgId }

const wss = new WebSocketServer({ port: PORT });

function parseOrgId(reqUrl) {
  const path = (reqUrl || '').split('?')[0];
  const match = path.match(/^\/ws\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(payload, targetOrgId = null) {
  let count = 0;
  for (const [ws, meta] of clientsBySocket.entries()) {
    if (targetOrgId && meta.orgId !== targetOrgId) continue;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      count += 1;
    }
  }
  return count;
}

function broadcastRaw(rawText, targetOrgId = null) {
  let count = 0;
  for (const [ws, meta] of clientsBySocket.entries()) {
    if (targetOrgId && meta.orgId !== targetOrgId) continue;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(rawText);
      count += 1;
    }
  }
  return count;
}

function buildSampleTokens(service, tokenIds = ['T-008', 'T-009', 'T-010']) {
  return tokenIds.map((id, idx) => {
    const numMatch = id.match(/(\d+)/);
    const num = numMatch ? Number(numMatch[1]) : idx + 1;
    return {
      id,
      user_email: idx === 0 ? 'user@example.com' : `visitor${idx + 1}@example.com`,
      org_id: 'o1',
      service,
      number: num,
      status: 'waiting',
      position: idx + 1,
      eta_minutes: idx * 3,
      counter: null,
      joined_at: new Date().toISOString(),
    };
  });
}

function printHelp() {
  console.log(`
Commands:
  called <token_id> <counter>        -> { event: "called", token_id, counter }
  soon <token_id> <eta_minutes>      -> { event: "your_turn_soon", token_id, eta_minutes }
  skipped <token_id>                 -> { event: "skipped", token_id }
  update <service> [token_id...]     -> { event: "queue_update", service, tokens: [...] }
  hello [org_id]                     -> { event: "hello", org }
  unknown                            -> { event: "unknown_event_test", ts }
  badjson                            -> sends malformed JSON frame
  clients                            -> show connected sockets
  quit                               -> exit
`);
}

wss.on('connection', (ws, req) => {
  const orgId = parseOrgId(req.url);
  if (!orgId) {
    ws.close(4000, 'Expected /ws/{org_id}');
    return;
  }

  clientsBySocket.set(ws, { orgId });
  console.log(`[ws] client connected: org=${orgId} (total=${clientsBySocket.size})`);
  sendJson(ws, { event: 'hello', org: orgId });

  ws.on('close', () => {
    clientsBySocket.delete(ws);
    console.log(`[ws] client disconnected: org=${orgId} (total=${clientsBySocket.size})`);
  });

  ws.on('error', (err) => {
    console.warn(`[ws] client error (org=${orgId}):`, err.message);
  });
});

wss.on('listening', () => {
  console.log(`[mock-ws-server] listening on ws://localhost:${PORT}/ws/{org_id}`);
  printHelp();
});

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: 'ws> ',
});

rl.prompt();

rl.on('line', (line) => {
  const parts = line.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    rl.prompt();
    return;
  }

  const [cmd, ...args] = parts;

  switch (cmd.toLowerCase()) {
    case 'called': {
      const tokenId = args[0] || 'T-008';
      const counter = Number(args[1] || 1);
      const sent = broadcast({ event: 'called', token_id: tokenId, counter });
      console.log(`sent called (${tokenId}, counter=${counter}) to ${sent} client(s)`);
      break;
    }

    case 'soon':
    case 'your_turn_soon': {
      const tokenId = args[0] || 'T-008';
      const etaMinutes = Number(args[1] ?? 6);
      const sent = broadcast({
        event: 'your_turn_soon',
        token_id: tokenId,
        eta_minutes: etaMinutes,
      });
      console.log(`sent your_turn_soon (${tokenId}, eta=${etaMinutes}) to ${sent} client(s)`);
      break;
    }

    case 'skipped': {
      const tokenId = args[0] || 'T-008';
      const sent = broadcast({ event: 'skipped', token_id: tokenId });
      console.log(`sent skipped (${tokenId}) to ${sent} client(s)`);
      break;
    }

    case 'update': {
      const service = args[0] || 'cash';
      const tokenIds = args.length > 1 ? args.slice(1) : undefined;
      const tokens = buildSampleTokens(service, tokenIds);
      const sent = broadcast({ event: 'queue_update', service, tokens });
      console.log(`sent queue_update (${service}, ${tokens.length} tokens) to ${sent} client(s)`);
      break;
    }

    case 'hello': {
      const org = args[0] || 'o1';
      const sent = broadcast({ event: 'hello', org }, args[0] || null);
      console.log(`sent hello (org=${org}) to ${sent} client(s)`);
      break;
    }

    case 'unknown': {
      const sent = broadcast({ event: 'unknown_event_test', ts: Date.now() });
      console.log(`sent unknown event to ${sent} client(s)`);
      break;
    }

    case 'badjson': {
      const sent = broadcastRaw('{not-valid-json');
      console.log(`sent malformed JSON to ${sent} client(s)`);
      break;
    }

    case 'clients': {
      if (clientsBySocket.size === 0) {
        console.log('no connected clients');
      } else {
        let idx = 1;
        for (const [, meta] of clientsBySocket.entries()) {
          console.log(`  #${idx++}: org=${meta.orgId}`);
        }
      }
      break;
    }

    case 'help': {
      printHelp();
      break;
    }

    case 'quit':
    case 'exit': {
      wss.close(() => process.exit(0));
      return;
    }

    default: {
      console.log(`unknown command "${cmd}". Type "help" for commands.`);
    }
  }

  rl.prompt();
});
