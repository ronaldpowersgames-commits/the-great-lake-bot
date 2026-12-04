const { createHash } = require('node:crypto');

const graph = 'https://graph.microsoft.com/v1.0';
const graphScopes = ['User.Read', 'Chat.Read'];
const scopes = ['offline_access', ...graphScopes.map(scope => 'https://graph.microsoft.com/' + scope)];
const chatIdPattern = /^[A-Za-z0-9_.:@-]{1,200}$/;
const trustedLinks = new Set(['teams.microsoft.com', 'teams.cloud.microsoft', 'outlook.office365.com']);
const excerpts = 'Message excerpts are bounded. Graph access depends on your organization’s permissions and retention.';

function plainText(value) {
  if (typeof value !== 'string') return '';
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.slice(0, 16000)
    .replace(/<\/?(?:br|div|p|li)(?:\s[^>]*?)?\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (match, entity) => {
      entity = entity.toLowerCase();
      if (Object.hasOwn(entities, entity)) return entities[entity];
      const code = entity.startsWith('#x') ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : match;
    }).trim().slice(0, 2500);
}

function messageLink(value) {
  try {
    const link = new URL(value);
    if (link.protocol === 'https:' && trustedLinks.has(link.hostname) && !link.username && !link.password && !link.port) return link.href;
  } catch {}
  return null;
}

function fromGraph(message, chatId, timestamp, { summary, title, url } = {}) {
  if (typeof message?.id !== 'string' || !message.id || !chatIdPattern.test(chatId || '') || message.deletedDateTime) return null;
  const sender = message.from?.user || message.from?.emailAddress || message.from?.application;
  return {
    id: message.id, conversation: chatId, threadId: chatId, timestamp: timestamp(message.createdDateTime),
    subject: title || message.subject || undefined, participants: [sender?.displayName || sender?.name || sender?.address].filter(Boolean),
    text: message.body?.contentType === 'text' ? String(message.body.content || '').slice(0, 2500) : plainText(message.body?.content || summary),
    url: messageLink(message.webUrl || message.webLink || url)
  };
}

function createTeamsProvider(env, { request, endpoint, timestamp, ConnectionError }) {
  const tenant = env.TEAMS_TENANT_ID || 'organizations';
  const authority = 'https://login.microsoftonline.com/' + tenant + '/oauth2/v2.0';
  const scope = scopes.join(' ');

  async function grant(fields) {
    const token = await request(authority + '/token', {
      form: { client_id: env.TEAMS_CLIENT_ID, client_secret: env.TEAMS_CLIENT_SECRET, scope, ...fields }
    });
    const granted = new Set(String(token.scope || '').toLowerCase().split(/\s+/)
      .map(value => value.replace(/^https:\/\/graph\.microsoft\.com\//, '')));
    if (!graphScopes.every(value => granted.has(value.toLowerCase()))) throw new ConnectionError('provider_access_limited', 403);
    return token;
  }

  async function graphPage(path, params, token, cursor) {
    const url = endpoint(graph + path, params);
    const continuation = value => {
      try {
        const link = new URL(value);
        if (link.origin === url.origin && !link.username && !link.password && !link.hash &&
            decodeURIComponent(link.pathname) === decodeURIComponent(url.pathname) &&
            (link.searchParams.has('$skiptoken') || link.searchParams.has('$skip'))) return link;
      } catch {}
      return null;
    };
    const target = cursor ? continuation(cursor) : url;
    if (!target) throw new ConnectionError('invalid_cursor', 400);
    const data = await request(target, { token });
    const next = continuation(data['@odata.nextLink']);
    return { items: data.value || [], cursor: next?.href || null, incomplete: Boolean(data['@odata.nextLink']) && !next };
  }

  return {
    id: 'teams', label: 'Microsoft Teams', scopes,
    capabilities: ['search', 'threads', 'inbox'],
    detail: 'Read chat messages from a Microsoft work or school account. Your organization may require approval.',
    configured: Boolean(env.TEAMS_CLIENT_ID && env.TEAMS_CLIENT_SECRET &&
      (tenant === 'organizations' || /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(tenant))),
    authorization(state, callback, verifier) {
      return endpoint(authority + '/authorize', {
        client_id: env.TEAMS_CLIENT_ID, redirect_uri: callback, response_type: 'code', response_mode: 'query',
        prompt: 'select_account', state, scope,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'
      });
    },
    async exchange(code, callback, verifier) {
      const token = await grant({ grant_type: 'authorization_code', code, redirect_uri: callback, code_verifier: verifier });
      return { ...token, inboxGranted: true };
    },
    refresh(refreshToken) {
      return grant({ grant_type: 'refresh_token', refresh_token: refreshToken });
    },
    async identify(token) {
      const user = await request(endpoint(graph + '/me', { $select: 'id,displayName,mail,userPrincipalName' }), { token });
      if (typeof user.id !== 'string' || !user.id) throw new ConnectionError('provider_account_unknown');
      return { account: user.id, workspace: null, display: user.mail || user.userPrincipalName || user.displayName };
    },
    async search(connection, query, cursor) {
      const from = Number(cursor || 0);
      const size = 15;
      if (!Number.isSafeInteger(from) || from < 0 || from > 990 || from % size) throw new ConnectionError('invalid_cursor', 400);
      const data = await request(graph + '/search/query', { token: connection.token, json: {
        requests: [{ entityTypes: ['chatMessage'], query: { queryString: query }, from, size }]
      } });
      const containers = (data.value || []).flatMap(item => item.hitsContainers || []);
      const records = containers.flatMap(item => (item.hits || []).map(hit =>
        fromGraph(hit.resource, hit.resource?.chatId, timestamp, { summary: hit.summary }))).filter(Boolean);
      const more = containers.some(item => item.moreResultsAvailable);
      const next = more && from + size <= 990 ? String(from + size) : null;
      return { records, cursor: next, limits: [excerpts, ...(more && !next ? ['Teams search reached its result limit. Narrow the query to read more.'] : [])] };
    },
    async thread(connection, id, cursor) {
      if (!chatIdPattern.test(id)) throw new ConnectionError('invalid_thread', 400);
      const page = await graphPage('/chats/' + encodeURIComponent(id) + '/messages', { $top: 20 }, connection.token, cursor);
      return { records: page.items.map(message => fromGraph(message, id, timestamp)).filter(Boolean), cursor: page.cursor,
        limits: [excerpts, ...(page.incomplete ? ['Teams reported more messages without a usable continuation.'] : [])] };
    },
    async inbox(connection, cursor) {
      const page = await graphPage('/chats', { $top: 15, $expand: 'lastMessagePreview',
        $orderby: 'lastMessagePreview/createdDateTime desc' }, connection.token, cursor);
      return { records: page.items.map(chat => fromGraph(chat.lastMessagePreview, chat.id, timestamp,
        { title: chat.topic, url: chat.webUrl })).filter(Boolean), cursor: page.cursor,
      limits: ['Shows one recent message per available chat. Open a chat to read more.',
        ...(page.incomplete ? ['Teams reported more chats without a usable continuation.'] : [])] };
    }
  };
}

module.exports = { createTeamsProvider };
