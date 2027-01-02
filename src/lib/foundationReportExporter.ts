/**
 * Clean-room HTML / Print-PDF Calculation Report & IS 2502 BBS / BOQ Exporter
 * for foundation engineering modules.
 *
 * Self-contained with zero runtime dependencies and zero external network assets.
 */

export type FoundationCalcModuleType =
  | 'Isolated Pad'
  | 'Sloped Footing'
  | 'Combined Footing'
  | 'Strap Footing'
  | 'Raft / Mat FEM'
  | 'Piled-Raft FEM'
  | 'Retaining Wall'
  | 'Pile Plan Studio'
  | 'Soil & Bearing';

export type FoundationCalcStatus = 'PASS' | 'FAIL' | 'WARN';

export interface FoundationGeometryItem {
  label: string;
  value: string;
}

export interface FoundationInputRow {
  param: string;
  value: string;
  unit?: string;
}

export interface FoundationKpiItem {
  label: string;
  value: string;
  status?: FoundationCalcStatus;
}

export interface FoundationCheckRow {
  id?: string;
  category?: string;
  name: string;
  clause: string;
  demand: string;
  capacity: string;
  ratio: number;
  status: FoundationCalcStatus;
  note?: string;
}

export interface FoundationBbsRow {
  mark: string;
  member: string;
  shapeCode: string;
  diaMm: number;
  spacingOrCount: string;
  cutLengthM: number;
  totalCount: number;
  totalLengthM: number;
  unitWtKgM: number;
  totalWeightKg: number;
  formula?: string;
}

export interface FoundationBoqRow {
  item: string;
  spec: string;
  quantity: number;
  unit: string;
  rateINR: number;
  amountINR: number;
}

export interface FoundationCalcSheetInput {
  title: string;
  projectCode: string;
  preparedBy: string;
  dateStr: string;
  moduleType: FoundationCalcModuleType;
  codesApplied: string[];
  geometrySummary: FoundationGeometryItem[];
  inputsTable: FoundationInputRow[];
  kpis: FoundationKpiItem[];
  checks: FoundationCheckRow[];
  notes?: string[];
  bbsRows?: FoundationBbsRow[];
  boqRows?: FoundationBoqRow[];
  svgHtml?: string;
}

interface SteelDiaSummaryRow {
  diaMm: number;
  totalCount: number;
  totalLengthM: number;
  totalWeightKg: number;
  weightTonnes: number;
  sharePct: number;
}

const IS_REFERENCE_NOTES: ReadonlyArray<{ code: string; scope: string }> = [
  { code: 'IS 456:2000', scope: 'Plain and Reinforced Concrete — Code of Practice' },
  { code: 'IS 1904:1986', scope: 'Design and Construction of Foundations in Soils: General Requirements' },
  { code: 'IS 2950 (Part 1):1981', scope: 'Code of Practice for Design and Construction of Raft Foundations' },
  { code: 'IS 6403:1981', scope: 'Code of Practice for Determination of Bearing Capacity of Shallow Foundations' },
  { code: 'IS 8009 (Parts 1 & 2)', scope: 'Code of Practice for Calculation of Settlements of Foundations' },
  { code: 'IS 2911 (Parts 1–4)', scope: 'Code of Practice for Design and Construction of Pile Foundations' },
  { code: 'IS 14458 (Parts 1–3)', scope: 'Guidelines for Retaining Walls for Hill Areas & Earth Retaining Structures' },
  { code: 'IS 2502:1963', scope: 'Code of Practice for Bending and Fixing of Bars for Concrete Reinforcement' },
  { code: 'SP 34:1987', scope: 'Handbook on Concrete Reinforcement and Detailing' },
];

const ALLOWED_SVG_TAGS: ReadonlyMap<string, string> = new Map([
  ['svg', 'svg'],
  ['g', 'g'],
  ['path', 'path'],
  ['rect', 'rect'],
  ['circle', 'circle'],
  ['ellipse', 'ellipse'],
  ['line', 'line'],
  ['polyline', 'polyline'],
  ['polygon', 'polygon'],
  ['text', 'text'],
  ['tspan', 'tspan'],
  ['textpath', 'textPath'],
  ['defs', 'defs'],
  ['lineargradient', 'linearGradient'],
  ['radialgradient', 'radialGradient'],
  ['stop', 'stop'],
  ['marker', 'marker'],
  ['clippath', 'clipPath'],
  ['pattern', 'pattern'],
  ['mask', 'mask'],
  ['symbol', 'symbol'],
  ['use', 'use'],
  ['title', 'title'],
  ['desc', 'desc'],
  ['style', 'style'],
  ['switch', 'switch'],
]);

const DANGEROUS_CONTAINER_TAGS: ReadonlySet<string> = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'noscript',
  'template',
  'noembed',
  'noframes',
  'form',
  'button',
  'input',
  'textarea',
  'select',
  'audio',
  'video',
  'canvas',
  'meta',
  'link',
  'base',
]);

const ALLOWED_SVG_ATTRS: ReadonlySet<string> = new Set([
  'id',
  'class',
  'role',
  'aria-label',
  'aria-hidden',
  'xmlns',
  'xmlns:xlink',
  'viewbox',
  'preserveaspectratio',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'dx',
  'dy',
  'transform',
  'transform-origin',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'color',
  'visibility',
  'display',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'letter-spacing',
  'text-anchor',
  'text-decoration',
  'dominant-baseline',
  'alignment-baseline',
  'baseline-shift',
  'writing-mode',
  'paint-order',
  'vector-effect',
  'shape-rendering',
  'text-rendering',
  'clip-path',
  'clip-rule',
  'clippathunits',
  'mask',
  'maskunits',
  'maskcontentunits',
  'marker-start',
  'marker-mid',
  'marker-end',
  'markerwidth',
  'markerheight',
  'markerunits',
  'orient',
  'refx',
  'refy',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'fx',
  'fy',
  'fr',
  'patternunits',
  'patterncontentunits',
  'patterntransform',
  'startoffset',
  'method',
  'spacing',
  'href',
  'xlink:href',
  'style',
  'overflow',
]);

const CANONICAL_SVG_ATTRS: ReadonlyMap<string, string> = new Map([
  ['viewbox', 'viewBox'],
  ['preserveaspectratio', 'preserveAspectRatio'],
  ['clippathunits', 'clipPathUnits'],
  ['maskunits', 'maskUnits'],
  ['maskcontentunits', 'maskContentUnits'],
  ['markerwidth', 'markerWidth'],
  ['markerheight', 'markerHeight'],
  ['markerunits', 'markerUnits'],
  ['refx', 'refX'],
  ['refy', 'refY'],
  ['gradientunits', 'gradientUnits'],
  ['gradienttransform', 'gradientTransform'],
  ['spreadmethod', 'spreadMethod'],
  ['patternunits', 'patternUnits'],
  ['patterncontentunits', 'patternContentUnits'],
  ['patterntransform', 'patternTransform'],
  ['startoffset', 'startOffset'],
]);

const URL_BEARING_ATTRS: ReadonlySet<string> = new Set([
  'fill',
  'stroke',
  'clip-path',
  'mask',
  'marker-start',
  'marker-mid',
  'marker-end',
  'filter',
]);

const HTML_ENTITY_MAP: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  deg: '°',
  times: '×',
  le: '≤',
  ge: '≥',
  pm: '±',
  ndash: '–',
  mdash: '—',
  minus: '−',
  micro: 'µ',
  oslash: 'ø',
  Oslash: 'Ø',
  sup2: '²',
  sup3: '³',
  middot: '·',
  phi: 'φ',
  Phi: 'Φ',
  sigma: 'σ',
  tau: 'τ',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  mu: 'μ',
  nu: 'ν',
  rho: 'ρ',
  theta: 'θ',
  lambda: 'λ',
  pi: 'π',
};

function escapeHtml(value: unknown): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCssString(value: unknown): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/</g, '\\3c ')
    .replace(/>/g, '\\3e ')
    .replace(/[\r\n\f]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '');
}

function decodeHtmlEntitiesOnce(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    const mapped = HTML_ENTITY_MAP[entity] ?? HTML_ENTITY_MAP[entity.toLowerCase()];
    return mapped !== undefined ? mapped : full;
  });
}

