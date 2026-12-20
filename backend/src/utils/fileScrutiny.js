const crypto = require('crypto');
const path = require('path');
const zlib = require('zlib');

const MAX_SIZES = {
  image: 10 * 1024 * 1024, // 10 MB
  video: 50 * 1024 * 1024, // 50 MB
  pdf:   15 * 1024 * 1024, // 15 MB
  word:  15 * 1024 * 1024, // 15 MB
};

const ALLOWED_EXTENSIONS = {
  jpg:  { category: 'image', canonicalMime: 'image/jpeg', acceptedMimes: ['image/jpeg', 'image/jpg', 'image/pjpeg'] },
  jpeg: { category: 'image', canonicalMime: 'image/jpeg', acceptedMimes: ['image/jpeg', 'image/jpg', 'image/pjpeg'] },
  png:  { category: 'image', canonicalMime: 'image/png',  acceptedMimes: ['image/png', 'image/x-png'] },
  webp: { category: 'image', canonicalMime: 'image/webp', acceptedMimes: ['image/webp'] },
  gif:  { category: 'image', canonicalMime: 'image/gif',  acceptedMimes: ['image/gif'] },
  mp4:  { category: 'video', canonicalMime: 'video/mp4',  acceptedMimes: ['video/mp4', 'video/x-m4v', 'application/mp4'] },
  mov:  { category: 'video', canonicalMime: 'video/quicktime', acceptedMimes: ['video/quicktime', 'video/mp4'] },
  webm: { category: 'video', canonicalMime: 'video/webm', acceptedMimes: ['video/webm', 'audio/webm'] },
  pdf:  { category: 'pdf',   canonicalMime: 'application/pdf', acceptedMimes: ['application/pdf', 'application/x-pdf'] },
  docx: {
    category: 'word',
    canonicalMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    acceptedMimes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/zip',
      'application/x-zip-compressed',
    ],
  },
  doc: {
    category: 'word',
    canonicalMime: 'application/msword',
    acceptedMimes: ['application/msword', 'application/vnd.ms-word', 'application/x-msword'],
  },
};

const CATEGORY_META = {
  image: { label: 'Image', maxBytes: MAX_SIZES.image },
  video: { label: 'Video', maxBytes: MAX_SIZES.video },
  pdf:   { label: 'PDF Document', maxBytes: MAX_SIZES.pdf },
  word:  { label: 'Word Document', maxBytes: MAX_SIZES.word },
};

const DANGEROUS_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'sh', 'ps1', 'js', 'mjs', 'cjs', 'vbs', 'vbe',
  'php', 'phtml', 'phar', 'jsp', 'asp', 'aspx', 'html', 'htm', 'xhtml',
  'svg', 'svgz', 'msi', 'dll', 'jar', 'com', 'scr', 'hta', 'cpl',
  'docm', 'dotm', 'xlsm', 'xltm', 'pptm', 'potm', 'lnk', 'reg',
]);

const BIDI_REGEX = /[\u202A-\u202E\u2066-\u2069]/;
const POLYGLOT_PATTERNS = [
  { re: /<script\b/i, label: '<script> tag' },
  { re: /<\?php\b/i, label: 'PHP code tag' },
  { re: /javascript\s*:/i, label: 'javascript: URI' },
  { re: /\bonerror\s*=/i, label: 'inline onerror= handler' },
  { re: /\bonload\s*=/i, label: 'inline onload= handler' },
];

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeFilename(rawName) {
  const base = path.basename(String(rawName || 'upload').replace(/\\/g, '/'));
  // Remove control chars and BiDi override characters
  const stripped = base
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
    .trim();

  const lastDot = stripped.lastIndexOf('.');
  let stem = lastDot > 0 ? stripped.slice(0, lastDot) : stripped;
  let ext = lastDot > 0 ? stripped.slice(lastDot + 1).toLowerCase() : '';

  stem = stem
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 140) || 'upload';

  ext = ext.replace(/[^a-z0-9]/g, '').slice(0, 12);
  return {
    sanitizedName: ext ? `${stem}.${ext}` : stem,
    extension: ext,
    baseRaw: stripped,
  };
}

