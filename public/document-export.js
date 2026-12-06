(function () {
  const mimeTypes = {
    txt: 'text/plain;charset=utf-8',
    md: 'text/markdown;charset=utf-8',
    csv: 'text/csv;charset=utf-8',
    tsv: 'text/tab-separated-values;charset=utf-8',
    json: 'application/json;charset=utf-8',
    html: 'text/html;charset=utf-8',
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
  const partialNotice = 'Partial reply — generation stopped before this reply was complete.';
  let pdfScripts;
  let favicon;

  function loadScript(source) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = source;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error('The PDF renderer could not load.'));
      };
      document.head.append(script);
    });
  }

  function preparePdf() {
    if (!pdfScripts) {
      pdfScripts = Promise.all([
        window.jspdf?.jsPDF || loadScript('/pdf-writer.js'),
        window.LakeTranscriptPdf || loadScript('/transcript-pdf.js?v=avatars')
      ]).catch(error => {
        pdfScripts = null;
        throw error;
      });
    }
    return pdfScripts;
  }

  function faviconData() {
    favicon ||= fetch('/icon.svg?v=wave').then(async response => {
      if (!response.ok) throw new Error('The Lake icon could not load.');
      return 'data:image/svg+xml,' + encodeURIComponent(await response.text());
    }).catch(() => {
      favicon = null;
      return '';
    });
    return favicon;
  }

  function senderLabel(message) {
    return [message.sender, message.time].filter(Boolean).join(' · ');
  }

  function markedText(message) {
    return message.replyIncomplete ? '[' + partialNotice + ']\n\n' + message.text : message.text;
  }

  function textDocument({ title, scope, messages }, type) {
    if (scope === 'wave' || scope === 'wave-excerpt') return markedText(messages[0]);
    const markdown = type === 'md';
    const sections = messages.map(message =>
      (markdown ? '## ' : '') + senderLabel(message) + '\n\n' + markedText(message)
    );
    return [(markdown ? '# ' : '') + title, ...sections].join('\n\n') + '\n';
  }

  function markdownTableRow(line) {
    if (!line || /^(?: {4}|\t)/.test(line)) return null;
    const input = line.trim();
    const cells = [];
    let field = '';
    let trailingPipe = false;
    for (let index = 0; index < input.length; index++) {
      const char = input[index];
      trailingPipe = char === '|';
      if (char === '\\' && ['|', '\\'].includes(input[index + 1])) {
        field += input[++index];
      } else if (trailingPipe) {
        cells.push(field.trim());
        field = '';
      } else {
        field += char;
      }
    }
    if (!cells.length) return null;
    if (input.startsWith('|')) cells.shift();
    if (!trailingPipe) cells.push(field.trim());
    return cells.length ? cells : null;
  }

  function fencedTableRows(lines, delimiter) {
    if (!lines.length) return null;
    const input = lines.join('\n') + '\n';
    const token = delimiter === '\t'
      ? /("(?:[^"]|"")*"|[^"\t\n]*)(\t|\n)/gy
      : /("(?:[^"]|"")*"|[^",\n]*)(,|\n)/gy;
    const rows = [];
    let row = [];
    while (token.lastIndex < input.length) {
      const match = token.exec(input);
      if (!match) return null;
      const [, value, separator] = match;
      row.push(value.startsWith('"') ? value.slice(1, -1).replace(/""/g, '"') : value);
      if (separator === '\n') {
        if (rows.length && row.length !== rows[0].length) return null;
        rows.push(row);
        row = [];
      }
    }
    return rows;
  }

  function singleTableRows(text) {
    const fencedTables = [];
    let fence = null;
    const markdownRows = text.split(/\r\n|\r|\n/).map(line => {
      const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
      if (fence) {
        if (marker && marker[1][0] === fence.marker[0] &&
            marker[1].length >= fence.marker.length && !marker[2].trim()) {
          if (fence.delimiter) fencedTables.push(fence);
          fence = null;
        } else if (fence.delimiter) {
          fence.lines.push(line);
        }
        return null;
      }
      if (!marker) return markdownTableRow(line);
      const [language] = marker[2].trim().toLowerCase().split(/\s+/, 1);
      const delimiter = ['csv', 'text/csv'].includes(language) ? ',' : language === 'tsv' ? '\t' : '';
      fence = { marker:marker[1], delimiter, lines:[] };
      return null;
    });
    if (fence?.delimiter) return null;

    const tableStarts = [];
    for (let index = 1; index < markdownRows.length; index++) {
      const header = markdownRows[index - 1];
      const divider = markdownRows[index];
      if (header && divider && divider.every(cell => /^:?-{3,}:?$/.test(cell))) {
        if (header.length !== divider.length) return null;
        tableStarts.push(index);
      }
    }
    if (tableStarts.length + fencedTables.length !== 1) return null;
    if (fencedTables.length) {
      const { lines, delimiter } = fencedTables[0];
      return fencedTableRows(lines, delimiter);
    }

    const [dividerIndex] = tableStarts;
    const header = markdownRows[dividerIndex - 1];
    const rows = [header];
    for (let index = dividerIndex + 1; markdownRows[index]; index++) {
      const row = markdownRows[index];
      if (row.length !== header.length) return null;
      rows.push(row);
    }
    return rows;
  }

  function spreadsheetData({ title, scope, messages }) {
    const [first] = messages;
    if (scope !== 'tide' && messages.length === 1 && !first.replyIncomplete) {
      const table = singleTableRows(first.text);
      if (table) return { rows:table, transcript:false };
    }
    const header = ['Title', 'Scope', 'Sender', 'Role', 'Time', 'Reply incomplete', 'Text'];
    const rows = messages.map(message => [
      title, scope, message.sender || '', message.role || '', message.time || '',
      message.replyIncomplete === true, message.text
    ].map(value => String(value ?? '')));
    return { rows:[header, ...rows], transcript:true };
  }

  function delimitedRows(rows, delimiter) {
    const signedNumber = /^[+-](?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i;
    const cell = value => {
      const formulaLike = /^[\t\r\n]|^[\s\u200b-\u200d\u2060]*[=+\-@＝＋－＠]/u.test(value);
      const safe = formulaLike && !signedNumber.test(value.trim()) ? "'" + value : value;
      return safe.includes(delimiter) || /["\r\n]/.test(safe)
        ? '"' + safe.replace(/"/g, '""') + '"' : safe;
    };
    return '\ufeff' + rows.map(row => row.map(cell).join(delimiter)).join('\r\n') + '\r\n';
  }

  function jsonDocument({ title, scope, messages }) {
    return JSON.stringify({
      title, scope,
      messages:messages.map(message => ({
        sender:message.sender || '', role:message.role || '', time:message.time || '',
        text:message.text, replyIncomplete:message.replyIncomplete === true,
        ...(typeof message.privateSnapshot === 'boolean' ? { privateSnapshot:message.privateSnapshot } : {})
      }))
    }, null, 2) + '\n';
  }

  function htmlDocument({ title, messages }, formatted, iconData) {
    const page = document.implementation.createHTMLDocument(title);
    page.documentElement.lang = 'en';
    const charset = page.createElement('meta');
    charset.setAttribute('charset', 'utf-8');
    page.head.prepend(charset);
    const viewport = page.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1';
    const style = page.createElement('style');
    style.textContent = `
      :root{color-scheme:dark;--surface:#0d1f3c;--border:#1e3a5f;--accent:#7dd7fa}
      body{margin:0;background:#0a1628;color:#d3e7f4;font:16px/1.6 system-ui,sans-serif}
      main{max-width:55rem;margin:auto;padding:1.5rem;overflow-wrap:anywhere}
      article{margin:1.2rem 0;padding:.75rem 1rem;border:1px solid var(--border);border-radius:.65rem;background:var(--surface)}
      h1,h2,h3,h4,.sender{color:var(--accent)}
      h1,h2,h3,h4{line-height:1.25}
      .sender{font-size:.9rem;font-weight:700}
      p,blockquote,pre{white-space:pre-wrap}
      blockquote{margin-inline:0;padding-inline-start:.85rem;border-inline-start:3px solid var(--accent)}
      hr{border:0;border-top:1px solid var(--border)}
      .check-item{list-style:none}
      .partial{color:#ffd386;font-weight:700}
      @media print{:root{color-scheme:light;--surface:#fff;--border:#b8d0e4;--accent:#164e74}body{background:#fff;color:#142a3a}main{padding:0}h1,h2,h3,h4,.sender{break-after:avoid}.partial{color:#653b00}}
    `;
    page.head.append(viewport, style);
    if (iconData) {
      const icon = page.createElement('link');
      icon.rel = 'icon';
      icon.type = 'image/svg+xml';
      icon.href = iconData;
      page.head.append(icon);
    }
    const main = page.createElement('main');
    const heading = page.createElement('h1');
    heading.textContent = title;
    main.append(heading);
    messages.forEach((message, index) => {
      const article = page.createElement('article');
      const sender = page.createElement('div');
      sender.className = 'sender';
      sender.textContent = senderLabel(message);
      article.append(sender);
      if (message.replyIncomplete) {
        const notice = page.createElement('p');
        notice.className = 'partial';
        notice.textContent = partialNotice;
        article.append(notice);
      }
      LakeTranscriptFormat.appendFormatted(article, formatted[index]);
      main.append(article);
    });
    page.body.append(main);
    return '<!doctype html>\n' + page.documentElement.outerHTML;
  }

  async function download(data, type) {
    if (!Object.hasOwn(mimeTypes, type) || !data.messages.length) throw new Error('No file to download.');
    const { title, scope, messages, tideTitle } = data;
    const created = new Date();
    let blob;
    if (type === 'txt' || type === 'md') {
      blob = new Blob([textDocument(data, type)], { type:mimeTypes[type] });
    } else if (type === 'json') {
      blob = new Blob([jsonDocument(data)], { type:mimeTypes[type] });
    } else if (type === 'docx') {
      blob = await LakeDocumentDocx.build(data);
    } else if (type === 'csv' || type === 'tsv' || type === 'xlsx') {
      const { rows, transcript } = spreadsheetData(data);
      blob = type === 'xlsx'
        ? await LakeDocumentXlsx.build({ title, rows, transcript })
        : new Blob([delimitedRows(rows, type === 'csv' ? ',' : '\t')], { type:mimeTypes[type] });
    } else {
      const { transcriptBlocks, inlineRuns } = LakeTranscriptFormat;
      if (type === 'pdf') {
        await preparePdf();
        const blocks = messages.map(message => transcriptBlocks(markedText(message)));
        const avatars = await LakeTranscriptAvatars.prepare(data.authorAvatar);
        blob = LakeTranscriptPdf.build({ title, exported:created.toLocaleString(), messages, blocks, inlineRuns, avatars }).output('blob');
      } else {
        const formatted = messages.map(message => transcriptBlocks(message.text));
        blob = new Blob([htmlDocument(data, formatted, await faviconData())], { type:mimeTypes[type] });
      }
    }
    const single = scope === 'wave' || scope === 'wave-excerpt';
    const name = single && messages[0].replyIncomplete ? 'partial-' + scope : scope;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = scope === 'tide'
      ? LakeExportNames.sessionTranscript(type, created, tideTitle)
      : LakeExportNames.artifact(name + '-' + tideTitle, type, created);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  window.LakeDocumentExport = { download, partialNotice };
})();