function decodeCssEscapes(css: string): string {
  // Remove CSS backslash-newline continuations
  let s = css.replace(/\\\r?\n/g, '');
  // Decode CSS hex escapes: \([0-9a-fA-F]{1,6}) followed by optional single whitespace
  s = s.replace(/\\([0-9a-fA-F]{1,6})[ \t\f]?/g, (_m, hex: string) => {
    const cp = Number.parseInt(hex, 16);
    if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff) return '\ufffd';
    return String.fromCodePoint(cp);
  });
  // Decode single-character backslash escapes
  s = s.replace(/\\(.)/g, '$1');
  return s;
}

function hasUnsafeCssToken(css: string): boolean {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const decoded = decodeCssEscapes(noComments);
  const compact = decoded.replace(/\s+/g, '');
  if (/(javascript|vbscript|expression|behavior|-moz-binding|@import|@charset|@namespace|data:)/i.test(compact)) {
    return true;
  }
  // Reject any CSS declaration still containing a raw backslash escape
  if (noComments.includes('\\')) {
    return true;
  }
  return false;
}

function sanitizeCssValue(raw: string): string | null {
  const decoded = decodeHtmlEntitiesOnce(raw).replace(/[\u0000-\u001f\u007f]/g, '');
  if (hasUnsafeCssToken(decoded)) {
    return null;
  }
  const safeUrls = decoded.replace(/url\(([^)]*)\)/gi, (_m, inner: string) => {
    const cleaned = inner.trim().replace(/^['"]|['"]$/g, '').trim();
    return /^#[A-Za-z0-9_.:-]+$/.test(cleaned) ? `url(#${cleaned.slice(1)})` : 'none';
  });
  return safeUrls.trim();
}

function sanitizeSvgStyleBlock(raw: string): string {
  const noComments = raw.replace(/\/\*[\s\S]*?\*\//g, '');
  if (hasUnsafeCssToken(noComments)) {
    return '';
  }
  const noAtRules = noComments.replace(/@[^{;]+(?:\{[\s\S]*?\}|;)/gi, '');
  const safe = noAtRules
    .replace(/[<>&]/g, '')
    .replace(/url\(([^)]*)\)/gi, (_m, inner: string) => {
      const cleaned = inner.trim().replace(/^['"]|['"]$/g, '').trim();
      return /^#[A-Za-z0-9_.:-]+$/.test(cleaned) ? `url(#${cleaned.slice(1)})` : 'none';
    });
  if (/(javascript|vbscript|expression|behavior|-moz-binding|data:)/i.test(safe)) {
    return '';
  }
  // Scope selectors to .svg-embed so embedded SVG styles cannot leak to the host report DOM
  return safe.replace(/([^{}]+)\{([^{}]*)\}/g, (_m, sel: string, body: string) => {
    const scopedSel = sel
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !/^(html|body|:root|\*)$/i.test(s))
      .map((s) => (s.startsWith('.svg-embed') ? s : `.svg-embed ${s}`))
      .join(', ');
    return scopedSel ? `${scopedSel}{${body}}` : '';
  });
}

function extractFirstSvgElement(raw: string): string {
  const lower = raw.toLowerCase();
  const start = lower.indexOf('<svg');
  if (start === -1) return '';

  let idx = start;
  let depth = 0;
  let inQuote: '"' | "'" | null = null;
  let inTag = false;
  let tagStart = -1;

  while (idx < raw.length) {
    const ch = raw[idx];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
      idx += 1;
      continue;
    }
    if (inTag) {
      if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        const token = raw.slice(tagStart, idx + 1);
        const match = token.match(/^<\s*(\/?)\s*([a-zA-Z0-9:_-]+)/);
        if (match && match[2].toLowerCase() === 'svg') {
          const isClosing = match[1] === '/';
          const isSelfClosing = /\/\s*>$/.test(token);
          if (isClosing) {
            depth -= 1;
            if (depth <= 0) {
              return raw.slice(start, idx + 1);
            }
          } else if (!isSelfClosing) {
            depth += 1;
          } else if (depth === 0) {
            return raw.slice(start, idx + 1);
          }
        }
        inTag = false;
      }
      idx += 1;
      continue;
    }
    if (ch === '<') {
      if (raw.startsWith('<!--', idx)) {
        const endComment = raw.indexOf('-->', idx + 4);
        if (endComment === -1) break;
        idx = endComment + 3;
        continue;
      }
      inTag = true;
      tagStart = idx;
    }
    idx += 1;
  }

  return '';
}

function parseTagAttributes(attrSlice: string): Array<{ name: string; value: string }> {
  const attrs: Array<{ name: string; value: string }> = [];
  let i = 0;
  const len = attrSlice.length;

  while (i < len) {
    while (i < len && /[\s/]/.test(attrSlice[i])) i += 1;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrSlice[i])) i += 1;
    const rawName = attrSlice.slice(nameStart, i);
    if (!rawName) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(attrSlice[i])) i += 1;
    let value = '';
    if (i < len && attrSlice[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(attrSlice[i])) i += 1;
      if (i < len && (attrSlice[i] === '"' || attrSlice[i] === "'")) {
        const quote = attrSlice[i];
        i += 1;
        const valStart = i;
        while (i < len && attrSlice[i] !== quote) i += 1;
        value = attrSlice.slice(valStart, i);
        if (i < len) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(attrSlice[i])) i += 1;
        value = attrSlice.slice(valStart, i);
      }
    }

    attrs.push({ name: rawName, value });
  }

  return attrs;
}

