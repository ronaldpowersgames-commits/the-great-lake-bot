(function (root) {
  const platforms = [
    { type: 'phone', label: 'Phone', placeholder: 'Phone number', inputMode: 'tel' },
    { type: 'sms', label: 'Text message (SMS)', placeholder: 'Phone number', inputMode: 'tel' },
    { type: 'imessage', label: 'iMessage', placeholder: 'Phone number or email' },
    { type: 'email', label: 'Email', placeholder: 'Email address', inputMode: 'email' },
    { type: 'gmail', label: 'Gmail', placeholder: 'Email address', inputMode: 'email' },
    { type: 'whatsapp', label: 'WhatsApp', placeholder: 'Phone with country code or link', hosts: ['wa.me', 'whatsapp.com'] },
    { type: 'instagram', label: 'Instagram', placeholder: '@username or profile link', hosts: ['instagram.com'], profile: 'https://www.instagram.com/' },
    { type: 'facebook', label: 'Facebook', placeholder: 'Username or profile link', hosts: ['facebook.com', 'fb.com'], profile: 'https://www.facebook.com/' },
    { type: 'messenger', label: 'Messenger', placeholder: 'Username or chat link', hosts: ['messenger.com', 'm.me'], profile: 'https://m.me/' },
    { type: 'linkedin', label: 'LinkedIn', placeholder: 'Public profile link or profile name', hosts: ['linkedin.com'], profile: 'https://www.linkedin.com/in/' },
    { type: 'slack', label: 'Slack', placeholder: 'Profile link or member ID', hosts: ['slack.com', 'slack-gov.com'] },
    { type: 'teams', label: 'Microsoft Teams', placeholder: 'Work email or chat link', hosts: ['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft'] },
    { type: 'signal', label: 'Signal', placeholder: 'Share link, username, or phone', hosts: ['signal.me'] },
    { type: 'telegram', label: 'Telegram', placeholder: '@username, international phone, or link', hosts: ['t.me', 'telegram.me'], profile: 'https://t.me/' },
    { type: 'discord', label: 'Discord', placeholder: 'Username or profile link', hosts: ['discord.com', 'discordapp.com'] },
    { type: 'x', label: 'X / Twitter', placeholder: '@username or profile link', hosts: ['x.com', 'twitter.com'], profile: 'https://x.com/' },
    { type: 'tiktok', label: 'TikTok', placeholder: '@username or profile link', hosts: ['tiktok.com'], profile: 'https://www.tiktok.com/@' },
    { type: 'youtube', label: 'YouTube', placeholder: '@handle or channel link', hosts: ['youtube.com', 'youtu.be'], profile: 'https://www.youtube.com/@' },
    { type: 'web', label: 'Website', placeholder: 'Website or profile URL', inputMode: 'url' },
    { type: 'other', label: 'Other', placeholder: 'Profile URL or contact identifier' }
  ];
  const byType = new Map(platforms.map(platform => [platform.type, platform]));
  const unsafeCharacters = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;
  const explicitScheme = /^[a-z][a-z0-9+.-]*:/i;
  const bareDomain = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#]|$)/i;
  const credentialField = /^(?:token|(?:access|refresh|id|oauth)[_-]?token|api[_-]?key|client[_-]?secret|session[_-]?id|password|passkey)$/i;
  const profileHandle = new Map([
    ['instagram', /^[a-z0-9._]{1,30}$/i], ['facebook', /^[a-z0-9.]{1,80}$/i],
    ['messenger', /^[a-z0-9.]{1,80}$/i], ['linkedin', /^[a-z0-9-]{1,80}$/i],
    ['telegram', /^[a-z0-9_]{1,80}$/i], ['x', /^[a-z0-9_]{1,15}$/i],
    ['tiktok', /^[a-z0-9._]{1,80}$/i], ['youtube', /^[\p{L}\p{N}._-]{1,80}$/u]
  ]);

  function emailAddress(input) {
    const match = /^([a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64})@([a-z0-9.-]{1,253})$/i.exec(input.replace(/^mailto:/i, ''));
    if (!match || match[1].startsWith('.') || match[1].endsWith('.') || match[1].includes('..')) return '';
    const domain = match[2].toLowerCase();
    if (!domain.includes('.') || !domain.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return '';
    return match[1] + '@' + domain;
  }

  function phoneNumber(input) {
    if (!/^\+?[\d\s().\-\u2010-\u2013]+$/u.test(input)) return '';
    const digits = input.replace(/\D/g, '');
    if (digits.length < 3 || digits.length > 15) return '';
    return (input.startsWith('+') ? '+' : '') + digits;
  }

  function webUrl(input, hosts) {
    const bare = bareDomain.test(input);
    if (/\s|\\/.test(input) || (!bare && !/^https:\/\/[^/]/i.test(input))) return null;
    try {
      const url = new URL(bare ? 'https://' + input : input);
      if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
      if (hosts && !hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return null;
      const fragments = new URLSearchParams(url.hash.slice(1));
      if ([...url.searchParams.keys(), ...fragments.keys()].some(name => credentialField.test(name))) return null;
      return url.href;
    } catch { return null; }
  }

  function contactFor(platform, input) {
    const { type, hosts, profile } = platform;
    if (['email', 'gmail', 'teams', 'imessage'].includes(type)) {
      const address = emailAddress(input);
      if (address) {
        if (type === 'teams') return { value: address, url: 'https://teams.microsoft.com/l/chat/0/0?users=' + encodeURIComponent(address) };
        if (type === 'imessage') return { value: address, url: '' };
        const [name, domain] = address.split('@');
        return { value: address, url: 'mailto:' + encodeURIComponent(name) + '@' + domain };
      }
      if (type === 'email' || type === 'gmail') return null;
    }
    if (['phone', 'sms', 'imessage', 'whatsapp', 'signal', 'telegram'].includes(type)) {
      const prefix = type === 'phone' ? /^tel:/i : ['sms', 'imessage'].includes(type) ? /^sms:/i : null;
      const value = phoneNumber(prefix ? input.replace(prefix, '') : input);
      if (value) {
        if (type === 'whatsapp') return /^\+?[1-9]\d{6,14}$/.test(value) ? { value, url: 'https://wa.me/' + value.replace(/^\+/, '') } : null;
        if (type === 'telegram') return /^\+[1-9]\d{6,14}$/.test(value) ? { value, url: 'https://t.me/' + value } : null;
        if (type === 'signal') return { value, url: '' };
        return { value, url: (type === 'phone' ? 'tel:' : 'sms:') + value };
      }
      if (['phone', 'sms', 'imessage'].includes(type)) return null;
    }
    if (explicitScheme.test(input) || (bareDomain.test(input) && (hosts?.some(host => input.toLowerCase().includes(host)) || !hosts))) {
      const url = webUrl(input, hosts);
      return url ? { value: url, url } : null;
    }
    if (type === 'web' || type === 'whatsapp' || type === 'teams' || /[<>{}/?#]/u.test(input)) return null;
    const handle = input.replace(/^@/, '');
    if (profile && profileHandle.get(type)?.test(handle)) {
      return { value: input, url: profile + encodeURIComponent(handle.toLowerCase()) };
    }
    return input.length <= 160 ? { value: input, url: '' } : null;
  }

  function resolveLink(raw) {
    const platform = byType.get(raw?.type);
    const value = typeof raw?.value === 'string' ? raw.value.trim() : '';
    const label = typeof raw?.label === 'string' ? raw.label.trim() : '';
    if (!platform || !value || value.length > 2048 || label.length > 64 || unsafeCharacters.test(value + label)) return null;
    const contact = contactFor(platform, value);
    return contact ? { link: { type: platform.type, value: contact.value, label }, url: contact.url } : null;
  }

  function normalizeLink(raw) { return resolveLink(raw)?.link || null; }

  function actionUrl(raw) { return resolveLink(raw)?.url || ''; }

  function normalizeLinks(list) {
    const links = new Map();
    for (const raw of Array.isArray(list) ? list : []) {
      const resolved = resolveLink(raw);
      if (!resolved) continue;
      const { link, url } = resolved;
      const normalizedDestination = url.replace(/^https:\/\/www\./i, 'https://').replace(/\/$/, '');
      const key = link.type + '|' + (normalizedDestination || link.value.toLowerCase());
      const previous = links.get(key);
      if (!previous || (!previous.label && link.label)) links.set(key, link);
    }
    return [...links.values()];
  }

  function mergeLinks(target, source) {
    return normalizeLinks([...(Array.isArray(target) ? target : []), ...(Array.isArray(source) ? source : [])]);
  }

  function createEditor(list, { onChange = () => {} } = {}) {
    const document = list.ownerDocument;
    const rows = new Map();

    function insert(link) {
      const row = document.createElement('div');
      row.className = 'crew-profile-link-row';
      const platform = document.createElement('select');
      platform.setAttribute('aria-label', 'Profile link type');
      for (const optionType of platforms) {
        const option = document.createElement('option');
        option.value = optionType.type;
        option.textContent = optionType.label;
        platform.append(option);
      }
      platform.value = link?.type || 'other';
      const value = document.createElement('input');
      value.type = 'text';
      value.value = link?.value || '';
      value.maxLength = 2048;
      value.autocomplete = 'off';
      value.spellcheck = false;
      value.setAttribute('autocapitalize', 'none');
      value.setAttribute('aria-label', 'Profile link or contact');
      const label = document.createElement('input');
      label.type = 'text';
      label.value = link?.label || '';
      label.placeholder = 'Label (optional)';
      label.maxLength = 64;
      label.setAttribute('aria-label', 'Profile link label (optional)');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'crew-modal-cancel crew-profile-link-remove';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove profile link');
      const setPlaceholder = () => {
        const selected = byType.get(platform.value);
        value.placeholder = selected.placeholder;
        value.inputMode = selected.inputMode || 'text';
      };
      setPlaceholder();
      platform.onchange = () => { setPlaceholder(); onChange(); };
      value.oninput = () => { value.removeAttribute('aria-invalid'); onChange(); };
      label.oninput = () => { value.removeAttribute('aria-invalid'); onChange(); };
      remove.onclick = () => { rows.delete(row); row.remove(); onChange(); };
      row.append(platform, value, label, remove);
      list.append(row);
      rows.set(row, { platform, value, label });
      return platform;
    }

    return {
      reset(links) {
        rows.clear();
        list.replaceChildren();
        for (const link of normalizeLinks(links)) insert(link);
      },
      add() { insert().focus(); onChange(); },
      read() {
        const links = [];
        for (const { platform, value, label } of rows.values()) {
          if (!value.value.trim() && !label.value.trim()) continue;
          const link = normalizeLink({ type: platform.value, value: value.value, label: label.value });
          if (!link) {
            value.setAttribute('aria-invalid', 'true');
            return { links: [], invalid: value };
          }
          links.push(link);
        }
        return { links: normalizeLinks(links), invalid: null };
      }
    };
  }

  const api = { platforms, normalizeLink, normalizeLinks, mergeLinks, actionUrl, createEditor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LakeCrewProfileLinks = api;
})(typeof window === 'undefined' ? globalThis : window);
