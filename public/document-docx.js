(function () {
  const documentMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const wordNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const relationshipNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const relationshipType = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const monoFont = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Consolas" w:cs="Consolas"/>';
  const xmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

  function escapeXml(value) {
    return String(value ?? '')
      .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
      .replace(/[&<>"']/g, char => xmlEntities[char]);
  }

  function makeRun(text, tag) {
    const properties = {
      strong: '<w:b/>',
      em: '<w:i/>',
      code: monoFont + '<w:shd w:val="clear" w:fill="EEF4FA"/>'
    }[tag];
    const content = escapeXml(text).split(/(\r\n?|\n|\t)/).map(part => {
      if (part === '\t') return '<w:tab/>';
      if (/^[\r\n]/.test(part)) return '<w:br/>';
      return part ? '<w:t xml:space="preserve">' + part + '</w:t>' : '';
    }).join('');
    return content ? '<w:r>' + (properties ? '<w:rPr>' + properties + '</w:rPr>' : '') + content + '</w:r>' : '';
  }

  function paragraph(content, style = '', numberingId = 0) {
    const properties = (style ? '<w:pStyle w:val="' + style + '"/>' : '') +
      (numberingId ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + numberingId + '"/></w:numPr>' : '');
    return '<w:p>' + (properties ? '<w:pPr>' + properties + '</w:pPr>' : '') + content + '</w:p>';
  }

  function paragraphStyle(id, name, paragraphProperties, runProperties) {
    return '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/>' +
      '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>' +
      '<w:pPr>' + paragraphProperties + '</w:pPr>' +
      (runProperties ? '<w:rPr>' + runProperties + '</w:rPr>' : '') + '</w:style>';
  }

  function stylesXml() {
    const normal = '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>' +
      '<w:pPr><w:spacing w:after="120" w:line="280" w:lineRule="auto"/></w:pPr><w:rPr>' +
      '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="142A3A"/><w:sz w:val="22"/></w:rPr></w:style>';
    const keep = '<w:keepNext/><w:keepLines/>';
    const blue = '<w:b/><w:color w:val="164E74"/>';
    const indent = '<w:ind w:left="520" w:hanging="320"/>';
    const headings = [32, 28, 24].map((size, i) => paragraphStyle('Heading' + (i + 1), 'heading ' + (i + 1),
      keep + '<w:spacing w:before="220" w:after="100"/><w:outlineLvl w:val="' + i + '"/>',
      blue + '<w:sz w:val="' + size + '"/>'));
    return xmlHeader + '<w:styles xmlns:w="' + wordNs + '">' + [
      normal,
      paragraphStyle('Title', 'Title', keep + '<w:spacing w:after="260"/>', blue + '<w:sz w:val="44"/>'),
      ...headings,
      paragraphStyle('LakeSender', 'Lake sender and time', keep + '<w:spacing w:before="260" w:after="80"/>',
        blue + '<w:sz w:val="20"/>'),
      paragraphStyle('LakePartial', 'Lake partial reply', keep, '<w:b/><w:color w:val="7A4B09"/>'),
      paragraphStyle('LakeList', 'Lake list', '<w:spacing w:after="55"/>' + indent),
      paragraphStyle('LakeQuote', 'Lake quote',
        '<w:pBdr><w:left w:val="single" w:sz="14" w:space="10" w:color="64A2BD"/></w:pBdr>' +
        '<w:spacing w:before="60"/><w:ind w:left="400"/>', '<w:i/>'),
      paragraphStyle('LakeCode', 'Lake code',
        '<w:shd w:val="clear" w:fill="EEF4FA"/><w:spacing w:before="100" w:after="180"/><w:ind w:left="240"/>',
        monoFont + '<w:sz w:val="20"/>'),
      paragraphStyle('LakeRule', 'Lake separator',
        '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="B8D0E4"/></w:pBdr>' +
        '<w:spacing w:before="0" w:after="160" w:line="45" w:lineRule="exact"/>')
    ].join('') + '</w:styles>';
  }

  function numberingXml(sequences) {
    const definitions = [['bullet', '•'], ['decimal', '%1.'], ['decimal', '%1)']].map(([format, text], id) =>
      '<w:abstractNum w:abstractNumId="' + id + '"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0">' +
      '<w:start w:val="1"/><w:numFmt w:val="' + format + '"/><w:lvlText w:val="' + text + '"/><w:lvlJc w:val="left"/>' +
      '<w:pPr><w:tabs><w:tab w:val="num" w:pos="520"/></w:tabs><w:ind w:left="520" w:hanging="320"/></w:pPr>' +
      '</w:lvl></w:abstractNum>');
    const bullet = '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>';
    const ordered = sequences.map(({ id, suffix, start }) => '<w:num w:numId="' + id + '">' +
      '<w:abstractNumId w:val="' + (suffix === ')' ? 2 : 1) + '"/><w:lvlOverride w:ilvl="0">' +
      '<w:startOverride w:val="' + start + '"/></w:lvlOverride></w:num>');
    return xmlHeader + '<w:numbering xmlns:w="' + wordNs + '">' + definitions.join('') + bullet + ordered.join('') + '</w:numbering>';
  }

  function messageBody(message, format, sequences) {
    let activeOrder;
    let result = paragraph(makeRun([message.sender, message.time].filter(Boolean).join(' · ')), 'LakeSender');
    if (message.replyIncomplete) {
      const notice = window.LakeDocumentExport?.partialNotice ||
        'Partial reply — generation stopped before this reply was complete.';
      result += paragraph(makeRun(notice), 'LakePartial');
    }

    for (const block of format.transcriptBlocks(message.text)) {
      if (block.kind !== 'ordered') activeOrder = null;
      if (block.kind === 'gap') continue;
      if (block.kind === 'code') {
        result += paragraph(makeRun(block.lines.join('\n')), 'LakeCode');
        continue;
      }

      const content = block.text ? format.inlineRuns(block.text).map(run => makeRun(run.text, run.tag)).join('') : '';
      switch (block.kind) {
        case 'heading': result += paragraph(content, 'Heading' + (block.level - 1)); break;
        case 'quote': result += paragraph(content, 'LakeQuote'); break;
        case 'rule': result += paragraph('', 'LakeRule'); break;
        case 'bullet': result += paragraph(content, 'LakeList', 1); break;
        case 'check':
          result += paragraph(makeRun((block.checked ? '☑' : '☐') + '\t') + content, 'LakeList');
          break;
        case 'ordered': {
          const number = Number.parseInt(block.marker, 10);
          const suffix = block.marker.at(-1);
          if (number > 2147483647 || block.marker.slice(0, -1) !== String(number)) {
            activeOrder = null;
            result += paragraph(makeRun(block.marker + '\t') + content, 'LakeList');
            break;
          }
          if (activeOrder?.next !== number || activeOrder.suffix !== suffix) {
            activeOrder = { id: sequences.length + 2, suffix, start: number, next: number };
            sequences.push(activeOrder);
          }
          activeOrder.next++;
          result += paragraph(content, 'LakeList', activeOrder.id);
          break;
        }
        default: result += paragraph(content);
      }
    }
    return result;
  }

  function relationships(entries) {
    return xmlHeader + '<Relationships xmlns="' + relationshipNs + '">' +
      entries.map(([type, target], index) => '<Relationship Id="rId' + (index + 1) +
        '" Type="' + relationshipType + type + '" Target="' + target + '"/>').join('') + '</Relationships>';
  }

  async function build({ title, messages }) {
    const { JSZip, LakeTranscriptFormat: format } = window;
    if (!JSZip || !format) throw new Error('The Word exporter could not load.');
    const sequences = [];
    const body = paragraph(makeRun(title), 'Title') + messages.map(message => messageBody(message, format, sequences)).join('');
    const zip = new JSZip();
    zip.file('[Content_Types].xml', xmlHeader + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>');
    zip.file('_rels/.rels', relationships([['officeDocument', 'word/document.xml']]));
    zip.file('word/_rels/document.xml.rels', relationships([['styles', 'styles.xml'], ['numbering', 'numbering.xml']]));
    zip.file('word/styles.xml', stylesXml());
    zip.file('word/numbering.xml', numberingXml(sequences));
    zip.file('word/document.xml', xmlHeader + '<w:document xmlns:w="' + wordNs + '"><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" ' +
      'w:left="1080" w:header="540" w:footer="540" w:gutter="0"/></w:sectPr></w:body></w:document>');
    return zip.generateAsync({ type: 'blob', mimeType: documentMime, compression: 'DEFLATE' });
  }

  window.LakeDocumentDocx = { build };
})();