function generateInstitutionalFilename(category, extension) {
  const prefixMap = {
    image: 'BlueRidge_Image',
    video: 'BlueRidge_Video',
    pdf:   'BlueRidge_PDF',
    word:  'BlueRidge_Document',
  };
  const prefix = prefixMap[category] || 'BlueRidge_Attachment';
  const now = new Date();
  const ymd = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('');
  const hex = crypto.randomBytes(3).toString('hex').toUpperCase();
  const safeExt = String(extension || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
  return safeExt ? `${prefix}_${ymd}_${hex}.${safeExt}` : `${prefix}_${ymd}_${hex}`;
}

function detectMagicSignature(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) {
    return { kind: 'empty', detail: 'File buffer is too small to inspect.' };
  }

  // 1. Check dangerous executable / script headers first
  if (buf[0] === 0x4D && buf[1] === 0x5A) {
    return { kind: 'threat', threat: 'Windows PE executable (MZ header)' };
  }
  if (buf[0] === 0x7F && buf[1] === 0x45 && buf[2] === 0x4C && buf[3] === 0x46) {
    return { kind: 'threat', threat: 'Linux ELF executable binary' };
  }
  const u32be = buf.readUInt32BE(0);
  if (
    u32be === 0xFEEDFACE || u32be === 0xCEFAEDFE ||
    u32be === 0xFEEDFACF || u32be === 0xCFFAEDFE ||
    u32be === 0xCAFEBABE
  ) {
    return { kind: 'threat', threat: 'Mach-O / Java class executable binary' };
  }
  if (buf[0] === 0x23 && buf[1] === 0x21) {
    return { kind: 'threat', threat: 'Unix shell/interpreter script (#!)' };
  }

  const headText = buf.slice(0, Math.min(buf.length, 512)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  const headLower = headText.toLowerCase();
  if (headLower.startsWith('<?php')) {
    return { kind: 'threat', threat: 'PHP script payload' };
  }
  if (headLower.startsWith('<script')) {
    return { kind: 'threat', threat: 'JavaScript / HTML script payload' };
  }
  if (headLower.startsWith('<svg') || (headLower.startsWith('<?xml') && headLower.includes('<svg'))) {
    return { kind: 'threat', threat: 'SVG markup (unsupported XSS risk)' };
  }
  if (headLower.startsWith('<!doctype html') || headLower.startsWith('<html')) {
    return { kind: 'threat', threat: 'HTML document disguised as upload' };
  }

  // 2. Images
  if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    return { kind: 'jpeg', mime: 'image/jpeg', category: 'image', detail: 'JPEG SOI marker (FF D8 FF)' };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
    buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A
  ) {
    return { kind: 'png', mime: 'image/png', category: 'image', detail: 'PNG 8-byte signature (89 50 4E 47)' };
  }
  if (buf.length >= 6) {
    const gifSig = buf.slice(0, 6).toString('ascii');
    if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
      return { kind: 'gif', mime: 'image/gif', category: 'image', detail: `GIF signature (${gifSig})` };
    }
  }
  if (
    buf.length >= 12 &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { kind: 'webp', mime: 'image/webp', category: 'image', detail: 'RIFF/WEBP container signature' };
  }

  // 3. Videos (MP4 / MOV ISO BMFF, and WebM EBML)
  if (buf.length >= 12) {
    const boxType = buf.slice(4, 8).toString('ascii');
    if (boxType === 'ftyp') {
      const majorBrand = buf.slice(8, 12).toString('ascii').replace(/\0/g, ' ').trim();
      const isQt = majorBrand === 'qt';
      return {
        kind: isQt ? 'mov' : 'mp4',
        isIsoBmff: true,
        brand: majorBrand || 'isom',
        mime: isQt ? 'video/quicktime' : 'video/mp4',
        category: 'video',
        detail: `ISO Base Media ftyp box (brand: "${majorBrand || 'unknown'}")`,
      };
    }
    if (['moov', 'mdat', 'wide', 'free'].includes(boxType)) {
      const atomSize = buf.readUInt32BE(0);
      if (atomSize >= 8 || atomSize === 1) {
        return {
          kind: 'mov',
          isIsoBmff: true,
          brand: 'qt',
          mime: 'video/quicktime',
          category: 'video',
          detail: `QuickTime top-level atom (${boxType})`,
        };
      }
    }
  }

  if (buf.length >= 4 && buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) {
    const ebmlSlice = buf.slice(0, Math.min(buf.length, 128)).toString('latin1').toLowerCase();
    if (ebmlSlice.includes('webm')) {
      return { kind: 'webm', mime: 'video/webm', category: 'video', brand: 'webm', detail: 'EBML WebM header (1A 45 DF A3)' };
    }
    return { kind: 'ebml_other', detail: 'EBML Matroska header without WebM DocType' };
  }

  // 4. PDF (%PDF- within first 16 bytes allowing BOM/leading whitespace)
  const pdfHead = buf.slice(0, Math.min(buf.length, 32)).toString('latin1');
  const pdfIdx = pdfHead.indexOf('%PDF-');
  if (pdfIdx >= 0 && pdfIdx <= 16) {
    return { kind: 'pdf', mime: 'application/pdf', category: 'pdf', detail: 'PDF header (%PDF-)' };
  }

  // 5. DOCX (ZIP PK\x03\x04)
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) {
    return { kind: 'zip', mime: 'application/zip', category: 'word', detail: 'ZIP/OOXML archive header (PK 03 04)' };
  }

  // 6. Legacy DOC (OLE2 Compound File D0 CF 11 E0 A1 B1 1A E1)
  if (
    buf.length >= 8 &&
    buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0 &&
    buf[4] === 0xA1 && buf[5] === 0xB1 && buf[6] === 0x1A && buf[7] === 0xE1
  ) {
    return { kind: 'ole2', mime: 'application/msword', category: 'word', detail: 'OLE2 Compound Document header (D0 CF 11 E0)' };
  }

  return { kind: 'unknown', detail: 'Unrecognized binary header signature' };
}