function sanitizeSvgAttributes(tagLower: string, attrSlice: string): string {
  const parsed = parseTagAttributes(attrSlice);
  const kept: string[] = [];
  const seen = new Set<string>();

  for (const attr of parsed) {
    const lowerName = attr.name.toLowerCase();
    // Strip all inline event handlers and duplicate attributes
    if (lowerName.startsWith('on') || seen.has(lowerName)) continue;
    if (!ALLOWED_SVG_ATTRS.has(lowerName)) continue;

    const decodedVal = decodeHtmlEntitiesOnce(attr.value).replace(/[\u0000-\u001f\u007f]/g, '').trim();

    if (lowerName === 'xmlns') {
      if (tagLower === 'svg' && decodedVal === 'http://www.w3.org/2000/svg') {
        kept.push('xmlns="http://www.w3.org/2000/svg"');
        seen.add(lowerName);
      }
      continue;
    }

    if (lowerName === 'xmlns:xlink') {
      if (tagLower === 'svg' && decodedVal === 'http://www.w3.org/1999/xlink') {
        kept.push('xmlns:xlink="http://www.w3.org/1999/xlink"');
        seen.add(lowerName);
      }
      continue;
    }

    if (lowerName === 'href' || lowerName === 'xlink:href') {
      if (!/^#[A-Za-z0-9_.:-]+$/.test(decodedVal)) continue;
      kept.push(`${lowerName}="${escapeHtml(decodedVal)}"`);
      seen.add(lowerName);
      continue;
    }

    if (lowerName === 'style') {
      const sanitizedDecls: string[] = [];
      for (const decl of decodedVal.split(';')) {
        const colonIdx = decl.indexOf(':');
        if (colonIdx <= 0) continue;
        const prop = decl.slice(0, colonIdx).trim().toLowerCase();
        const val = decl.slice(colonIdx + 1).trim();
        if (!/^[a-z-]+$/.test(prop) || !val) continue;
        const safeVal = sanitizeCssValue(val);
        if (safeVal) {
          sanitizedDecls.push(`${prop}: ${safeVal}`);
        }
      }
      if (sanitizedDecls.length > 0) {
        kept.push(`style="${escapeHtml(sanitizedDecls.join('; '))}"`);
        seen.add(lowerName);
      }
      continue;
    }

    if (URL_BEARING_ATTRS.has(lowerName)) {
      const safeVal = sanitizeCssValue(attr.value);
      if (safeVal === null) continue;
      kept.push(`${lowerName}="${escapeHtml(safeVal)}"`);
      seen.add(lowerName);
      continue;
    }

    const outputName = CANONICAL_SVG_ATTRS.get(lowerName) ?? lowerName;
    kept.push(`${outputName}="${escapeHtml(decodedVal)}"`);
    seen.add(lowerName);
  }

  // Synthesize viewBox on root <svg> when numeric width/height exist without viewBox
  // so exported reports scale and center cleanly on A4 paper without clipping.
  if (tagLower === 'svg' && !seen.has('viewbox')) {
    const wAttr = parsed.find((a) => a.name.toLowerCase() === 'width')?.value?.trim() ?? '';
    const hAttr = parsed.find((a) => a.name.toLowerCase() === 'height')?.value?.trim() ?? '';
    const wMatch = wAttr.match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
    const hMatch = hAttr.match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
    if (wMatch && hMatch) {
      const wNum = Number(wMatch[1]);
      const hNum = Number(hMatch[1]);
      if (Number.isFinite(wNum) && Number.isFinite(hNum) && wNum > 0 && hNum > 0) {
        kept.push(`viewBox="0 0 ${wNum} ${hNum}"`);
        if (!seen.has('preserveaspectratio')) {
          kept.push('preserveAspectRatio="xMidYMid meet"');
        }
      }
    }
  }

  return kept.length > 0 ? ` ${kept.join(' ')}` : '';
}

/**
 * Pure-TS allowlist sanitizer for embedded CAD/canvas SVG markup.
 * Strips `<script>`, `<foreignObject>`, event handlers (`on*=`), external URLs,
 * `javascript:` / `vbscript:` / `data:` URIs, and unsafe CSS tokens.
 */
function sanitizeSvgHtml(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const extracted = extractFirstSvgElement(raw);
  if (!extracted) return '';

  const out: string[] = [];
  const skipStack: string[] = [];
  const openAllowedStack: string[] = [];
  let inStyleBlock = false;
  let styleBuffer = '';
  let i = 0;

  while (i < extracted.length) {
    const ch = extracted[i];
    if (ch !== '<') {
      const nextTag = extracted.indexOf('<', i);
      const textChunk = nextTag === -1 ? extracted.slice(i) : extracted.slice(i, nextTag);
      if (skipStack.length === 0) {
        if (inStyleBlock) {
          styleBuffer += textChunk;
        } else {
          out.push(escapeHtml(decodeHtmlEntitiesOnce(textChunk)));
        }
      }
      i = nextTag === -1 ? extracted.length : nextTag;
      continue;
    }

    // Comments, declarations, processing instructions
    if (extracted.startsWith('<!--', i)) {
      const end = extracted.indexOf('-->', i + 4);
      i = end === -1 ? extracted.length : end + 3;
      continue;
    }
    if (extracted.startsWith('<?', i)) {
      const end = extracted.indexOf('?>', i + 2);
      i = end === -1 ? extracted.length : end + 2;
      continue;
    }
    if (extracted.startsWith('<!', i)) {
      const end = extracted.indexOf('>', i + 2);
      i = end === -1 ? extracted.length : end + 1;
      continue;
    }

    // Find tag end respecting quotes
    let end = i + 1;
    let inQuote: '"' | "'" | null = null;
    while (end < extracted.length) {
      const tc = extracted[end];
      if (inQuote) {
        if (tc === inQuote) inQuote = null;
      } else if (tc === '"' || tc === "'") {
        inQuote = tc;
      } else if (tc === '>') {
        break;
      }
      end += 1;
    }
    if (end >= extracted.length) break;

    const rawTag = extracted.slice(i + 1, end);
    i = end + 1;

    const match = rawTag.match(/^\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:_-]*)([\s\S]*)$/);
    if (!match) continue;

    const isClosing = match[1] === '/';
    const tagLower = match[2].toLowerCase();
    const rest = match[3];
    const isSelfClosing = !isClosing && /\/\s*$/.test(rest);
    const attrSlice = isSelfClosing ? rest.replace(/\/\s*$/, '') : rest;

    if (DANGEROUS_CONTAINER_TAGS.has(tagLower)) {
      if (isClosing) {
        const lastIdx = skipStack.lastIndexOf(tagLower);
        if (lastIdx !== -1) skipStack.splice(lastIdx);
      } else if (!isSelfClosing) {
        skipStack.push(tagLower);
      }
      continue;
    }

    if (skipStack.length > 0) continue;

    if (inStyleBlock) {
      if (isClosing && tagLower === 'style') {
        const sanitizedCss = sanitizeSvgStyleBlock(styleBuffer);
        if (sanitizedCss.trim()) {
          out.push(`<style>${sanitizedCss}</style>`);
        }
        styleBuffer = '';
        inStyleBlock = false;
      } else {
        // Ignore unexpected tags inside style block
      }
      continue;
    }

    const canonicalTag = ALLOWED_SVG_TAGS.get(tagLower);
    if (!canonicalTag) continue;

    if (isClosing) {
      const lastOpen = openAllowedStack.lastIndexOf(canonicalTag);
      if (lastOpen !== -1) {
        while (openAllowedStack.length > lastOpen) {
          const popped = openAllowedStack.pop()!;
          out.push(`</${popped}>`);
        }
      }
      continue;
    }

    if (tagLower === 'style') {
      if (!isSelfClosing) {
        inStyleBlock = true;
        styleBuffer = '';
      }
      continue;
    }

    const safeAttrs = sanitizeSvgAttributes(tagLower, attrSlice);
    if (isSelfClosing) {
      out.push(`<${canonicalTag}${safeAttrs}/>`);
    } else {
      out.push(`<${canonicalTag}${safeAttrs}>`);
      openAllowedStack.push(canonicalTag);
    }
  }

  while (openAllowedStack.length > 0) {
    out.push(`</${openAllowedStack.pop()!}>`);
  }

  const result = out.join('').trim();
  return result.startsWith('<svg') ? result : '';
}

function safeFinite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function formatNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

function formatInteger(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(Math.round(value));
}

