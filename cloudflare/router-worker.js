/**
 * Front-door Cloudflare Worker (`familytree-router`) for familytree.bryanjohnson.dev
 * and legacy *.red-cottage.org redirects.
 *
 * - Redirects legacy *.red-cottage.org hosts (301) to familytree.bryanjohnson.dev/{family}/.
 * - Routes /{family}/* on familytree.bryanjohnson.dev to the matching family tree Worker
 *   via Service Bindings with X-Mount-Prefix set so session cookies and media-unlock links
 *   stay scoped to each mount path.
 * - Serves the Johnson tree directly at the root of familytree.bryanjohnson.dev when no
 *   family prefix is present.
 */

const CANONICAL_HOST = 'familytree.bryanjohnson.dev';

const LEGACY_REDIRECTS = {
  'johnson.red-cottage.org': 'johnson',
  'family.red-cottage.org': 'johnson',
  'orlandi.red-cottage.org': 'orlandi',
};

const ROUTES = {
  johnson: 'JOHNSON',
  orlandi: 'ORLANDI',
  ofarrell: 'OFARRELL',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const legacySlug = LEGACY_REDIRECTS[url.hostname.toLowerCase()];
    if (legacySlug) {
      const suffix = url.pathname.startsWith('/') ? url.pathname : `/${url.pathname}`;
      url.protocol = 'https:';
      url.hostname = CANONICAL_HOST;
      url.port = '';
      url.pathname = `/${legacySlug}${suffix}`;
      return new Response(null, {
        status: 301,
        headers: {
          Location: url.toString(),
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    const pathname = url.pathname;
    const match = pathname.match(/^\/([^/]+)(\/.*)?$/);
    if (match) {
      const rawSlug = match[1];
      const slug = rawSlug.toLowerCase();
      const rest = match[2] || '';
      const bindingName = ROUTES[slug];
      if (bindingName && env[bindingName]) {
        if (!rest || rawSlug !== slug) {
          url.pathname = `/${slug}${rest || '/'}`;
          return Response.redirect(url.toString(), 301);
        }
        const upstreamUrl = new URL(url.toString());
        upstreamUrl.pathname = rest;
        const headers = new Headers(request.headers);
        headers.set('X-Mount-Prefix', `/${slug}`);
        const forwarded = new Request(upstreamUrl.toString(), {
          method: request.method,
          headers,
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
          redirect: 'manual',
        });
        return env[bindingName].fetch(forwarded);
      }
    }

    const headers = new Headers(request.headers);
    headers.delete('X-Mount-Prefix');
    const forwarded = new Request(url.toString(), {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    });
    return env.JOHNSON.fetch(forwarded);
  },
};
