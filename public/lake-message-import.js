(function (root) {
  const maxFileCharacters = 24_000_000;
  const maxRecords = 100_000;
  const maxConversations = 5_000;
  const listFields = ['conversations', 'threads', 'inbox', 'archived_threads', 'message_requests', 'messages',
    'transcript', 'conversation', 'data', 'export', 'facebook', 'messenger', 'instagram', 'your_facebook_activity',
    'your_instagram_activity', 'end_to_end_encrypted_chats'];
  const messageFields = ['messages', 'transcript'];
  const attachmentFields = {
    photos: 'photo', videos: 'video', audio_files: 'audio file', files: 'file', gifs: 'GIF',
    media: 'media item', attachments: 'attachment'
  };
  const displayName = value => typeof value === 'string' ? value : object(value) ?
    [value.name, value.displayName, value.username, value.id].find(candidate => typeof candidate === 'string') : '';
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const nonempty = value => typeof value === 'string' && value.trim() !== '';
  const text = (...values) => values.find(nonempty) || '';
  const rows = value => Array.isArray(value) ? value : [];
  const unsupported = 'No supported message export was found in this JSON.';
  const sizeError = 'These exports contain too many messages to preview together. Choose fewer conversation files.';
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  // Meta archives sometimes contain UTF-8 bytes stored as Latin-1 or Windows-1252 characters.
  const cp1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
  const continuation = '[\u0080-\u00bf' + cp1252 + ']';
  const byteSequences = new RegExp('[\u00c2-\u00df]' + continuation + '|[\u00e0-\u00ef]' + continuation.repeat(2) +
    '|[\u00f0-\u00f4]' + continuation.repeat(3), 'g');

  function unicode(value) {
    return value.replace(byteSequences, encoded => {
      try {
        return utf8.decode(Uint8Array.from(encoded, char => {
          const code = char.charCodeAt(0);
          return code <= 0xff ? code : 0x80 + cp1252.indexOf(char);
        }));
      } catch { return encoded; }
    });
  }

  function hash(value) {
    let first = 0x811c9dc5;
    let second = 0x9e3779b1;
    for (let index = 0; index < value.length; index++) {
      const unit = value.charCodeAt(index);
      first = Math.imul(first ^ unit, 0x01000193);
      second = Math.imul(second ^ unit, 0x85ebca6b);
    }
    return (first >>> 0).toString(36) + '-' + (second >>> 0).toString(36);
  }

  function platform(value) {
    if (typeof value !== 'string') return '';
    if (/\binstagram\b|your_instagram_activity/i.test(value)) return 'instagram';
    if (/\b(?:facebook|messenger)\b|your_facebook_activity|end_to_end_encrypted_chats/i.test(value)) return 'facebook';
    return '';
  }

  function messageValue(row) {
    return text(row.content, row.text, row.body, row.message);
  }

  function author(row) {
    return text(row.sender_name, row.senderName, displayName(row.sender), displayName(row.author), displayName(row.from),
      displayName(row.user), row.role);
  }

  function metaRow(row) {
    return object(row) && (typeof row.sender_name === 'string' || row.timestamp_ms != null);
  }

  function secureRow(row) {
    return object(row) && typeof row.senderName === 'string' && row.timestamp != null &&
      (row.type === 'text' || row.type === 'media' || Object.hasOwn(row, 'text') || Array.isArray(row.media));
  }

  function looksLikeMessage(row) {
    if (!object(row)) return false;
    if (metaRow(row) || secureRow(row)) return true;
    return !!author(row) && (messageValue(row) !== '' || Object.keys(attachmentFields).some(field => rows(row[field]).length));
  }

  function dateOf(row) {
    const raw = row.timestamp_ms ?? row.timestamp ?? row.createdAt ?? row.created_at ?? row.date ?? row.ts;
    if ((typeof raw === 'number' && Number.isFinite(raw)) || (typeof raw === 'string' && /^-?\d+(?:\.\d+)?$/.test(raw))) {
      const number = Number(raw);
      const milliseconds = row.timestamp_ms != null || secureRow(row) || Math.abs(number) >= 1e11;
      const date = new Date(milliseconds ? number : number * 1000);
      return Number.isFinite(date.getTime()) ? date.toISOString() : null;
    }
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}(?:T| |$)/.test(raw)) {
      const time = Date.parse(raw);
      if (Number.isFinite(time)) return new Date(time).toISOString();
    }
    return null;
  }

  function describe(row, normalize) {
    if (row.is_unsent === true || row.isUnsent === true || row.is_deleted === true || row.isDeleted === true ||
        /^(?:deleted|unsent)$/i.test(row.type || '')) {
      const deleted = row.is_deleted === true || row.isDeleted === true || /^deleted$/i.test(row.type || '');
      return { body: '', attachments: [deleted ? '[Message deleted]' : '[Message unsent]'], attachmentIds: [], reactions: [] };
    }
    const body = normalize(messageValue(row));
    const attachments = [];
    const attachmentIds = [];
    for (const [field, label] of Object.entries(attachmentFields)) {
      const items = rows(row[field]);
      if (!items.length) continue;
      const name = items.length === 1 ? label : items.length + ' ' + label + 's';
      attachments.push('[' + name[0].toUpperCase() + name.slice(1) + ']');
      attachmentIds.push([field, items.length, items.slice(0, 20).map(item => typeof item === 'string' ? item :
        text(item?.uri, item?.path, item?.name, item?.filename, item?.url)).sort()]);
    }
    if (row.sticker) {
      attachments.push('[Sticker]');
      attachmentIds.push(['sticker', text(row.sticker?.uri)]);
    }
    if (row.share) {
      const shareText = normalize(text(row.share?.share_text));
      attachments.push(shareText ? '[Shared content] ' + shareText : '[Shared content]');
      attachmentIds.push(['share', text(row.share?.link), shareText]);
    }
    if (!body && !attachments.length) {
      if (row.call_duration != null || /^call$/i.test(row.type || '')) attachments.push('[Call]');
      else if (/^(?:media|missed_call|audio|location|link|sticker)$/i.test(row.type || '')) {
        const category = row.type.replaceAll('_', ' ');
        attachments.push('[' + category[0].toUpperCase() + category.slice(1) + ']');
      }
    }
    const reactions = rows(row.reactions).slice(0, 30).flatMap(item => {
      const reaction = normalize(text(item?.reaction, item?.emoji));
      const actor = normalize(text(displayName(item?.actor), displayName(item?.senderName), displayName(item?.sender)));
      return reaction ? [actor ? actor + ' ' + reaction : reaction] : [];
    });
    return { body, attachments, attachmentIds, reactions };
  }

  const fileOrder = new Intl.Collator('en', { numeric: true });
  const compareRecords = (a, b) => (a.timestamp || '\uffff').localeCompare(b.timestamp || '\uffff') ||
    fileOrder.compare(a.fileName, b.fileName) || a.index - b.index;

  function parseFile(contents, name = 'messages.json') {
    if (typeof contents !== 'string' || contents.length > maxFileCharacters) throw new Error('Choose a message JSON file under 24 MB.');
    const fileName = String(name).replaceAll('\\', '/').slice(-500);
    let root;
    try { root = JSON.parse(contents.replace(/^\uFEFF/, '')); }
    catch { throw new Error('This file contains invalid JSON.'); }
    if (/^lake[-_/]/i.test(text(root?.format, root?.format_version))) {
      throw new Error('This is a Lake package. Use Import a Lake package instead.');
    }
    const candidates = [];
    function visit(value, hint, depth, groupKey) {
      if (depth > 5) return;
      if (candidates.length >= maxConversations) throw new Error(sizeError);
      if (Array.isArray(value)) {
        if (value.some(looksLikeMessage)) candidates.push({ group: {}, messages: value, hint, groupKey });
        else for (const [index, child] of value.entries()) visit(child, hint, depth + 1, groupKey + '/' + index);
        return;
      }
      if (!object(value)) return;
      const nextHint = platform(text(value.platform, value.app, value.source)) || hint;
      for (const field of messageFields) {
        if (Array.isArray(value[field]) && value[field].some(looksLikeMessage)) {
          candidates.push({ group: value, messages: value[field], hint: nextHint, groupKey });
          return;
        }
      }
      for (const field of listFields) {
        if (Object.hasOwn(value, field)) visit(value[field], platform(field) || nextHint, depth + 1, groupKey + '/' + field);
      }
    }
    visit(root, platform(fileName), 0, '');
    let skippedRecords = 0;
    let seenRecords = 0;
    const conversations = [];
    for (const { group, messages, hint, groupKey } of candidates) {
      seenRecords += messages.length;
      if (seenRecords > maxRecords) throw new Error(sizeError);
      const source = hint || (messages.some(secureRow) ? 'facebook' : messages.some(metaRow) ? 'meta' : 'json');
      const normalize = source === 'json' ? value => value : unicode;
      const declared = [...new Set(rows(group.participants).map(displayName).filter(nonempty).map(normalize))];
      const title = normalize(text(group.title, group.name, group.thread_name, group.threadName, group.conversationName,
        group.conversationTitle, declared.join(', '))) || 'Messages';
      const identity = text(group.thread_path, group.thread_id, group.threadId, group.conversation_id, group.conversationId);
      const fileGroup = fileName.replace(/(?:[_-](?:part[_-]?)?\d+)?\.json$/i, '');
      const fallback = [fileGroup, title, [...declared].sort(), candidates.length > 1 ? groupKey : ''];
      const id = source + '-' + hash(JSON.stringify(identity || fallback));
      const occurrences = new Map();
      const senders = new Set(declared);
      const records = [];
      for (const [index, row] of messages.entries()) {
        if (!looksLikeMessage(row)) { skippedRecords++; continue; }
        const sender = normalize(author(row)) || 'Unknown sender';
        const timestamp = dateOf(row);
        const { body, attachments, attachmentIds, reactions } = describe(row, normalize);
        const lines = [body, ...attachments, ...(reactions.length ? ['[Reactions] ' + reactions.join(', ')] : [])].filter(Boolean);
        if (!lines.length) { skippedRecords++; continue; }
        senders.add(sender);
        const explicit = text(row.message_id, row.messageId, typeof row.id === 'number' ? String(row.id) : row.id);
        const signature = hash(JSON.stringify(explicit || [sender, timestamp, body, attachmentIds, attachments,
          !body && !attachments.length ? reactions : undefined]));
        const occurrence = (occurrences.get(signature) || 0) + 1;
        occurrences.set(signature, occurrence);
        records.push({ id: id + ':' + signature + ':' + occurrence, sender, timestamp,
          text: lines.join('\n'), fileName, index: index + 1 });
      }
      if (records.length) conversations.push({ id, title, source, participants: [...senders], records: records.sort(compareRecords) });
    }
    if (!conversations.length) throw new Error(unsupported);
    return { conversations, skippedRecords };
  }

  function mergeFiles(parsedFiles) {
    const groups = new Map();
    let skippedRecords = 0;
    let count = 0;
    for (const file of parsedFiles) {
      skippedRecords += file.skippedRecords;
      for (const conversation of file.conversations) {
        count += conversation.records.length;
        if (count > maxRecords) throw new Error(sizeError);
        if (!groups.has(conversation.id)) groups.set(conversation.id, { ...conversation, participants: new Set(), records: new Map() });
        const group = groups.get(conversation.id);
        for (const person of conversation.participants) group.participants.add(person);
        for (const record of conversation.records) {
          const previous = group.records.get(record.id);
          if (!previous || record.text.length > previous.text.length ||
              (record.text.length === previous.text.length && compareRecords(record, previous) < 0)) {
            group.records.set(record.id, record);
          }
        }
      }
    }
    const conversations = [...groups.values()].map(group => ({ ...group, participants: [...group.participants],
      records: [...group.records.values()].sort(compareRecords) }));
    return { conversations, skippedRecords };
  }

  const api = { parseFile, mergeFiles, maxFileCharacters, maxRecords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LakeMessageImport = api;
})(typeof window === 'undefined' ? globalThis : window);