function formatINR(value: number): string {
  if (!Number.isFinite(value)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function computeSteelByDiameter(bbsRows: FoundationBbsRow[]): SteelDiaSummaryRow[] {
  const byDia = new Map<number, { count: number; lengthM: number; weightKg: number }>();
  let totalWeightAll = 0;

  for (const row of bbsRows) {
    const dia = Math.round(safeFinite(row.diaMm, 0));
    if (dia <= 0) continue;
    const prev = byDia.get(dia) ?? { count: 0, lengthM: 0, weightKg: 0 };
    const count = safeFinite(row.totalCount, 0);
    const lengthM = safeFinite(row.totalLengthM, 0);
    const weightKg = safeFinite(row.totalWeightKg, 0);
    prev.count += count;
    prev.lengthM += lengthM;
    prev.weightKg += weightKg;
    totalWeightAll += weightKg;
    byDia.set(dia, prev);
  }

  return Array.from(byDia.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([diaMm, agg]) => ({
      diaMm,
      totalCount: agg.count,
      totalLengthM: agg.lengthM,
      totalWeightKg: agg.weightKg,
      weightTonnes: agg.weightKg / 1000,
      sharePct: totalWeightAll > 0 ? (agg.weightKg / totalWeightAll) * 100 : 0,
    }));
}

function getStatusMeta(status: FoundationCalcStatus | undefined): {
  label: string;
  badgeClass: string;
  barClass: string;
} {
  if (status === 'PASS') {
    return { label: 'PASS', badgeClass: 'badge-pass', barClass: 'bar-pass' };
  }
  if (status === 'WARN') {
    return { label: 'WARN', badgeClass: 'badge-warn', barClass: 'bar-warn' };
  }
  if (status === 'FAIL') {
    return { label: 'FAIL', badgeClass: 'badge-fail', barClass: 'bar-fail' };
  }
  return { label: 'INFO', badgeClass: 'badge-neutral', barClass: 'bar-neutral' };
}

function deriveOverallStatus(checks: FoundationCheckRow[]): {
  label: string;
  badgeClass: string;
  passCount: number;
  warnCount: number;
  failCount: number;
  maxRatio: number | null;
} {
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let maxRatio: number | null = null;

  for (const chk of checks) {
    if (chk.status === 'PASS') passCount += 1;
    else if (chk.status === 'WARN') warnCount += 1;
    else if (chk.status === 'FAIL') failCount += 1;
    if (Number.isFinite(chk.ratio)) {
      maxRatio = maxRatio === null ? chk.ratio : Math.max(maxRatio, chk.ratio);
    }
  }

  if (checks.length === 0) {
    return { label: 'NO CHECKS', badgeClass: 'badge-neutral', passCount, warnCount, failCount, maxRatio };
  }
  if (failCount > 0) {
    return { label: 'DESIGN FAIL', badgeClass: 'badge-fail', passCount, warnCount, failCount, maxRatio };
  }
  if (warnCount > 0) {
    return { label: 'PASS WITH WARNINGS', badgeClass: 'badge-warn', passCount, warnCount, failCount, maxRatio };
  }
  return { label: 'ALL CHECKS PASS', badgeClass: 'badge-pass', passCount, warnCount, failCount, maxRatio };
}

function slugifyFilenamePart(value: string, fallback: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

function ensureExtension(filename: string, ext: string): string {
  const clean = filename.trim().replace(/[\\/:*?"<>|]+/g, '-');
  if (!clean) return `foundation-report${ext}`;
  return clean.toLowerCase().endsWith(ext.toLowerCase()) ? clean : `${clean}${ext}`;
}

function defaultReportFilename(data: FoundationCalcSheetInput): string {
  const code = slugifyFilenamePart(data.projectCode, 'foundation');
  const mod = slugifyFilenamePart(data.moduleType, 'calc-sheet');
  const date = slugifyFilenamePart(data.dateStr, 'report');
  return `${code}-${mod}-${date}.html`;
}

function escapeCsvCell(value: string | number, isTextField: boolean): string {
  let str = String(value ?? '');
  if (isTextField && str.length > 0) {
    const first = str[0];
    if (
      first === '=' ||
      first === '+' ||
      first === '@' ||
      first === '\t' ||
      first === '\r' ||
      first === '\n'
    ) {
      str = `'${str}`;
    } else if (first === '-' && str.length > 1 && Number.isNaN(Number(str))) {
      str = `'${str}`;
    }
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerBrowserDownload(content: string, mimeType: string, filename: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Generates a self-contained A4 print-styled HTML structural calculation sheet
 * with KPI summary, geometry/input schedules, utilization checks, optional
 * sanitized SVG diagram, IS 2502 Bar Bending Schedule & steel-by-diameter summary,
 * Indian Rupee BOQ schedule, sign-off block, and Indian Standards footer notes.
 */
export function buildFoundationCalcReportHtml(data: FoundationCalcSheetInput): string {
  const safeTitle = escapeHtml(data.title || 'Foundation Design Calculation Sheet');
  const safeProjectCode = escapeHtml(data.projectCode || '—');
  const safePreparedBy = escapeHtml(data.preparedBy || 'Structural Engineer');
  const safeDateStr = escapeHtml(data.dateStr || '—');
  const safeModuleType = escapeHtml(data.moduleType);

  const cssHeaderLeft = escapeCssString(`${data.projectCode || 'FOUNDATION'} — ${data.title || 'Calculation Sheet'}`);
  const cssFooterLeft = escapeCssString(`${data.moduleType} · Indian Standards Calculation Sheet`);

  const checks = Array.isArray(data.checks) ? data.checks : [];
  const overall = deriveOverallStatus(checks);
  const codes = Array.isArray(data.codesApplied) ? data.codesApplied.filter(Boolean) : [];
  const kpis = Array.isArray(data.kpis) ? data.kpis : [];
  const geometrySummary = Array.isArray(data.geometrySummary) ? data.geometrySummary : [];
  const inputsTable = Array.isArray(data.inputsTable) ? data.inputsTable : [];
  const notes = Array.isArray(data.notes) ? data.notes.filter((n) => n && n.trim().length > 0) : [];
  const bbsRows = Array.isArray(data.bbsRows) ? data.bbsRows : [];
  const boqRows = Array.isArray(data.boqRows) ? data.boqRows : [];
  const sanitizedSvg = sanitizeSvgHtml(data.svgHtml);

  const hasCheckId = checks.some((c) => Boolean(c.id && c.id.trim()));
  const hasCheckCategory = checks.some((c) => Boolean(c.category && c.category.trim()));

  const kpiSectionHtml =
    kpis.length > 0
      ? `
      <section class="section">
        <div class="section-header">
          <h2><span class="sec-num">01</span> Key Performance Indicators</h2>
          <span class="section-meta">${kpis.length} Governing Metric${kpis.length === 1 ? '' : 's'}</span>
        </div>
        <div class="kpi-grid">
          ${kpis
            .map((kpi) => {
              const statusTone =
                kpi.status === 'PASS'
                  ? 'kpi-pass'
                  : kpi.status === 'WARN'
                    ? 'kpi-warn'
                    : kpi.status === 'FAIL'
                      ? 'kpi-fail'
                      : 'kpi-neutral';
              const badge = kpi.status
                ? `<span class="badge ${getStatusMeta(kpi.status).badgeClass}">${kpi.status}</span>`
                : '';
              return `
              <div class="kpi-card ${statusTone}">
                <div class="kpi-top">
                  <span class="kpi-label">${escapeHtml(kpi.label)}</span>
                  ${badge}
                </div>
                <div class="kpi-value">${escapeHtml(kpi.value)}</div>
              </div>`;
            })
            .join('')}
        </div>
      </section>`
      : '';

  const secCounter = { next: kpis.length > 0 ? 2 : 1 };
  const nextSecNum = () => String(secCounter.next++).padStart(2, '0');

  const geometryInputsHtml =
    geometrySummary.length > 0 || inputsTable.length > 0
      ? `
      <section class="section">
        <div class="section-header">
          <h2><span class="sec-num">${nextSecNum()}</span> Geometry Summary &amp; Design Parameters</h2>
          <span class="section-meta">Basis of Calculation</span>
        </div>
        <div class="${geometrySummary.length > 0 && inputsTable.length > 0 ? 'two-col-grid' : 'single-col-grid'}">
          ${
            geometrySummary.length > 0
              ? `
              <div class="card">
                <div class="card-title">Geometry Summary</div>
                <table class="data-table compact-table">
                  <thead>
                    <tr>
                      <th>Parameter</th>
                      <th class="text-right">Dimension / Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${geometrySummary
                      .map(
                        (item) => `
                        <tr>
                          <td>${escapeHtml(item.label)}</td>
                          <td class="text-right mono">${escapeHtml(item.value)}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
              : ''
          }
          ${
            inputsTable.length > 0
              ? `
              <div class="card">
                <div class="card-title">Design Inputs</div>
                <table class="data-table compact-table">
                  <thead>
                    <tr>
                      <th>Parameter</th>
                      <th class="text-right">Value</th>
                      <th class="text-center col-unit">Unit</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${inputsTable
                      .map(
                        (row) => `
                        <tr>
                          <td>${escapeHtml(row.param)}</td>
                          <td class="text-right mono">${escapeHtml(row.value)}</td>
                          <td class="text-center muted">${escapeHtml(row.unit ?? '—')}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
              : ''
          }
        </div>
      </section>`
      : '';

  const diagramSectionHtml = sanitizedSvg
    ? `
      <section class="section diagram-section">
        <div class="section-header">
          <h2><span class="sec-num">${nextSecNum()}</span> Structural Schematic / Live Diagram</h2>
          <span class="section-meta">Vector Plan / Section Snapshot</span>
        </div>
        <div class="diagram-frame">
          ${sanitizedSvg}
        </div>
      </section>`
    : '';

  const checksSectionHtml = `
      <section class="section">
        <div class="section-header">
          <h2><span class="sec-num">${nextSecNum()}</span> Limit State &amp; Code Verification Checks</h2>
          <span class="section-meta">${
            overall.maxRatio !== null
              ? `Governing Ratio: ${formatNumber(overall.maxRatio, 2)}`
              : 'Verification Schedule'
          }</span>
        </div>
        ${
          checks.length > 0
            ? `
            <div class="summary-strip">
              <span><strong>${checks.length}</strong> Total Checks</span>
              <span class="strip-pass"><strong>${overall.passCount}</strong> Pass</span>
              <span class="strip-warn"><strong>${overall.warnCount}</strong> Warn</span>
              <span class="strip-fail"><strong>${overall.failCount}</strong> Fail</span>
              <span class="strip-right">Overall: <span class="badge ${overall.badgeClass}">${overall.label}</span></span>
            </div>
            <table class="data-table checks-table">
              <thead>
                <tr>
                  ${hasCheckId ? '<th class="col-id">ID</th>' : ''}
                  ${hasCheckCategory ? '<th class="col-cat">Category</th>' : ''}
                  <th>Check Description</th>
                  <th class="col-clause">Clause</th>
                  <th class="text-right">Demand</th>
                  <th class="text-right">Capacity</th>
                  <th class="text-right col-ratio">Ratio</th>
                  <th class="text-center col-status">Status</th>
                </tr>
              </thead>
              <tbody>
                ${checks
                  .map((chk) => {
                    const meta = getStatusMeta(chk.status);
                    const hasRatio = Number.isFinite(chk.ratio);
                    const ratioDisplay = hasRatio
                      ? chk.ratio > 99
                        ? chk.ratio.toFixed(1)
                        : chk.ratio.toFixed(2)
                      : '—';
                    const barWidth = hasRatio
                      ? Math.max(0, Math.min(100, chk.ratio * 100)).toFixed(1)
                      : '0';
                    return `
                    <tr>
                      ${hasCheckId ? `<td class="mono muted">${escapeHtml(chk.id ?? '—')}</td>` : ''}
                      ${hasCheckCategory ? `<td class="cat-cell">${escapeHtml(chk.category ?? '—')}</td>` : ''}
                      <td>
                        <div class="check-name">${escapeHtml(chk.name)}</div>
                        ${chk.note ? `<div class="sub-note">${escapeHtml(chk.note)}</div>` : ''}
                      </td>
                      <td class="mono clause-cell">${escapeHtml(chk.clause)}</td>
                      <td class="text-right mono">${escapeHtml(chk.demand)}</td>
                      <td class="text-right mono">${escapeHtml(chk.capacity)}</td>
                      <td class="text-right">
                        <div class="ratio-val mono">${ratioDisplay}</div>
                        <div class="ratio-track">
                          <div class="ratio-fill ${meta.barClass}" style="width:${barWidth}%"></div>
                        </div>
                      </td>
                      <td class="text-center"><span class="badge ${meta.badgeClass}">${meta.label}</span></td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>`
            : `<div class="empty-box">No verification checks were supplied for this calculation sheet.</div>`
        }
      </section>`;

  let bbsSectionHtml = '';
  if (bbsRows.length > 0) {
    const totalBbsCount = bbsRows.reduce((acc, r) => acc + safeFinite(r.totalCount, 0), 0);
    const totalBbsLen = bbsRows.reduce((acc, r) => acc + safeFinite(r.totalLengthM, 0), 0);
    const totalBbsWtKg = bbsRows.reduce((acc, r) => acc + safeFinite(r.totalWeightKg, 0), 0);
    const diaSummary = computeSteelByDiameter(bbsRows);
    const sumDiaCount = diaSummary.reduce((acc, s) => acc + s.totalCount, 0);
    const sumDiaLen = diaSummary.reduce((acc, s) => acc + s.totalLengthM, 0);
    const sumDiaWtKg = diaSummary.reduce((acc, s) => acc + s.totalWeightKg, 0);

    bbsSectionHtml = `
      <section class="section">
        <div class="section-header">
          <h2><span class="sec-num">${nextSecNum()}</span> Bar Bending Schedule (IS 2502 / SP 34)</h2>
          <span class="section-meta">${bbsRows.length} Bar Mark${bbsRows.length === 1 ? '' : 's'} · Total ${formatNumber(totalBbsWtKg, 2)} kg (${formatNumber(totalBbsWtKg / 1000, 3)} t)</span>
        </div>
        <table class="data-table bbs-table">
          <thead>
            <tr>
              <th class="text-center col-mark">Mark</th>
              <th>Member</th>
              <th>Shape Code</th>
              <th class="text-right col-dia">Dia<br/>(mm)</th>
              <th>Spacing / Count</th>
              <th class="text-right">Cut L<br/>(m)</th>
              <th class="text-right">Total<br/>Nos.</th>
              <th class="text-right">Total L<br/>(m)</th>
              <th class="text-right">Unit Wt<br/>(kg/m)</th>
              <th class="text-right">Total Wt<br/>(kg)</th>
            </tr>
          </thead>
          <tbody>
            ${bbsRows
              .map(
                (row) => `
                <tr>
                  <td class="text-center mono bold">${escapeHtml(row.mark)}</td>
                  <td>${escapeHtml(row.member)}</td>
                  <td>
                    <div class="mono">${escapeHtml(row.shapeCode)}</div>
                    ${row.formula ? `<div class="sub-note mono">${escapeHtml(row.formula)}</div>` : ''}
                  </td>
                  <td class="text-right mono">${escapeHtml(formatInteger(row.diaMm))}</td>
                  <td class="mono">${escapeHtml(row.spacingOrCount)}</td>
                  <td class="text-right mono">${formatNumber(row.cutLengthM, 3)}</td>
                  <td class="text-right mono">${formatInteger(row.totalCount)}</td>
                  <td class="text-right mono">${formatNumber(row.totalLengthM, 3)}</td>
                  <td class="text-right mono">${formatNumber(row.unitWtKgM, 3)}</td>
                  <td class="text-right mono bold">${formatNumber(row.totalWeightKg, 2)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr class="total-row">
              <td colspan="6" class="text-right">BBS TOTAL</td>
              <td class="text-right mono">${formatInteger(totalBbsCount)}</td>
              <td class="text-right mono">${formatNumber(totalBbsLen, 3)}</td>
              <td class="text-right muted">—</td>
              <td class="text-right mono">${formatNumber(totalBbsWtKg, 2)} kg</td>
            </tr>
          </tfoot>
        </table>

        ${
          diaSummary.length > 0
            ? `
            <div class="card dia-summary">
              <div class="card-title">Total Steel Weight Summary by Bar Diameter</div>
              <table class="data-table compact-table">
                <thead>
                  <tr>
                    <th>Bar Diameter</th>
                    <th class="text-right">Total Bars</th>
                    <th class="text-right">Total Length (m)</th>
                    <th class="text-right">Total Weight (kg)</th>
                    <th class="text-right">Weight (MT)</th>
                    <th class="text-right">Share (%)</th>
                  </tr>
                </thead>
                <tbody>
                  ${diaSummary
                    .map(
                      (row) => `
                      <tr>
                        <td class="mono bold">&Oslash;${formatInteger(row.diaMm)} mm</td>
                        <td class="text-right mono">${formatInteger(row.totalCount)}</td>
                        <td class="text-right mono">${formatNumber(row.totalLengthM, 3)}</td>
                        <td class="text-right mono">${formatNumber(row.totalWeightKg, 2)}</td>
                        <td class="text-right mono">${formatNumber(row.weightTonnes, 3)}</td>
                        <td class="text-right mono">${formatNumber(row.sharePct, 1)}%</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
                <tfoot>
                  <tr class="total-row">
                    <td>GRAND TOTAL</td>
                    <td class="text-right mono">${formatInteger(sumDiaCount)}</td>
                    <td class="text-right mono">${formatNumber(sumDiaLen, 3)}</td>
                    <td class="text-right mono">${formatNumber(sumDiaWtKg, 2)} kg</td>
                    <td class="text-right mono">${formatNumber(sumDiaWtKg / 1000, 3)} t</td>
                    <td class="text-right mono">${sumDiaWtKg > 0 ? '100.0%' : '0.0%'}</td>
                  </tr>
                </tfoot>
              </table>
              <div class="micro-note">
                Quantities above reflect net computed bar lengths per IS 2502:1963 / SP 34:1987 without cutting/lapping wastage allowance. Confirm site wastage factors (typically 3%–5%) prior to procurement.
              </div>
            </div>`
            : ''
        }
      </section>`;
  }

  let boqSectionHtml = '';
  if (boqRows.length > 0) {
    const boqGrandTotal = boqRows.reduce((acc, r) => acc + safeFinite(r.amountINR, 0), 0);
    boqSectionHtml = `
      <section class="section">
        <div class="section-header">
          <h2><span class="sec-num">${nextSecNum()}</span> Bill of Quantities &amp; Cost Estimate (INR)</h2>
          <span class="section-meta">${boqRows.length} Line Item${boqRows.length === 1 ? '' : 's'}</span>
        </div>
        <table class="data-table boq-table">
          <thead>
            <tr>
              <th class="text-center col-sl">Sl.</th>
              <th>Item Description &amp; Specification</th>
              <th class="text-right col-qty">Quantity</th>
              <th class="text-center col-unit">Unit</th>
              <th class="text-right col-rate">Rate (&#8377;)</th>
              <th class="text-right col-amt">Amount (&#8377;)</th>
            </tr>
          </thead>
          <tbody>
            ${boqRows
              .map(
                (row, idx) => `
                <tr>
                  <td class="text-center mono muted">${idx + 1}</td>
                  <td>
                    <div class="check-name">${escapeHtml(row.item)}</div>
                    ${row.spec ? `<div class="sub-note">${escapeHtml(row.spec)}</div>` : ''}
                  </td>
                  <td class="text-right mono">${formatNumber(row.quantity, 2)}</td>
                  <td class="text-center muted">${escapeHtml(row.unit)}</td>
                  <td class="text-right mono">${escapeHtml(formatINR(row.rateINR))}</td>
                  <td class="text-right mono bold">${escapeHtml(formatINR(row.amountINR))}</td>
                </tr>`
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr class="total-row grand-total-row">
              <td colspan="5" class="text-right">ESTIMATED BOQ GRAND TOTAL (EXCL. GST &amp; SITE OVERHEADS)</td>
              <td class="text-right mono">${escapeHtml(formatINR(boqGrandTotal))}</td>
            </tr>
          </tfoot>
        </table>
      </section>`;
  }

  const notesSectionHtml =
    notes.length > 0
      ? `
      <section class="section notes-box">
        <div class="section-header">
          <h2><span class="sec-num">${nextSecNum()}</span> Engineering Notes &amp; Assumptions</h2>
        </div>
        <ul class="notes-list">
          ${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}
        </ul>
      </section>`
      : '';

  const codesBadgesHtml =
    codes.length > 0
      ? codes.map((c) => `<span class="code-pill">${escapeHtml(c)}</span>`).join('')
      : '<span class="muted">As referenced in Indian Standards footer</span>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeProjectCode} — ${safeTitle}</title>
  <style>
    :root {
      --ink: #0f172a;
      --ink-secondary: #334155;
      --muted: #64748b;
      --accent: #1e3a5f;
      --accent-soft: #eff6ff;
      --border: #cbd5e1;
      --border-light: #e2e8f0;
      --surface: #f8fafc;
      --surface-header: #f1f5f9;
      --pass-text: #065f46;
      --pass-bg: #ecfdf5;
      --pass-border: #a7f3d0;
      --pass-bar: #10b981;
      --warn-text: #92400e;
      --warn-bg: #fffbeb;
      --warn-border: #fde68a;
      --warn-bar: #f59e0b;
      --fail-text: #9f1239;
      --fail-bg: #fff1f2;
      --fail-border: #fecdd3;
      --fail-bar: #e11d48;
      --font-sans: 'Inter', 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    * {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      color: var(--ink);
      background: #e2e8f0;
      font-family: var(--font-sans);
      font-size: 9pt;
      line-height: 1.4;
      -webkit-font-smoothing: antialiased;
    }

    .toolbar {
      max-width: 210mm;
      margin: 12px auto 0;
      padding: 8px 14px;
      background: #0f172a;
      color: #f8fafc;
      border-radius: 6px 6px 0 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 8.5pt;
    }

    .toolbar-info {
      color: #cbd5e1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .toolbar-btn {
      appearance: none;
      border: 1px solid #475569;
      background: #2563eb;
      color: #ffffff;
      font-family: var(--font-sans);
      font-size: 8.5pt;
      font-weight: 600;
      padding: 6px 14px;
      border-radius: 4px;
      cursor: pointer;
    }

    .toolbar-btn:hover {
      background: #1d4ed8;
    }

    .sheet {
      width: 210mm;
      min-height: 297mm;
      margin: 0 auto 24px;
      padding: 12mm 12mm 14mm;
      background: #ffffff;
      box-shadow: 0 8px 28px rgba(15, 23, 42, 0.14);
    }

    /* Header Block */
    .report-header {
      border: 1.25pt solid var(--accent);
      border-top: 4pt solid var(--accent);
      padding: 10px 12px;
      margin-bottom: 12px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .header-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      border-bottom: 0.75pt solid var(--border);
      padding-bottom: 8px;
      margin-bottom: 8px;
    }

    .header-title-group {
      flex: 1 1 auto;
      min-width: 0;
    }

    .doc-kicker {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 3px;
    }

    .module-chip {
      display: inline-block;
      font-size: 7pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--accent);
      background: var(--accent-soft);
      border: 0.75pt solid #bfdbfe;
      padding: 1px 6px;
      border-radius: 2px;
    }

    .kicker-label {
      font-size: 7pt;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
    }

    h1 {
      margin: 0;
      font-size: 15pt;
      line-height: 1.2;
      font-weight: 700;
      color: var(--ink);
      letter-spacing: -0.01em;
    }

    .header-status {
      flex: 0 0 auto;
      text-align: right;
    }

    .header-status .status-caption {
      display: block;
      font-size: 6.5pt;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      margin-bottom: 3px;
    }

    .meta-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }

    .meta-item {
      min-width: 0;
    }

    .meta-label {
      font-size: 6.5pt;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      font-weight: 600;
    }

    .meta-value {
      font-size: 8.5pt;
      font-weight: 600;
      color: var(--ink);
      word-break: break-word;
    }

    .codes-bar {
      margin-top: 8px;
      padding-top: 6px;
      border-top: 0.5pt dashed var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      font-size: 7pt;
    }

    .codes-label {
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--ink-secondary);
      margin-right: 4px;
    }

    .code-pill {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: 6.75pt;
      font-weight: 600;
      color: var(--accent);
      background: var(--surface);
      border: 0.5pt solid var(--border);
      padding: 1px 5px;
      border-radius: 2px;
    }

    /* Sections */
    .section {
      margin-bottom: 12px;
    }

    .section-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      border-bottom: 1pt solid var(--accent);
      padding-bottom: 3px;
      margin-bottom: 7px;
      break-after: avoid;
      page-break-after: avoid;
    }

    .section-header h2 {
      margin: 0;
      font-size: 9.5pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--accent);
    }

    .sec-num {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: 8pt;
      color: var(--muted);
      margin-right: 5px;
    }

    .section-meta {
      font-size: 7.25pt;
      color: var(--muted);
      font-family: var(--font-mono);
    }

    /* Badges */
    .badge {
      display: inline-block;
      font-family: var(--font-mono);
      font-size: 6.75pt;
      font-weight: 700;
      letter-spacing: 0.04em;
      padding: 1.5px 6px;
      border-radius: 3px;
      border: 0.75pt solid transparent;
      white-space: nowrap;
      vertical-align: middle;
    }

    .badge-pass {
      color: var(--pass-text);
      background: var(--pass-bg);
      border-color: var(--pass-border);
    }

    .badge-warn {
      color: var(--warn-text);
      background: var(--warn-bg);
      border-color: var(--warn-border);
    }

    .badge-fail {
      color: var(--fail-text);
      background: var(--fail-bg);
      border-color: var(--fail-border);
    }

    .badge-neutral {
      color: var(--ink-secondary);
      background: var(--surface-header);
      border-color: var(--border);
    }

    /* KPI Grid */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 7px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .kpi-card {
      border: 0.75pt solid var(--border);
      border-left: 2.5pt solid var(--accent);
      background: var(--surface);
      padding: 6px 8px;
      border-radius: 2px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .kpi-pass { border-left-color: var(--pass-bar); }
    .kpi-warn { border-left-color: var(--warn-bar); }
    .kpi-fail { border-left-color: var(--fail-bar); }
    .kpi-neutral { border-left-color: var(--accent); }

    .kpi-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 4px;
      margin-bottom: 3px;
    }

    .kpi-label {
      font-size: 6.75pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      font-weight: 600;
    }

    .kpi-value {
      font-family: var(--font-mono);
      font-size: 10.5pt;
      font-weight: 700;
      color: var(--ink);
      font-variant-numeric: tabular-nums;
      word-break: break-word;
    }

    /* Layout Grids */
    .two-col-grid {
      display: grid;
      grid-template-columns: 1fr 1.25fr;
      gap: 9px;
      align-items: start;
    }

    .single-col-grid {
      display: block;
    }

    .card {
      border: 0.75pt solid var(--border);
      border-radius: 2px;
      overflow: hidden;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .card-title {
      background: var(--surface-header);
      border-bottom: 0.75pt solid var(--border);
      padding: 4px 8px;
      font-size: 7.25pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--ink-secondary);
    }

    /* Tables */
    .data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.75pt;
      font-variant-numeric: tabular-nums;
    }

    .data-table thead {
      display: table-header-group;
    }

    .data-table tfoot {
      display: table-row-group;
    }

    .data-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .data-table th {
      background: var(--surface-header);
      color: var(--ink-secondary);
      font-weight: 700;
      font-size: 6.9pt;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      text-align: left;
      padding: 5px 6px;
      border-bottom: 0.9pt solid var(--border);
      border-top: 0.5pt solid var(--border);
      vertical-align: bottom;
    }

    .data-table td {
      padding: 4.5px 6px;
      border-bottom: 0.5pt solid var(--border-light);
      vertical-align: top;
      word-break: break-word;
    }

    .data-table tbody tr:nth-child(even) {
      background: #fafcff;
    }

    .compact-table th {
      border-top: none;
    }

    .compact-table td,
    .compact-table th {
      padding: 3.5px 7px;
    }

    .bbs-table {
      font-size: 7.1pt;
    }

    .bbs-table th,
    .bbs-table td {
      padding: 3.5px 4.5px;
    }

    .total-row td {
      background: #f1f5f9 !important;
      border-top: 1pt solid var(--accent);
      border-bottom: 1.25pt solid var(--accent);
      font-weight: 700;
      color: var(--ink);
      padding: 5px 6px;
    }

    .grand-total-row td {
      background: var(--accent-soft) !important;
      color: var(--accent);
      font-size: 8.2pt;
    }

    .text-right { text-align: right !important; }
    .text-center { text-align: center !important; }
    .mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
    .bold { font-weight: 700; }
    .muted { color: var(--muted); }

    .col-id { width: 7%; }
    .col-cat { width: 12%; }
    .col-clause { width: 14%; }
    .col-ratio { width: 10%; }
    .col-status { width: 8%; }
    .col-mark { width: 7%; }
    .col-dia { width: 6%; }
    .col-sl { width: 5%; }
    .col-qty { width: 11%; }
    .col-unit { width: 11%; white-space: nowrap; }
    .col-rate { width: 14%; }
    .col-amt { width: 16%; }

    .check-name {
      font-weight: 600;
      color: var(--ink);
    }

    .clause-cell {
      font-size: 7pt;
      color: var(--ink-secondary);
    }

    .cat-cell {
      font-size: 7pt;
      font-weight: 600;
      color: var(--ink-secondary);
    }

    .sub-note {
      font-size: 6.75pt;
      color: var(--muted);
      margin-top: 1.5px;
      line-height: 1.28;
    }

    .summary-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      background: var(--surface);
      border: 0.75pt solid var(--border);
      border-bottom: none;
      padding: 5px 8px;
      font-size: 7.5pt;
    }

    .strip-pass { color: var(--pass-text); }
    .strip-warn { color: var(--warn-text); }
    .strip-fail { color: var(--fail-text); }
    .strip-right { margin-left: auto; font-weight: 600; }

    .ratio-val {
      font-size: 7.4pt;
      font-weight: 700;
      margin-bottom: 2px;
    }

    .ratio-track {
      height: 3.5px;
      width: 100%;
      background: #e2e8f0;
      border-radius: 2px;
      overflow: hidden;
    }

    .ratio-fill {
      height: 100%;
      border-radius: 2px;
    }

    .bar-pass { background: var(--pass-bar); }
    .bar-warn { background: var(--warn-bar); }
    .bar-fail { background: var(--fail-bar); }
    .bar-neutral { background: #94a3b8; }

    /* Embedded Diagram */
    .diagram-section {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .diagram-frame {
      border: 0.75pt solid var(--border);
      background: #ffffff;
      padding: 8px;
      border-radius: 2px;
      text-align: center;
      overflow: hidden;
    }

    .diagram-frame svg {
      width: 100%;
      max-width: 100%;
      max-height: 120mm;
      height: auto;
      display: block;
      margin: 0 auto;
    }

    /* Steel Diameter Summary */
    .dia-summary {
      margin-top: 8px;
    }

    .micro-note {
      padding: 4px 8px;
      font-size: 6.75pt;
      color: var(--muted);
      background: #fcfdff;
      border-top: 0.5pt solid var(--border-light);
    }

    /* Notes */
    .notes-box {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .notes-list {
      margin: 0;
      padding: 6px 10px 6px 22px;
      border: 0.75pt solid var(--border);
      background: var(--surface);
      font-size: 7.75pt;
    }

    .notes-list li {
      margin-bottom: 3px;
    }

    .notes-list li:last-child {
      margin-bottom: 0;
    }

    .empty-box {
      border: 0.75pt dashed var(--border);
      padding: 10px;
      text-align: center;
      font-size: 8pt;
      color: var(--muted);
      background: var(--surface);
    }

    /* Sign-off Block */
    .signature-section {
      margin-top: 14px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .sig-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      border: 0.75pt solid var(--border);
      border-radius: 2px;
    }

    .sig-box {
      padding: 7px 10px 8px;
      border-right: 0.75pt solid var(--border);
      min-height: 22mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }

    .sig-box:last-child {
      border-right: none;
    }

    .sig-role {
      font-size: 6.75pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }

    .sig-line {
      margin-top: 10mm;
      border-top: 0.6pt solid #64748b;
      padding-top: 3px;
      font-size: 7.5pt;
      font-weight: 600;
      color: var(--ink);
    }

    .sig-sub {
      font-size: 6.75pt;
      color: var(--muted);
      font-weight: 400;
    }

    /* Codes Footer */
    .codes-footer {
      margin-top: 12px;
      padding-top: 7px;
      border-top: 1pt solid var(--border);
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .codes-footer-title {
      font-size: 6.75pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--accent);
      margin-bottom: 4px;
    }

    .codes-ref-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 3px 10px;
      font-size: 6.4pt;
      line-height: 1.3;
      color: var(--muted);
    }

    .codes-ref-item strong {
      font-family: var(--font-mono);
      color: var(--ink-secondary);
      font-weight: 700;
    }

    .doc-footnote {
      margin-top: 6px;
      padding-top: 4px;
      border-top: 0.5pt dotted var(--border);
      display: flex;
      justify-content: space-between;
      font-size: 6.4pt;
      color: var(--muted);
    }

    @page {
      size: A4 portrait;
      margin: 14mm 11mm 15mm 11mm;
      @top-left {
        content: "${cssHeaderLeft}";
        font-family: 'Inter', 'Segoe UI', system-ui, sans-serif;
        font-size: 6.5pt;
        color: #64748b;
        border-bottom: 0.4pt solid #cbd5e1;
        padding-bottom: 3pt;
        margin-bottom: 4pt;
      }
      @top-right {
        content: "STRUCTURAL CALC SHEET";
        font-family: ui-monospace, Menlo, Consolas, monospace;
        font-size: 6.5pt;
        color: #64748b;
        border-bottom: 0.4pt solid #cbd5e1;
        padding-bottom: 3pt;
        margin-bottom: 4pt;
      }
      @bottom-left {
        content: "${cssFooterLeft}";
        font-family: 'Inter', 'Segoe UI', system-ui, sans-serif;
        font-size: 6.5pt;
        color: #64748b;
        border-top: 0.4pt solid #cbd5e1;
        padding-top: 3pt;
      }
      @bottom-right {
        content: "Page " counter(page) " of " counter(pages);
        font-family: ui-monospace, Menlo, Consolas, monospace;
        font-size: 6.5pt;
        color: #64748b;
        border-top: 0.4pt solid #cbd5e1;
        padding-top: 3pt;
      }
    }

    @media print {
      html, body {
        background: #ffffff !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .no-print {
        display: none !important;
      }
      .sheet {
        width: auto;
        min-height: 0;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
      .section {
        margin-bottom: 10px;
      }
      .diagram-frame svg {
        max-height: 112mm;
      }
    }

    @media screen and (max-width: 820px) {
      .sheet {
        width: 100%;
        padding: 14px;
      }
      .meta-grid,
      .kpi-grid,
      .two-col-grid,
      .sig-grid,
      .codes-ref-grid {
        grid-template-columns: 1fr 1fr;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div class="toolbar-info"><strong>${safeProjectCode}</strong> &middot; ${safeTitle} &middot; A4 Print-Ready Calculation Sheet</div>
    <button type="button" class="toolbar-btn" onclick="window.print()">Print / Save PDF</button>
  </div>

  <main class="sheet">
    <header class="report-header">
      <div class="header-top">
        <div class="header-title-group">
          <div class="doc-kicker">
            <span class="module-chip">${safeModuleType}</span>
            <span class="kicker-label">Foundation Engineering Calculation Sheet</span>
          </div>
          <h1>${safeTitle}</h1>
        </div>
        <div class="header-status">
          <span class="status-caption">Design Verdict</span>
          <span class="badge ${overall.badgeClass}">${overall.label}</span>
        </div>
      </div>

      <div class="meta-grid">
        <div class="meta-item">
          <div class="meta-label">Project Code</div>
          <div class="meta-value mono">${safeProjectCode}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Module</div>
          <div class="meta-value">${safeModuleType}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Prepared By</div>
          <div class="meta-value">${safePreparedBy}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Date</div>
          <div class="meta-value mono">${safeDateStr}</div>
        </div>
      </div>

      <div class="codes-bar">
        <span class="codes-label">Codes Applied:</span>
        ${codesBadgesHtml}
      </div>
    </header>

    ${kpiSectionHtml}
    ${geometryInputsHtml}
    ${diagramSectionHtml}
    ${checksSectionHtml}
    ${bbsSectionHtml}
    ${boqSectionHtml}
    ${notesSectionHtml}

    <section class="signature-section">
      <div class="sig-grid">
        <div class="sig-box">
          <div class="sig-role">Prepared By</div>
          <div class="sig-line">
            ${safePreparedBy}
            <div class="sig-sub">Design Engineer &middot; Date: ${safeDateStr}</div>
          </div>
        </div>
        <div class="sig-box">
          <div class="sig-role">Checked By</div>
          <div class="sig-line">
            &nbsp;
            <div class="sig-sub">Senior Structural Engineer &middot; Signature / Date</div>
          </div>
        </div>
        <div class="sig-box">
          <div class="sig-role">Approved By</div>
          <div class="sig-line">
            &nbsp;
            <div class="sig-sub">Principal / Checker &middot; Seal, License No. &amp; Date</div>
          </div>
        </div>
      </div>
    </section>

    <footer class="codes-footer">
      <div class="codes-footer-title">Reference Indian Standards &amp; Handbooks</div>
      <div class="codes-ref-grid">
        ${IS_REFERENCE_NOTES.map(
          (ref) => `<div class="codes-ref-item"><strong>${escapeHtml(ref.code)}</strong>: ${escapeHtml(ref.scope)}</div>`
        ).join('')}
      </div>
      <div class="doc-footnote">
        <span>Verify geotechnical parameters, groundwater table, seismic zone factors, and detailing prior to construction issue.</span>
        <span class="mono">${safeProjectCode} &middot; ${safeDateStr}</span>
      </div>
    </footer>
  </main>
</body>
</html>`;
}

/**
 * Triggers a browser download of the self-contained HTML calculation sheet.
 */
export function downloadFoundationReportHtml(data: FoundationCalcSheetInput, filename?: string): void {
  const html = buildFoundationCalcReportHtml(data);
  const safeName = ensureExtension(filename ?? defaultReportFilename(data), '.html');
  triggerBrowserDownload(html, 'text/html;charset=utf-8', safeName);
}

/**
 * Opens an A4 print preview window for the calculation sheet and invokes print().
 * Falls back cleanly to downloading the `.html` file if popups are blocked or restricted.
 */
export function openPrintableFoundationReport(data: FoundationCalcSheetInput): void {
  if (typeof window === 'undefined') return;
  const html = buildFoundationCalcReportHtml(data);

  let printWin: Window | null = null;
  try {
    printWin = window.open('', '_blank', 'width=1024,height=840');
  } catch {
    printWin = null;
  }

  if (!printWin) {
    downloadFoundationReportHtml(data);
    return;
  }

  try {
    try {
      printWin.opener = null;
    } catch {
      // Ignore readonly opener in sandboxed frames
    }
    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    printWin.focus();
    window.setTimeout(() => {
      try {
        printWin?.print();
      } catch {
        // Preview remains open with its manual Print / Save PDF button
      }
    }, 250);
  } catch {
    try {
      printWin.close();
    } catch {
      // Ignore close failure
    }
    downloadFoundationReportHtml(data);
  }
}

/**
 * Builds an IS 2502 Bar Bending Schedule CSV (including diameter-wise steel weight summary),
 * triggers a browser `.csv` download when running in a browser context, and returns the CSV string.
 */
export function exportFoundationBbsCsv(bbsRows: FoundationBbsRow[], filename?: string): string {
  const rows = Array.isArray(bbsRows) ? bbsRows : [];
  const lines: string[] = [];

  lines.push(
    [
      'Mark',
      'Member',
      'IS 2502 Shape Code',
      'Dia (mm)',
      'Spacing / Count',
      'Cut Length (m)',
      'Total Count',
      'Total Length (m)',
      'Unit Weight (kg/m)',
      'Total Weight (kg)',
      'Bending Formula',
    ]
      .map((h) => escapeCsvCell(h, false))
      .join(',')
  );

  let totalCount = 0;
  let totalLengthM = 0;
  let totalWeightKg = 0;

  for (const row of rows) {
    const count = safeFinite(row.totalCount, 0);
    const lengthM = safeFinite(row.totalLengthM, 0);
    const weightKg = safeFinite(row.totalWeightKg, 0);
    totalCount += count;
    totalLengthM += lengthM;
    totalWeightKg += weightKg;

    lines.push(
      [
        escapeCsvCell(row.mark, true),
        escapeCsvCell(row.member, true),
        escapeCsvCell(row.shapeCode, true),
        escapeCsvCell(Math.round(safeFinite(row.diaMm, 0)), false),
        escapeCsvCell(row.spacingOrCount, true),
        escapeCsvCell(safeFinite(row.cutLengthM, 0).toFixed(3), false),
        escapeCsvCell(Math.round(count), false),
        escapeCsvCell(lengthM.toFixed(3), false),
        escapeCsvCell(safeFinite(row.unitWtKgM, 0).toFixed(3), false),
        escapeCsvCell(weightKg.toFixed(2), false),
        escapeCsvCell(row.formula ?? '', true),
      ].join(',')
    );
  }

  lines.push(
    [
      'TOTAL',
      '',
      '',
      '',
      '',
      '',
      Math.round(totalCount),
      totalLengthM.toFixed(3),
      '',
      totalWeightKg.toFixed(2),
      '',
    ].join(',')
  );

  const diaSummary = computeSteelByDiameter(rows);
  if (diaSummary.length > 0) {
    const sumDiaCount = diaSummary.reduce((acc, s) => acc + s.totalCount, 0);
    const sumDiaLen = diaSummary.reduce((acc, s) => acc + s.totalLengthM, 0);
    const sumDiaWtKg = diaSummary.reduce((acc, s) => acc + s.totalWeightKg, 0);
    lines.push('');
    lines.push('Summary by Diameter (IS 2502 / SP 34)');
    lines.push('Diameter (mm),Total Bars,Total Length (m),Total Weight (kg),Weight (MT),Share (%)');
    for (const s of diaSummary) {
      lines.push(
        [
          Math.round(s.diaMm),
          Math.round(s.totalCount),
          s.totalLengthM.toFixed(3),
          s.totalWeightKg.toFixed(2),
          s.weightTonnes.toFixed(3),
          s.sharePct.toFixed(1),
        ].join(',')
      );
    }
    lines.push(
      [
        'GRAND TOTAL',
        Math.round(sumDiaCount),
        sumDiaLen.toFixed(3),
        sumDiaWtKg.toFixed(2),
        (sumDiaWtKg / 1000).toFixed(3),
        sumDiaWtKg > 0 ? '100.0' : '0.0',
      ].join(',')
    );
  }

  const csv = lines.join('\r\n');
  if (typeof document !== 'undefined') {
    const safeName = ensureExtension(filename ?? 'foundation-bbs-is2502.csv', '.csv');
    triggerBrowserDownload(`\uFEFF${csv}`, 'text/csv;charset=utf-8', safeName);
  }
  return csv;
}