function parseImageDimensions(buf, kind) {
  try {
    if (kind === 'png' && buf.length >= 24) {
      if (buf.slice(12, 16).toString('ascii') === 'IHDR') {
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        return { width, height };
      }
    } else if (kind === 'gif' && buf.length >= 10) {
      const width = buf.readUInt16LE(6);
      const height = buf.readUInt16LE(8);
      return { width, height };
    } else if (kind === 'webp' && buf.length >= 30) {
      const chunk = buf.slice(12, 16).toString('ascii');
      if (chunk === 'VP8X' && buf.length >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h };
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        // Keyframe start code 9d 01 2a at byte 23..25
        if (buf[23] === 0x9D && buf[24] === 0x01 && buf[25] === 0x2A) {
          const width = buf.readUInt16LE(26) & 0x3FFF;
          const height = buf.readUInt16LE(28) & 0x3FFF;
          return { width, height };
        }
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
        const bits = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24);
        const width = (bits & 0x3FFF) + 1;
        const height = ((bits >> 14) & 0x3FFF) + 1;
        return { width, height };
      }
    } else if (kind === 'jpeg') {
      let offset = 2;
      while (offset + 4 < buf.length) {
        if (buf[offset] !== 0xFF) {
          offset++;
          continue;
        }
        while (offset < buf.length && buf[offset] === 0xFF) offset++;
        if (offset >= buf.length) break;
        const marker = buf[offset];
        offset++;
        // Standalone markers (SOI, EOI, RST0-RST7, TEM)
        if (marker === 0xD8 || marker === 0xD9 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
          continue;
        }
        if (offset + 2 > buf.length) break;
        const segLen = buf.readUInt16BE(offset);
        if (segLen < 2) break;
        // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
        if (
          (marker >= 0xC0 && marker <= 0xC3) ||
          (marker >= 0xC5 && marker <= 0xC7) ||
          (marker >= 0xC9 && marker <= 0xCB) ||
          (marker >= 0xCD && marker <= 0xCF)
        ) {
          if (offset + 7 <= buf.length) {
            const height = buf.readUInt16BE(offset + 3);
            const width = buf.readUInt16BE(offset + 5);
            return { width, height };
          }
          break;
        }
        offset += segLen;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function stripPdfStreams(rawLatin1) {
  // Replace binary `stream ... endstream` payloads with spaces so compressed bytes don't trigger dictionary keyword checks
  return rawLatin1.replace(/stream[\r\n]+[\s\S]*?endstream/g, 'stream\n[BINARY_STREAM_STRIPPED]\nendstream');
}

function parseZipDirectory(buf) {
  if (buf.length < 22) {
    return { error: 'Archive is truncated (smaller than ZIP EOCD header).' };
  }
  const minStart = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minStart; i--) {
    if (
      buf[i] === 0x50 && buf[i + 1] === 0x4B &&
      buf[i + 2] === 0x05 && buf[i + 3] === 0x06
    ) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen <= buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    return { error: 'Corrupt ZIP container: End of Central Directory (EOCD) not found.' };
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries > 500) {
    return { error: `Archive contains ${totalEntries} entries (exceeds 500-entry safety cap).` };
  }
  if (cdOffset + cdSize > buf.length) {
    return { error: 'Corrupt ZIP container: Central Directory offset exceeds file bounds.' };
  }

  const entries = [];
  let ptr = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > buf.length) {
      return { error: 'Corrupt ZIP Central Directory entry.' };
    }
    if (
      buf[ptr] !== 0x50 || buf[ptr + 1] !== 0x4B ||
      buf[ptr + 2] !== 0x01 || buf[ptr + 3] !== 0x02
    ) {
      return { error: 'Invalid ZIP Central Directory signature.' };
    }
    const method = buf.readUInt16LE(ptr + 10);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const uncompressedSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);

    if (ptr + 46 + nameLen > buf.length) {
      return { error: 'Truncated ZIP entry filename.' };
    }
    const name = buf.slice(ptr + 46, ptr + 46 + nameLen).toString('utf8');

    // Path traversal (Zip-Slip) check
    const normalizedCheck = name.replace(/\\/g, '/');
    if (
      normalizedCheck.startsWith('/') ||
      /^[a-zA-Z]:/.test(normalizedCheck) ||
      normalizedCheck.split('/').includes('..')
    ) {
      return { error: `Path traversal entry detected inside archive: "${name}"` };
    }

    // ZIP bomb heuristics
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > 100 * 1024 * 1024) {
      return { error: 'Archive uncompressed size exceeds 100 MB safety ceiling (potential ZIP bomb).' };
    }
    if (uncompressedSize > 10 * 1024) {
      const ratio = compressedSize > 0 ? uncompressedSize / compressedSize : uncompressedSize;
      if (ratio > 100) {
        return { error: `Extreme compression ratio (${Math.round(ratio)}:1) on "${name}" (potential ZIP bomb).` };
      }
    }

    entries.push({
      name,
      normalizedName: normalizedCheck,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return { entries, totalUncompressed };
}

function extractZipEntryText(buf, entry, maxOutputBytes = 2 * 1024 * 1024) {
  const lh = entry.localHeaderOffset;
  if (lh + 30 > buf.length) throw new Error('Local file header out of bounds');
  if (
    buf[lh] !== 0x50 || buf[lh + 1] !== 0x4B ||
    buf[lh + 2] !== 0x03 || buf[lh + 3] !== 0x04
  ) {
    throw new Error('Invalid local file header signature');
  }
  const localNameLen = buf.readUInt16LE(lh + 26);
  const localExtraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) throw new Error('Compressed entry data exceeds buffer bounds');

  const slice = buf.slice(dataStart, dataEnd);
  let out;
  if (entry.method === 0) {
    if (slice.length > maxOutputBytes) throw new Error('Stored entry exceeds extraction limit');
    out = slice;
  } else if (entry.method === 8) {
    out = zlib.inflateRawSync(slice, { maxOutputLength: maxOutputBytes });
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.method}`);
  }
  return out.toString('utf8');
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10FFFF ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10FFFF ? String.fromCodePoint(code) : '';
    });
}

function extractDocxPlainText(xml) {
  const withBreaks = xml
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<w:br\b[^>]*\/?>/gi, '\n')
    .replace(/<w:tab\b[^>]*\/?>/gi, '\t');
  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  const decoded = decodeXmlEntities(stripped)
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const words = decoded ? decoded.split(/\s+/).filter(Boolean).length : 0;
  return {
    previewText: decoded.slice(0, 8000),
    wordCount: words,
  };
}

function extractLegacyDocSnippet(buf) {
  // Best-effort extraction of readable ASCII/Latin text runs for legacy binary .doc preview
  const raw = buf.toString('latin1');
  const matches = raw.match(/[A-Za-z0-9 ,.;:!?'"()\-/$%]{12,}/g) || [];
  const filtered = matches.filter(s => {
    const t = s.trim();
    if (t.length < 12) return false;
    // Skip common OLE stream boilerplate strings
    if (/^(Root Entry|WordDocument|SummaryInformation|Microsoft Word|MSWordDoc|CompObj)/i.test(t)) return false;
    return /[a-zA-Z]{3,}/.test(t);
  });
  const combined = filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return combined.slice(0, 4000);
}

function scrutinizeUpload({ buffer, originalName, claimedMime }) {
  const checks = [];
  const flags = [];
  const metadata = {};
  let previewText = '';

  const { extension, baseRaw } = sanitizeFilename(originalName);
  const claimed = String(claimedMime || '').toLowerCase().split(';')[0].trim();

  // ── 1. Filename & Extension Inspection ─────────────────────────────────────
  const extSpec = ALLOWED_EXTENSIONS[extension] || null;
  const category = extSpec ? extSpec.category : 'unknown';
  const renamedName = generateInstitutionalFilename(category, extension);
  let filenameStatus = 'pass';
  let filenameDetail = `Verified file extension (.${extension || 'none'}) and assigned institutional file reference "${renamedName}".`;

  if (!baseRaw || !extension) {
    filenameStatus = 'fail';
    filenameDetail = 'File has no valid extension. Allowed types: JPG, PNG, WebP, GIF, MP4, MOV, WebM, PDF, DOC, DOCX.';
  } else if (BIDI_REGEX.test(String(originalName || ''))) {
    filenameStatus = 'fail';
    filenameDetail = 'Unicode BiDi/RTLO spoofing characters detected in filename.';
  } else if (extension === 'svg' || extension === 'svgz') {
    filenameStatus = 'fail';
    filenameDetail = 'SVG images are blocked due to embedded script / XSS execution risks.';
  } else if (extension === 'docm' || extension === 'dotm') {
    filenameStatus = 'fail';
    filenameDetail = `Macro-enabled Word format (.${extension}) is blocked by security policy.`;
  } else {
    const parts = baseRaw.split('.');
    const innerExts = parts.slice(1).map(p => p.toLowerCase());
    const badSegment = innerExts.find(seg => DANGEROUS_EXTENSIONS.has(seg));
    if (badSegment) {
      filenameStatus = 'fail';
      filenameDetail = `Dangerous or double extension ".${badSegment}" detected.`;
    } else if (!extSpec) {
      filenameStatus = 'fail';
      filenameDetail = `Unsupported extension ".${extension}". Allowed: images (JPG/PNG/WebP/GIF), videos (MP4/MOV/WebM), PDF, and Word (DOC/DOCX).`;
    }
  }
  checks.push({ id: 'filename_check', label: 'Filename & Extension Policy', status: filenameStatus, detail: filenameDetail });
  if (filenameStatus === 'fail') flags.push(filenameDetail);

  // ── 2. Size & Bounds Inspection ────────────────────────────────────────────
  const sizeBytes = Buffer.isBuffer(buffer) ? buffer.length : 0;
  const cap = MAX_SIZES[category] || MAX_SIZES.video;
  let sizeStatus = 'pass';
  let sizeDetail = `${formatBytes(sizeBytes)} (limit ${formatBytes(cap)}).`;

  if (!Buffer.isBuffer(buffer) || sizeBytes < 8) {
    sizeStatus = 'fail';
    sizeDetail = 'Uploaded file is empty or smaller than minimum binary header (8 bytes).';
  } else if (sizeBytes > cap) {
    sizeStatus = 'fail';
    sizeDetail = `File size (${formatBytes(sizeBytes)}) exceeds the ${formatBytes(cap)} limit for ${category === 'unknown' ? 'uploads' : category}.`;
  } else if (sizeBytes > cap * 0.8) {
    sizeStatus = 'warn';
    sizeDetail = `Large upload: ${formatBytes(sizeBytes)} is above 80% of the ${formatBytes(cap)} limit.`;
  }
  checks.push({ id: 'size_check', label: 'Size & Quota Bounds', status: sizeStatus, detail: sizeDetail });
  if (sizeStatus !== 'pass') flags.push(sizeDetail);

  // ── 3. Magic Byte Signature & MIME Cross-Check ─────────────────────────────
  const magic = detectMagicSignature(buffer || Buffer.alloc(0));
  let verifiedMime = extSpec ? extSpec.canonicalMime : (claimed || 'application/octet-stream');
  let magicStatus = 'pass';
  let magicDetail = magic.detail || 'Magic bytes inspected.';

  if (magic.kind === 'threat') {
    magicStatus = 'fail';
    magicDetail = `Blocked executable/script signature detected: ${magic.threat}.`;
  } else if (magic.kind === 'empty' || magic.kind === 'unknown') {
    magicStatus = 'fail';
    magicDetail = magic.detail || 'File header does not match any supported format.';
  } else if (extSpec) {
    const extMatchesMagic =
      (extension === 'jpg' || extension === 'jpeg') && magic.kind === 'jpeg' ||
      extension === 'png'  && magic.kind === 'png'  ||
      extension === 'gif'  && magic.kind === 'gif'  ||
      extension === 'webp' && magic.kind === 'webp' ||
      extension === 'mp4'  && (magic.kind === 'mp4' || magic.kind === 'mov') ||
      extension === 'mov'  && (magic.kind === 'mov' || magic.kind === 'mp4') ||
      extension === 'webm' && magic.kind === 'webm' ||
      extension === 'pdf'  && magic.kind === 'pdf'  ||
      extension === 'docx' && magic.kind === 'zip'  ||
      extension === 'doc'  && magic.kind === 'ole2';

    if (!extMatchesMagic) {
      magicStatus = 'fail';
      magicDetail = `Extension mismatch / spoofing: file is ".${extension}" but binary signature is ${magic.detail}.`;
    } else {
      verifiedMime = extSpec.canonicalMime;
      if (magic.kind === 'mov' && extension === 'mp4' && magic.brand === 'qt') {
        magicStatus = 'warn';
        magicDetail = `${magic.detail} — QuickTime brand inside .mp4 container.`;
      } else if (
        claimed &&
        claimed !== 'application/octet-stream' &&
        !extSpec.acceptedMimes.includes(claimed)
      ) {
        const claimedCat = claimed.split('/')[0];
        const expectedCat = extSpec.canonicalMime.split('/')[0];
        if (
          claimed.includes('html') ||
          claimed.includes('javascript') ||
          claimed.includes('msdownload') ||
          claimed.includes('svg') ||
          (claimedCat !== expectedCat && category !== 'word')
        ) {
          magicStatus = 'fail';
          magicDetail = `Contradictory MIME type "${claimed}" for verified ${verifiedMime} file.`;
        } else {
          magicStatus = 'warn';
          magicDetail = `${magic.detail}; normalized claimed MIME "${claimed}" to "${verifiedMime}".`;
        }
      } else if (!claimed || claimed === 'application/octet-stream') {
        magicStatus = 'warn';
        magicDetail = `${magic.detail}; generic client MIME normalized to "${verifiedMime}".`;
      } else {
        magicDetail = `${magic.detail} matches ".${extension}" (${verifiedMime}).`;
      }
    }
  }
  checks.push({ id: 'magic_bytes', label: 'Magic Byte & MIME Verification', status: magicStatus, detail: magicDetail });
  if (magicStatus !== 'pass') flags.push(magicDetail);

  // ── 4. Structural & Content Integrity Inspection ───────────────────────────
  let structStatus = 'pass';
  let structDetail = 'Structural check completed.';
  let docxData = null;

  if (magicStatus === 'fail' && (magic.kind === 'threat' || magic.kind === 'empty' || magic.kind === 'unknown')) {
    structStatus = 'fail';
    structDetail = 'Skipped structural parsing because binary header failed verification.';
  } else if (category === 'image') {
    const dims = parseImageDimensions(buffer, magic.kind);
    if (!dims || !dims.width || !dims.height) {
      structStatus = 'fail';
      structDetail = 'Unable to parse valid pixel dimensions from image header.';
    } else {
      metadata.width = dims.width;
      metadata.height = dims.height;
      const totalPixels = dims.width * dims.height;
      if (dims.width > 20000 || dims.height > 20000 || totalPixels > 100000000) {
        structStatus = 'fail';
        structDetail = `Image dimensions (${dims.width}×${dims.height}) exceed safety limit (20,000px / 100MP decompression bomb protection).`;
      } else {
        structDetail = `Valid ${magic.kind.toUpperCase()} image structure (${dims.width} × ${dims.height} px).`;
      }
    }
  } else if (category === 'video') {
    metadata.videoBrand = magic.brand || (extension === 'webm' ? 'webm' : 'isom');
    if (extension === 'webm') {
      const ebmlHead = buffer.slice(0, Math.min(buffer.length, 128)).toString('latin1').toLowerCase();
      if (!ebmlHead.includes('webm')) {
        structStatus = 'fail';
        structDetail = 'WebM DocType missing from EBML container header.';
      } else {
        structDetail = 'Valid WebM EBML video container structure.';
      }
    } else {
      const boxSize = buffer.length >= 8 ? buffer.readUInt32BE(0) : 0;
      if (boxSize < 8 && boxSize !== 1) {
        structStatus = 'fail';
        structDetail = 'Corrupt ISO BMFF root atom size.';
      } else {
        structDetail = `Valid ${extension.toUpperCase()} container structure (brand: ${metadata.videoBrand}).`;
      }
    }
  } else if (category === 'pdf') {
    const rawLatin1 = buffer.toString('latin1');
    const verMatch = rawLatin1.slice(0, 64).match(/%PDF-(\d+\.\d+)/);
    if (verMatch) metadata.pdfVersion = verMatch[1];

    const strippedPdf = stripPdfStreams(rawLatin1);
    const pageMatches = strippedPdf.match(/\/Type\s*\/Page\b(?!s)/g);
    const pageCount = pageMatches ? pageMatches.length : (/\/Type\s*\/Catalog\b/.test(strippedPdf) ? 1 : 0);
    metadata.pageCount = pageCount;

    const tail = rawLatin1.slice(Math.max(0, rawLatin1.length - 1024));
    const hasEof = tail.includes('%%EOF');
    if (!hasEof) {
      structStatus = 'warn';
      structDetail = `PDF v${metadata.pdfVersion || '?'} (${pageCount} page${pageCount === 1 ? '' : 's'}) missing %%EOF trailer — may be truncated.`;
    } else {
      structDetail = `Valid PDF v${metadata.pdfVersion || '?'} structure (${pageCount} page${pageCount === 1 ? '' : 's'}, %%EOF verified).`;
    }
  } else if (category === 'word' && extension === 'docx') {
    const parsedZip = parseZipDirectory(buffer);
    if (parsedZip.error) {
      structStatus = 'fail';
      structDetail = parsedZip.error;
    } else {
      docxData = parsedZip;
      metadata.zipEntries = parsedZip.entries.length;
      const entryMap = new Map(parsedZip.entries.map(e => [e.normalizedName.toLowerCase(), e]));
      const hasTypes = entryMap.has('[content_types].xml');
      const docEntry = entryMap.get('word/document.xml');
      if (!hasTypes || !docEntry) {
        structStatus = 'fail';
        structDetail = 'Invalid DOCX package: missing required [Content_Types].xml or word/document.xml (could be a renamed ZIP/JAR/XLSX).';
      } else {
        try {
          const docXml = extractZipEntryText(buffer, docEntry, 2 * 1024 * 1024);
          const extracted = extractDocxPlainText(docXml);
          previewText = extracted.previewText;
          metadata.wordCount = extracted.wordCount;
          docxData.docXml = docXml;
          structDetail = `Valid OOXML Word package (${parsedZip.entries.length} entries, ~${extracted.wordCount} words extracted).`;
        } catch (err) {
          structStatus = 'fail';
          structDetail = `Failed to safely inflate word/document.xml: ${err.message}`;
        }
      }
    }
  } else if (category === 'word' && extension === 'doc') {
    const wordDocMarker = Buffer.from('W\0o\0r\0d\0D\0o\0c\0u\0m\0e\0n\0t', 'latin1');
    if (!buffer.includes(wordDocMarker)) {
      structStatus = 'fail';
      structDetail = 'OLE2 container does not contain a WordDocument stream (may be .xls, .ppt, or non-Word file).';
    } else {
      previewText = extractLegacyDocSnippet(buffer);
      if (previewText) {
        metadata.wordCount = previewText.split(/\s+/).filter(Boolean).length;
      }
      structStatus = 'warn';
      structDetail = 'Legacy binary .doc (OLE2) structure verified — flagged for manual review due to legacy binary format.';
    }
  } else {
    structStatus = 'fail';
    structDetail = 'Unable to verify file structure for unsupported type.';
  }
  checks.push({ id: 'structure_check', label: 'Container & Structural Integrity', status: structStatus, detail: structDetail });
  if (structStatus !== 'pass') flags.push(structDetail);

  // ── 5. Active Content, Macro & Polyglot Threat Scan ────────────────────────
  let threatStatus = 'pass';
  const threatNotes = [];
  const threatFails = [];

  if (category === 'pdf' && magic.kind === 'pdf') {
    const strippedPdf = stripPdfStreams(buffer.toString('latin1'));
    const highRiskTokens = [
      { re: /\/JavaScript\b/, label: '/JavaScript action' },
      { re: /\/JS(?:\s|\(|<|\[|\/)/, label: '/JS embedded script' },
      { re: /\/Launch\b/, label: '/Launch external command' },
      { re: /\/SubmitForm\b/, label: '/SubmitForm data exfiltration' },
      { re: /\/ImportData\b/, label: '/ImportData action' },
      { re: /\/RichMedia\b/, label: '/RichMedia active Flash/media object' },
      { re: /\/XFA\b/, label: '/XFA dynamic XML form' },
    ];
    for (const tok of highRiskTokens) {
      if (tok.re.test(strippedPdf)) {
        threatFails.push(`Active/dangerous PDF object detected (${tok.label})`);
      }
    }

    const warnTokens = [
      { re: /\/OpenAction\b/, label: '/OpenAction automatic trigger' },
      { re: /\/AA(?:\s|<<|\[|\d+\s+\d+\s+R)/, label: '/AA additional action trigger' },
      { re: /\/EmbeddedFile\b/, label: '/EmbeddedFile attachment' },
      { re: /\/GoToR\b/, label: '/GoToR remote file jump' },
      { re: /\/Encrypt\b/, label: '/Encrypt password-protected PDF' },
    ];
    for (const tok of warnTokens) {
      if (tok.re.test(strippedPdf)) {
        threatNotes.push(`PDF notice: ${tok.label}`);
      }
    }

    const uriMatches = strippedPdf.match(/\/URI\b/g);
    if (uriMatches && uriMatches.length > 0) {
      metadata.externalLinks = uriMatches.length;
      threatNotes.push(`${uriMatches.length} external /URI link${uriMatches.length === 1 ? '' : 's'} detected`);
    }

    for (const p of POLYGLOT_PATTERNS) {
      if (p.re.test(strippedPdf)) {
        threatFails.push(`Polyglot ${p.label} detected inside PDF structure`);
      }
    }
  } else if (category === 'word' && extension === 'docx' && docxData && docxData.entries) {
    const riskyFiles = [];
    let extLinks = 0;

    for (const entry of docxData.entries) {
      const lower = entry.normalizedName.toLowerCase();
      if (
        lower.includes('vbaproject') ||
        lower.includes('vbadata') ||
        lower.includes('activex') ||
        /\.(exe|dll|bat|cmd|ps1|vbs|js|scr|hta)$/i.test(lower)
      ) {
        riskyFiles.push(entry.normalizedName);
      }

      if (lower.endsWith('.rels') && entry.uncompressedSize <= 512 * 1024) {
        try {
          const relXml = extractZipEntryText(buffer, entry, 512 * 1024);
          if (/attachedTemplate[^>]*TargetMode\s*=\s*["']External["']|TargetMode\s*=\s*["']External["'][^>]*attachedTemplate/i.test(relXml)) {
            threatFails.push(`Remote template injection detected in ${entry.normalizedName}`);
          }
          const extMatches = relXml.match(/TargetMode\s*=\s*["']External["']/gi);
          if (extMatches) {
            extLinks += extMatches.length;
          }
        } catch {
          threatNotes.push(`Could not inspect relationship file ${entry.normalizedName}`);
        }
      }
    }

    if (riskyFiles.length > 0) {
      threatFails.push(`Dangerous macro/executable entries inside DOCX: ${riskyFiles.join(', ')}`);
    }
    if (extLinks > 0) {
      metadata.externalLinks = extLinks;
      threatNotes.push(`${extLinks} external relationship/hyperlink target${extLinks === 1 ? '' : 's'} in DOCX`);
    }
    if (docxData.docXml) {
      for (const p of POLYGLOT_PATTERNS) {
        if (p.re.test(docxData.docXml)) {
          threatFails.push(`Suspicious ${p.label} inside Word XML content`);
        }
      }
    }
  } else if (category === 'word' && extension === 'doc' && magic.kind === 'ole2') {
    const vbaMarker = Buffer.from('_\0V\0B\0A\0_\0P\0R\0O\0J\0E\0C\0T', 'latin1');
    const macrosMarker = Buffer.from('M\0a\0c\0r\0o\0s', 'latin1');
    const vbaWordMarker = Buffer.from('V\0B\0A\0', 'latin1');
    if (buffer.includes(vbaMarker) || (buffer.includes(macrosMarker) && buffer.includes(vbaWordMarker))) {
      threatFails.push('Embedded VBA Macro project detected inside legacy .doc file');
    }
  } else if (category === 'image' && Buffer.isBuffer(buffer)) {
    const rawStr = buffer.toString('latin1');
    for (const p of POLYGLOT_PATTERNS) {
      if (p.re.test(rawStr)) {
        threatFails.push(`Polyglot ${p.label} embedded inside image payload`);
      }
    }
  }

  let threatDetail = 'No scripts, macros, polyglot tags, or active exploits detected.';
  if (threatFails.length > 0) {
    threatStatus = 'fail';
    threatDetail = threatFails.join('; ');
    flags.push(...threatFails);
  } else if (threatNotes.length > 0) {
    threatStatus = 'warn';
    threatDetail = threatNotes.join('; ');
    flags.push(...threatNotes);
  }
  checks.push({ id: 'threat_scan', label: 'Active Content & Threat Scan', status: threatStatus, detail: threatDetail });

  // ── 6. Integrity Digest (SHA-256) ──────────────────────────────────────────
  const sha256 = Buffer.isBuffer(buffer)
    ? crypto.createHash('sha256').update(buffer).digest('hex')
    : '';
  checks.push({
    id: 'integrity_hash',
    label: 'Cryptographic Integrity Hash',
    status: 'pass',
    detail: sha256 ? `SHA-256: ${sha256.slice(0, 16)}…${sha256.slice(-8)}` : 'Hash unavailable',
  });

  // ── 7. Overall Verdict ─────────────────────────────────────────────────────
  const hasFail = checks.some(c => c.status === 'fail');
  const hasWarn = checks.some(c => c.status === 'warn');

  let automatedStatus = 'passed';
  let riskLevel = 'low';
  let summary = 'All automated integrity, format, and active-content checks passed.';

  if (hasFail) {
    automatedStatus = 'blocked';
    riskLevel = 'high';
    const failMessages = checks.filter(c => c.status === 'fail').map(c => c.detail);
    summary = `Blocked by security scrutiny: ${failMessages[0]}`;
  } else if (hasWarn) {
    automatedStatus = 'flagged';
    riskLevel = 'medium';
    const warnMessages = checks.filter(c => c.status === 'warn').map(c => c.detail);
    summary = `Flagged for compliance review: ${warnMessages[0]}`;
  }

  return {
    sanitizedName: renamedName,
    extension,
    category,
    verifiedMime,
    claimedMime: claimed || 'application/octet-stream',
    sizeBytes,
    sha256,
    metadata,
    previewText,
    scrutiny: {
      automatedStatus,
      riskLevel,
      summary,
      flags: [...new Set(flags)],
      checks,
      scannedAt: new Date(),
    },
  };
}

module.exports = {
  scrutinizeUpload,
  generateInstitutionalFilename,
  ALLOWED_EXTENSIONS,
  MAX_SIZES,
  CATEGORY_META,
};
