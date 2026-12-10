const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
]);

function stripSecureFromCookie(cookie) {
  return cookie.replace(/;\s*Secure(?=\s*;|\s*$)/gi, '');
}

export async function proxyRequest(request, upstreamPort) {
  const incomingUrl = new URL(request.url);
  const targetUrl = `http://127.0.0.1:${upstreamPort}${incomingUrl.pathname}${incomingUrl.search}`;
  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower) || lower === 'host' || lower === 'accept-encoding') return;
    forwardHeaders.append(key, value);
  });
  forwardHeaders.set('accept-encoding', 'identity');
  forwardHeaders.set('host', incomingUrl.host || 'localhost:3000');
  forwardHeaders.set('x-forwarded-host', incomingUrl.host || 'localhost:3000');
  forwardHeaders.set('x-forwarded-proto', incomingUrl.protocol.replace(':', '') || 'http');
  forwardHeaders.set('x-forwarded-for', '127.0.0.1');

  let upstream;
  try {
    upstream = await fetch(targetUrl, {
      method,
      headers: forwardHeaders,
      body: hasBody ? request.body : undefined,
      duplex: 'half',
      redirect: 'manual',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return Response.json({ error: 'Cal.diy backend is unavailable', detail }, { status: 502 });
  }

  const headers = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      HOP_BY_HOP_HEADERS.has(lower) ||
      lower === 'set-cookie' ||
      lower === 'content-encoding' ||
      lower === 'content-length'
    ) return;
    if (lower === 'location') {
      const upstreamOrigins = [`http://127.0.0.1:${upstreamPort}`, 'http://acde.local'];
      let location = value;
      try {
        const parsed = new URL(value, incomingUrl);
        if (upstreamOrigins.includes(parsed.origin)) {
          location = `${incomingUrl.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
        }
      } catch {
        // Preserve malformed upstream Location values unchanged.
      }
      headers.set('location', location);
      return;
    }
    headers.append(key, value);
  });

  const cookies = typeof upstream.headers.getSetCookie === 'function'
    ? upstream.headers.getSetCookie()
    : [];
  for (const cookie of cookies) {
    headers.append('set-cookie', incomingUrl.protocol === 'http:' ? stripSecureFromCookie(cookie) : cookie);
  }

  if (method !== 'HEAD' && (upstream.headers.get('content-type') || '').includes('text/html')) {
    let html = await upstream.text();
    html = html.includes('</body>')
      ? html.replace('</body>', '<script src="/__dopame.js"></script></body>')
      : `${html}<script src="/__dopame.js"></script>`;
    return new Response(html, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  }

  return new Response(method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}
