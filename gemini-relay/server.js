// ============================================================================
// DREAMSPEAK-SEL - Gemini Relay
// ----------------------------------------------------------------------------
// Chuyen tiep yeu cau Gemini API toi Google tu mot khu vuc Google ho tro
// (vi du Render Oregon/US). Dung khi may chu chinh bi Google tra loi
// "User location is not supported for the API use".
//
// Relay KHONG luu khoa API. Khoa di kem trong query string cua chinh yeu cau
// va duoc chuyen tiep nguyen ven qua HTTPS toi Google.
//
// Chi cho phep duong dan /v1beta/... de tranh bi dung lam proxy mo.
// ============================================================================

const http = require('http');

const TARGET = 'https://generativelanguage.googleapis.com';
const PORT = Number(process.env.PORT || 8080);
const UPSTREAM_TIMEOUT_MS = 25000;

function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store'
    });
    res.end(body);
}

async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
    // Kiem tra suc khoe
    if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
        return sendJson(res, 200, {
            ok: true,
            service: 'dreamspeak-gemini-relay',
            region: process.env.RENDER_REGION || process.env.REGION || 'unknown',
            target: TARGET
        });
    }

    // Chi chuyen tiep cac endpoint Gemini
    if (!req.url || !req.url.startsWith('/v1beta/')) {
        return sendJson(res, 404, {
            error: { status: 'NOT_FOUND', message: 'Only /v1beta/* is forwarded.' }
        });
    }

    const headers = {
        'Content-Type': req.headers['content-type'] || 'application/json'
    };
    if (req.headers['x-goog-api-key']) headers['x-goog-api-key'] = req.headers['x-goog-api-key'];

    let body;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        body = await readBody(req);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
        const upstream = await fetch(TARGET + req.url, {
            method: req.method,
            headers,
            body,
            signal: controller.signal
        });
        const buffer = Buffer.from(await upstream.arrayBuffer());
        res.writeHead(upstream.status, {
            'Content-Type': upstream.headers.get('content-type') || 'application/json',
            'Content-Length': buffer.length,
            'Cache-Control': 'no-store'
        });
        res.end(buffer);
    } catch (err) {
        const aborted = err && (err.name === 'AbortError');
        sendJson(res, aborted ? 504 : 502, {
            error: {
                status: aborted ? 'RELAY_TIMEOUT' : 'RELAY_ERROR',
                message: String((err && err.message) || err)
            }
        });
    } finally {
        clearTimeout(timer);
    }
});

server.listen(PORT, () => {
    console.log('[gemini-relay] listening on ' + PORT + ' -> ' + TARGET);
    // Tu ping qua URL cong khai de Render Free khong cho service "ngu" sau ~15 phut.
    const selfUrl = String(process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
    if (selfUrl) {
        setInterval(() => {
            fetch(selfUrl + '/health').catch(() => {});
        }, 10 * 60 * 1000).unref();
        console.log('[gemini-relay] self keep-alive every 10 min -> ' + selfUrl);
    }
});
