'use strict';

/* ---------------------------------------------------------------- helpers */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const on = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn); };

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* Tabs + URL hash deep-linking */
function activateTab(id) {
  const valid = $$('.tab').some((b) => b.dataset.tab === id);
  if (!valid) return;
  $$('.tab').forEach((b) => {
    const on = b.dataset.tab === id;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + id));
}

$$('button.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.tab;
    activateTab(id);
    if (history.replaceState) history.replaceState(null, '', '#' + id);
  });
});

if (location.hash && $('button.tab')) activateTab(location.hash.replace(/^#/, ''));

/* ---------------------------------------------------------------- RFC-4180 CSV parser/writer */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\r' && src[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
      else if (ch === '\n' || ch === '\r') { row.push(field); rows.push(row); row = []; field = ''; }
      else field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

function toCsv(rows) {
  return rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
}

function isValidGtin(code) {
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(code)) return false;
  const d = code.split('').map(Number);
  const check = d.pop();
  let sum = 0;
  d.reverse().forEach((n, idx) => { sum += n * (idx % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10 === check;
}

/* ---------------------------------------------------------------- TOOL 1: SHOPIFY CSV */

const SAMPLE_CSV = `Handle,Title,Body (HTML),Vendor,Status,Option1 Name,Option1 Value,Variant SKU,Variant Grams,Variant Price,Variant Compare At Price,Variant Barcode,Variant Inventory Qty,Image Src
espresso-grinder-kopie,"  Espresso Grinder  Pro ","<p style=""font-family: Calibri; mso-spacerun:yes"">Fast burr grinder</p>",Demo Coffee,active,Color,Black,SKU-001,0,249.00,199.00,5.41E+12,12,https://example.com/grinder.jpg
espresso-grinder-kopie,,,,,Color,Silver,SKU-001,0,249.00,249.00,5412345678901,5,
ceramic-dripper,Ceramic Pour-Over Dripper,,Demo Coffee,active,,Default Title,SKU-002,350,0.00,,,8,`;

let cleanedCsvText = '';
let auditedShopifyInput = null;
let shopifyFileLoading = false;
let shopifyFileGeneration = 0;

function invalidateShopifyExport() {
  cleanedCsvText = '';
  auditedShopifyInput = null;
  $('#csv-download').disabled = true;
}

on('#csv-input', 'input', invalidateShopifyExport);

on('#csv-file', 'change', (e) => {
  invalidateShopifyExport();
  const generation = ++shopifyFileGeneration;
  shopifyFileLoading = false;
  const f = e.target.files?.[0];
  if (!f) return;
  shopifyFileLoading = true;
  const reader = new FileReader();
  reader.onload = () => {
    if (generation !== shopifyFileGeneration) return;
    shopifyFileLoading = false;
    invalidateShopifyExport();
    $('#csv-input').value = String(reader.result || '');
    $('#csv-status').textContent = `Loaded ${f.name} (${(f.size / 1024).toFixed(1)} KB)`;
  };
  reader.onerror = reader.onabort = () => {
    if (generation !== shopifyFileGeneration) return;
    shopifyFileLoading = false;
    invalidateShopifyExport();
    $('#csv-status').textContent = 'File could not be read. Re-select the CSV and re-audit.';
  };
  reader.readAsText(f, 'utf-8');
});

on('#csv-sample', 'click', () => {
  $('#csv-input').value = SAMPLE_CSV;
  $('#csv-status').textContent = 'Loaded sample broken Shopify CSV (3 rows, multiple common defects).';
  runShopifyAudit();
});

// Drops only font-family and mso-* from style="..." or style='...', and keeps everything else in it.
function dropPastedFonts(html) {
  return html.replace(/\sstyle=(["'])(.*?)\1/gis, (whole, quote, css) => {
    const parts = css.replace(/&(#?\w+);/g, '&$1\u0001').split(';').map((p) => p.trim()).filter(Boolean);
    const keep = parts.filter((p) => !/^(font-family|mso-[\w-]*)\s*:/i.test(p));
    if (keep.length === parts.length) return whole;
    return keep.length ? ` style=${quote}${keep.join('; ').replace(/\u0001/g, ';')}${quote}` : '';
  });
}

function runShopifyAudit() {
  invalidateShopifyExport();
  if (shopifyFileLoading) {
    $('#csv-status').textContent = 'Wait for the selected CSV to finish loading, then re-audit.';
    return;
  }
  const inputSnapshot = $('#csv-input').value;
  const raw = inputSnapshot.trim();
  const out = $('#csv-results');
  if (!raw) {
    $('#csv-status').textContent = 'Please paste or upload a Shopify CSV first.';
    return;
  }
  const rows = parseCsv(raw);
  if (rows.length < 2) {
    $('#csv-status').textContent = 'CSV needs a header row and at least 1 data row.';
    return;
  }

  const header = rows[0].map((h) => h.trim());
  const col = (...names) => {
    for (const n of names) {
      const idx = header.findIndex((h) => h.toLowerCase() === n.toLowerCase());
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const cHandle = col('URL handle', 'Handle');
  const cTitle = col('Title');
  const cBody = col('Description', 'Body (HTML)', 'Body HTML');
  const cSku = col('SKU', 'Variant SKU');
  const cBarcode = col('Barcodes', 'Barcode', 'Variant Barcode');
  const cPrice = col('Price', 'Variant Price');
  const cCompare = col('Compare-at price', 'Variant Compare At Price');
  const cGrams = col('Weight value (grams)', 'Variant Grams');
  const cImg = col('Product image URL', 'Image Src');
  const cOpt1N = col('Option1 name', 'Option1 Name');
  const cOpt1V = col('Option1 value', 'Option1 Value');
  const cInv = col('Inventory quantity', 'Variant Inventory Qty');
  const cShip = col('Requires shipping', 'Variant Requires Shipping');
  const cOpt2V = col('Option2 value', 'Option2 Value');
  const cOpt3V = col('Option3 value', 'Option3 Value');

  if (cHandle < 0) {
    $('#csv-status').textContent = 'Missing required Shopify column "Handle" or "URL handle".';
    return;
  }

  const issues = [];
  const seenSkus = new Map();
  const copyRe = /(^|[-\s(])(kopie|copy|copie|copia)([-\s)\d]|$)/i;
  const fontRe = /mso-|class="?Mso|<o:p|<font\b|font-family/i;
  let safeFixes = 0;
  let priceBlocked = cPrice < 0;
  if (priceBlocked) {
    issues.push({ row: 1, handle: '', severity: 'bad', type: 'Missing price column', detail: 'Price / Variant Price must be present before export.' });
  }

  // Build safely cleaned rows (drop inventory qty column so stale counts never overwrite live stock)
  const keepCols = header.map((_, idx) => idx !== cInv);
  const cleanedRows = [header.filter((_, idx) => keepCols[idx])];
  const productsSeen = new Set();

  for (let r = 1; r < rows.length; r++) {
    const line = rows[r].slice();
    while (line.length < header.length) line.push('');
    const handle = (line[cHandle] || '').trim();
    const isFirstRow = handle && !productsSeen.has(handle);
    if (handle) productsSeen.add(handle);

    const rowNum = r + 1;
    const title = cTitle >= 0 ? line[cTitle] : '';
    const body = cBody >= 0 ? line[cBody] : '';
    const sku = cSku >= 0 ? line[cSku].trim() : '';
    const barcode = cBarcode >= 0 ? line[cBarcode].trim() : '';
    const price = cPrice >= 0 ? parseFloat(line[cPrice]) : NaN;
    const compare = cCompare >= 0 && line[cCompare].trim() !== '' ? parseFloat(line[cCompare]) : NaN;
    const grams = cGrams >= 0 ? parseFloat(line[cGrams]) : NaN;
    const img = cImg >= 0 ? line[cImg].trim() : '';
    const opt1N = cOpt1N >= 0 ? line[cOpt1N].trim() : '';
    const opt1V = cOpt1V >= 0 ? line[cOpt1V].trim() : '';

    // Shopify exports every extra photo on a row of its own, with only the handle and the image filled in. That is not a variant.
    const filled = (c) => c >= 0 && (line[c] || '').trim() !== '';
    const isVariantRow = isFirstRow || [cSku, cBarcode, cPrice, cOpt1V, cOpt2V, cOpt3V, cGrams].some(filled);
    const needsShipping = !(cShip >= 0 && /^false$/i.test((line[cShip] || '').trim()));

    if (isFirstRow && copyRe.test(handle)) {
      issues.push({ row: rowNum, handle, severity: 'warn', type: 'Copy handle', detail: `Handle "${handle}" contains copy/kopie artifact (needs redirect before changing).` });
    }
    if (isFirstRow && /\s{2,}|^\s|\s$/.test(title)) {
      issues.push({ row: rowNum, handle, severity: 'warn', type: 'Extra spaces in title (auto-fixed)', detail: `Trimmed double/leading/trailing spaces in "${title}".` });
      line[cTitle] = title.replace(/\s+/g, ' ').trim();
      safeFixes++;
    }
    if (isFirstRow && cBody >= 0 && !body.replace(/<[^>]+>/g, '').trim()) {
      issues.push({ row: rowNum, handle, severity: 'bad', type: 'Missing description', detail: 'Empty product description hurts conversion & SEO.' });
    }
    if (isFirstRow && fontRe.test(body)) {
      const tidy = dropPastedFonts(body);
      if (tidy !== body) {
        issues.push({ row: rowNum, handle, severity: 'warn', type: 'Pasted Word/font CSS (auto-fixed)', detail: 'Removed font-family and mso-* styling. Colours, sizes and other styling stay as they are.' });
        line[cBody] = tidy;
        safeFixes++;
      } else {
        issues.push({ row: rowNum, handle, severity: 'warn', type: 'Pasted Word/font code', detail: 'The description contains code pasted from Word or an old editor. Left as it is.' });
      }
    }
    if (isFirstRow && cImg >= 0 && !img) {
      issues.push({ row: rowNum, handle, severity: 'bad', type: 'Missing image', detail: 'Product row has no Image Src URL.' });
    }
    if (cOpt1V >= 0 && opt1V && cOpt1N >= 0 && !opt1N && isFirstRow) {
      issues.push({ row: rowNum, handle, severity: 'bad', type: 'Missing Option1 Name', detail: `Option1 Value "${opt1V}" set without Option1 Name (causes Shopify import error).` });
    }
    if (isVariantRow && cPrice >= 0 && (!Number.isFinite(price) || price <= 0)) {
      priceBlocked = true;
      issues.push({ row: rowNum, handle, severity: 'bad', type: 'Zero/missing price', detail: `Variant price is "${line[cPrice] || '(empty)'}".` });
    }
    if (Number.isFinite(compare) && Number.isFinite(price) && compare <= price) {
      issues.push({ row: rowNum, handle, severity: 'warn', type: 'Broken compare-at price (auto-fixed)', detail: `Compare-at (${compare}) <= price (${price}); cleared compare-at in cleaned CSV.` });
      line[cCompare] = '';
      safeFixes++;
    }
    if (isVariantRow && needsShipping && cGrams >= 0 && (!Number.isFinite(grams) || grams <= 0)) {
      issues.push({ row: rowNum, handle, severity: 'warn', type: 'Missing weight (0g)', detail: 'Weight is 0g — weight-based shipping rates may miscalculate.' });
    }
    if (sku) {
      const k = sku.toLowerCase();
      if (seenSkus.has(k)) {
        issues.push({ row: rowNum, handle, severity: 'bad', type: 'Duplicate SKU', detail: `SKU "${sku}" already appeared on row ${seenSkus.get(k)}.` });
      } else {
        seenSkus.set(k, rowNum);
      }
    }
    if (barcode) {
      if (/^\d+[.,]\d+e\+\d+$/i.test(barcode)) {
        issues.push({ row: rowNum, handle, severity: 'bad', type: 'Excel damaged barcode', detail: `Scientific notation "${barcode}" — Excel corrupted this barcode.` });
      } else if (/^\d{12,14}$/.test(barcode) && !isValidGtin(barcode)) {
        issues.push({ row: rowNum, handle, severity: 'bad', type: 'Invalid EAN/GTIN check digit', detail: `Barcode "${barcode}" fails GTIN checksum (Google Shopping rejects it).` });
      }
    }

    cleanedRows.push(line.filter((_, idx) => keepCols[idx]));
  }

  if (cInv >= 0) safeFixes++;
  // Do not export a partial product group or advertise an unresolved variant price as safely cleaned.
  // Leave the entire source CSV and diagnostic rows intact; re-audit after the missing price is corrected.
  if (!priceBlocked) {
    cleanedCsvText = toCsv(cleanedRows);
    auditedShopifyInput = inputSnapshot;
    $('#csv-download').disabled = false;
  }

  const bad = new Set(issues.filter((i) => i.severity === 'bad').map((i) => i.handle));
  const warn = new Set(issues.filter((i) => i.severity !== 'bad' && !bad.has(i.handle)).map((i) => i.handle));
  const score = Math.max(0, Math.round(100 - (100 * (bad.size + warn.size / 2)) / Math.max(1, productsSeen.size)));
  const scoreCls = score >= 85 ? 'ok' : score >= 60 ? 'warn' : 'bad';

  out.classList.remove('hidden');
  out.innerHTML = `
    <div class="kpi-row">
      <div class="kpi ${scoreCls}" title="Based on how many of your products have at least one issue"><span>Catalog Score</span><b>${score} / 100</b></div>
      <div class="kpi"><span>Rows / Products</span><b>${rows.length - 1} / ${productsSeen.size}</b></div>
      <div class="kpi ${issues.length ? 'bad' : 'ok'}"><span>Issues Found</span><b>${issues.length}</b></div>
      <div class="kpi ok"><span>Safe Auto-Fixes Applied</span><b>${safeFixes}${cInv >= 0 ? ' (+stock guard)' : ''}</b></div>
    </div>
    ${issues.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Row</th><th>Handle</th><th>Issue</th><th>Detail</th></tr></thead>
        <tbody>${issues.slice(0, 120).map((i) => `
          <tr>
            <td>${i.row}</td>
            <td><code>${esc(i.handle)}</code></td>
            <td><span class="pill ${i.severity}">${esc(i.type)}</span></td>
            <td>${esc(i.detail)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
    ` : '<p class="muted">Zero defects detected in this CSV.</p>'}
  `;
  $('#csv-status').textContent = `Audited ${rows.length - 1} rows (${issues.length} issues found).` +
    (priceBlocked ? (cPrice < 0
      ? ' Download blocked: the Price / Variant Price column is missing. Add the column and re-audit.'
      : ' Download blocked: correct every zero/missing variant price and re-audit. All source rows are retained.') : '');
}

on('#csv-run', 'click', runShopifyAudit);
on('#csv-download', 'click', () => {
  if (cleanedCsvText && !shopifyFileLoading && auditedShopifyInput === $('#csv-input').value) {
    downloadFile('shopify-safely-cleaned.csv', cleanedCsvText, 'text/csv;charset=utf-8');
  } else {
    invalidateShopifyExport();
  }
});

/* ---------------------------------------------------------------- TOOL 2: PEPPOL UBL XML */

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>INV-2026-0042</cbc:ID>
  <cbc:IssueDate>2026-12-25</cbc:IssueDate>
  <cbc:DueDate>2027-01-24</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cbc:EndpointID schemeID="0208">1999999943</cbc:EndpointID>
      <cac:PartyName><cbc:Name>Demo Supplier BV</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme><cbc:CompanyID>BE1999999943</cbc:CompanyID></cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cbc:EndpointID schemeID="0208">1999999844</cbc:EndpointID>
      <cac:PartyName><cbc:Name>Demo Customer NV</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme><cbc:CompanyID>BE1999999844</cbc:CompanyID></cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>
    <cac:PayeeFinancialAccount><cbc:ID>BE68539007547034</cbc:ID></cac:PayeeFinancialAccount>
  </cac:PaymentMeans>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">0.00</cbc:TaxAmount>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">79.00</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">79.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">79.00</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">79.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">79.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Shopify Product Catalog Audit &amp; Cleanup</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">79.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`;

on('#xml-file', 'change', (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    $('#xml-input').value = String(reader.result || '');
    $('#xml-status').textContent = `Loaded ${f.name}`;
  };
  reader.readAsText(f, 'utf-8');
});

on('#xml-sample', 'click', () => {
  $('#xml-input').value = SAMPLE_XML;
  $('#xml-status').textContent = 'Loaded sample Belgian Peppol BIS 3.0 UBL invoice.';
  runPeppolValidation();
});

function getTagText(parent, localName) {
  if (!parent) return '';
  const all = parent.getElementsByTagName('*');
  for (const el of all) {
    if (el.localName === localName) return (el.textContent || '').trim();
  }
  return '';
}

function getTagEl(parent, localName) {
  if (!parent) return null;
  const all = parent.getElementsByTagName('*');
  for (const el of all) {
    if (el.localName === localName) return el;
  }
  return null;
}

function runPeppolValidation() {
  const raw = $('#xml-input').value.trim();
  const out = $('#xml-results');
  if (!raw) {
    $('#xml-status').textContent = 'Please paste or upload a UBL XML file first.';
    return;
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(raw, 'application/xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    out.classList.remove('hidden');
    out.innerHTML = `<p class="pill bad">XML Syntax Error</p><pre class="prebox">${esc(parseErr.textContent)}</pre>`;
    $('#xml-status').textContent = 'Invalid XML syntax.';
    return;
  }

  const root = doc.documentElement;
  const rootName = root.localName;
  const isCredit = rootName === 'CreditNote';
  const customization = getTagText(root, 'CustomizationID');
  const profile = getTagText(root, 'ProfileID');
  const invId = getTagText(root, 'ID');
  const issueDate = getTagText(root, 'IssueDate');
  const dueDate = getTagText(root, 'DueDate');
  const typeCode = getTagText(root, isCredit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode');
  const currency = getTagText(root, 'DocumentCurrencyCode');

  const supWrap = getTagEl(root, 'AccountingSupplierParty');
  const custWrap = getTagEl(root, 'AccountingCustomerParty');
  const supEpEl = getTagEl(supWrap, 'EndpointID');
  const custEpEl = getTagEl(custWrap, 'EndpointID');
  const supName = getTagText(supWrap, 'Name') || getTagText(supWrap, 'RegistrationName');
  const custName = getTagText(custWrap, 'Name') || getTagText(custWrap, 'RegistrationName');
  const supVat = getTagText(supWrap, 'CompanyID');
  const custVat = getTagText(custWrap, 'CompanyID');
  const iban = getTagText(getTagEl(root, 'PayeeFinancialAccount'), 'ID');

  const mon = getTagEl(root, 'LegalMonetaryTotal');
  const lineExtTotal = parseFloat(getTagText(mon, 'LineExtensionAmount'));
  const taxExcl = parseFloat(getTagText(mon, 'TaxExclusiveAmount'));
  const taxIncl = parseFloat(getTagText(mon, 'TaxInclusiveAmount'));
  const payable = parseFloat(getTagText(mon, 'PayableAmount'));
  const taxAmt = parseFloat(getTagText(getTagEl(root, 'TaxTotal'), 'TaxAmount'));

  const lineTag = isCredit ? 'CreditNoteLine' : 'InvoiceLine';
  const lines = [...root.getElementsByTagName('*')].filter((el) => el.localName === lineTag);
  const sumLines = lines.reduce((acc, el) => acc + (parseFloat(getTagText(el, 'LineExtensionAmount')) || 0), 0);

  const checks = [
    ['UBL Root Element', rootName === 'Invoice' || rootName === 'CreditNote', `Root is <${rootName}> (expected Invoice or CreditNote)`],
    ['Peppol BIS 3.0 CustomizationID', /peppol\.eu:2017:poacc:billing:3\.0/i.test(customization), customization || 'Missing CustomizationID'],
    ['Peppol ProfileID', /peppol\.eu:2017:poacc:billing:01:1\.0/i.test(profile), profile || 'Missing ProfileID'],
    ['Document Number (BT-1)', Boolean(invId), invId || 'Missing ID'],
    ['Issue Date YYYY-MM-DD (BT-2)', /^\d{4}-\d{2}-\d{2}$/.test(issueDate), issueDate || 'Missing/invalid IssueDate'],
    ['Type Code (380 Invoice / 381 CreditNote)', ['380', '381', '384', '389'].includes(typeCode), typeCode || 'Missing InvoiceTypeCode / CreditNoteTypeCode'],
    ['Currency Code (BT-5)', /^[A-Z]{3}$/.test(currency), currency || 'Missing DocumentCurrencyCode'],
    ['Supplier Peppol EndpointID + schemeID', Boolean(supEpEl && supEpEl.getAttribute('schemeID') && supEpEl.textContent.trim()), supEpEl ? `${supEpEl.getAttribute('schemeID') || '(no scheme)'}:${supEpEl.textContent.trim()}` : 'Missing Supplier EndpointID'],
    ['Customer Peppol EndpointID + schemeID', Boolean(custEpEl && custEpEl.getAttribute('schemeID') && custEpEl.textContent.trim()), custEpEl ? `${custEpEl.getAttribute('schemeID') || '(no scheme)'}:${custEpEl.textContent.trim()}` : 'Missing Customer EndpointID'],
    ['Supplier Name & Tax ID', Boolean(supName && supVat), `${supName || 'missing name'} / ${supVat || 'missing VAT'}`],
    ['Customer Name & Tax ID', Boolean(custName && custVat), `${custName || 'missing name'} / ${custVat || 'missing VAT'}`],
    ['At least 1 Invoice/Credit Line', lines.length > 0, `${lines.length} line(s) found`],
    ['Line Sum matches LineExtensionAmount', Number.isFinite(lineExtTotal) && Math.abs(sumLines - lineExtTotal) < 0.02, `Lines sum = ${sumLines.toFixed(2)}, Declared = ${Number.isFinite(lineExtTotal) ? lineExtTotal.toFixed(2) : 'missing'}`],
    ['TaxInclusive = TaxExclusive + TaxAmount', Number.isFinite(taxExcl) && Number.isFinite(taxAmt) && Number.isFinite(taxIncl) && Math.abs((taxExcl + taxAmt) - taxIncl) < 0.02, `${Number.isFinite(taxExcl) ? taxExcl.toFixed(2) : '?'} + ${Number.isFinite(taxAmt) ? taxAmt.toFixed(2) : '?'} vs ${Number.isFinite(taxIncl) ? taxIncl.toFixed(2) : '?'}`],
  ];

  const passed = checks.filter((c) => c[1]).length;
  const failed = checks.length - passed;

  out.classList.remove('hidden');
  out.innerHTML = `
    <div class="kpi-row">
      <div class="kpi ${failed === 0 ? 'ok' : 'bad'}"><span>Basic checks</span><b>${passed} / ${checks.length} PASS</b></div>
      <div class="kpi"><span>Document</span><b>${esc(rootName)} #${esc(invId || '?')}</b></div>
      <div class="kpi"><span>Payable Total</span><b>${esc(currency || 'EUR')} ${Number.isFinite(payable) ? payable.toFixed(2) : '?'}</b></div>
    </div>
    <div class="inv-preview">
      <div>
        <h3>Supplier</h3>
        <p><strong>${esc(supName || '(missing)')}</strong></p>
        <p>VAT: <code>${esc(supVat || '-')}</code></p>
        <p>Peppol: <code>${esc(supEpEl ? `${supEpEl.getAttribute('schemeID') || '?'}:${supEpEl.textContent.trim()}` : '-')}</code></p>
        <p>IBAN: <code>${esc(iban || '-')}</code></p>
      </div>
      <div>
        <h3>Customer</h3>
        <p><strong>${esc(custName || '(missing)')}</strong></p>
        <p>VAT: <code>${esc(custVat || '-')}</code></p>
        <p>Peppol: <code>${esc(custEpEl ? `${custEpEl.getAttribute('schemeID') || '?'}:${custEpEl.textContent.trim()}` : '-')}</code></p>
        <p>Issue: ${esc(issueDate || '-')} · Due: ${esc(dueDate || '-')}</p>
      </div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Rule</th><th>Status</th><th>Value / Finding</th></tr></thead>
      <tbody>${checks.map(([name, ok, detail]) => `
        <tr>
          <td>${esc(name)}</td>
          <td><span class="pill ${ok ? 'ok' : 'bad'}">${ok ? 'PASS' : 'FAIL'}</span></td>
          <td>${esc(detail)}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>
  `;
  $('#xml-status').textContent = failed === 0 ? 'All 14 basic checks passed. This is not the full official Peppol validation.' : `${failed} issue(s) need attention before sending on Peppol.`;
}

on('#xml-run', 'click', runPeppolValidation);

/* ---------------------------------------------------------------- TOOL 3: BULK EU VAT / KBO / IBAN */

const EU_VAT_REGEX = {
  AT: /^ATU\d{8}$/, BE: /^BE[01]\d{9}$/, BG: /^BG\d{9,10}$/, CY: /^CY\d{8}[A-Z]$/,
  CZ: /^CZ\d{8,10}$/, DE: /^DE\d{9}$/, DK: /^DK\d{8}$/, EE: /^EE\d{9}$/,
  EL: /^EL\d{9}$/, ES: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/, FI: /^FI\d{8}$/, FR: /^FR[A-Z0-9]{2}\d{9}$/,
  HR: /^HR\d{11}$/, HU: /^HU\d{8}$/, IE: /^IE(\d{7}[A-Z]{1,2}|\d[A-Z+*]\d{5}[A-Z])$/,
  IT: /^IT\d{11}$/, LT: /^LT(\d{9}|\d{12})$/, LU: /^LU\d{8}$/, LV: /^LV\d{11}$/,
  MT: /^MT\d{8}$/, NL: /^NL\d{9}B\d{2}$/, PL: /^PL\d{10}$/, PT: /^PT\d{9}$/,
  RO: /^RO\d{2,10}$/, SE: /^SE\d{12}$/, SI: /^SI\d{8}$/, SK: /^SK\d{10}$/,
};

function checkIbanMod97(iban) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const expanded = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (let i = 0; i < expanded.length; i += 7) {
    rem = Number(String(rem) + expanded.slice(i, i + 7)) % 97;
  }
  return rem === 1;
}

let vatCsvOut = '';

on('#vat-sample', 'click', () => {
  $('#vat-input').value = [
    'BE 1999.999.943',
    'BE 1045.563.790',
    'BE 1999.999.999',
    'NL999999999B99',
    'DE999999999',
    'BE68 5390 0754 7034',
    'BE68 5390 0754 7035',
  ].join('\n');
  runVatBatch();
});

function runVatBatch() {
  const lines = $('#vat-input').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 500);
  const out = $('#vat-results');
  if (!lines.length) {
    $('#vat-status').textContent = 'Paste at least one VAT, Belgian KBO, or IBAN number.';
    return;
  }

  const rows = [];
  for (const raw of lines) {
    const clean = raw.toUpperCase().replace(/[\s.\-/]/g, '');
    if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) {
      const ok = checkIbanMod97(clean);
      rows.push({
        input: raw,
        kind: 'IBAN',
        normalized: clean.replace(/(.{4})/g, '$1 ').trim(),
        valid: ok,
        peppolId: '-',
        note: ok ? 'ISO-7064 Mod-97 checksum valid' : 'Invalid IBAN checksum',
      });
      continue;
    }

    let cc = '';
    let num = '';
    if (/^\d{9,10}$/.test(clean)) {
      cc = 'BE';
      num = clean.length === 9 ? '0' + clean : clean;
    } else if (/^([A-Z]{2})([A-Z0-9]{6,14})$/.test(clean)) {
      cc = clean.slice(0, 2);
      num = clean.slice(2);
      if (cc === 'BE' && /^\d{9}$/.test(num)) num = '0' + num;
    }

    const norm = cc && num ? cc + num : clean;
    if (cc === 'BE' && /^\d{10}$/.test(num)) {
      const base = Number(num.slice(0, 8));
      const check = Number(num.slice(8, 10));
      const ok = (97 - (base % 97)) === check;
      rows.push({
        input: raw,
        kind: 'BE VAT / KBO',
        normalized: `BE ${num.slice(0, 4)}.${num.slice(4, 7)}.${num.slice(7)}`,
        valid: ok,
        peppolId: ok ? `0208:${num} | 9925:be${num}` : '-',
        note: ok ? 'Belgian Mod-97 checksum valid' : 'Invalid Belgian Mod-97 check digits',
      });
    } else if (EU_VAT_REGEX[cc]) {
      const ok = EU_VAT_REGEX[cc].test(norm);
      rows.push({
        input: raw,
        kind: `${cc} EU VAT`,
        normalized: norm,
        valid: ok,
        peppolId: ok && cc === 'NL' ? `9944:${norm.toLowerCase()}` : (ok && cc === 'DE' ? `9930:${norm.toLowerCase()}` : '-'),
        note: ok ? `Matches official ${cc} EU VAT format` : `Does not match ${cc} EU VAT syntax`,
      });
    } else {
      rows.push({ input: raw, kind: 'Unknown', normalized: clean, valid: false, peppolId: '-', note: 'Unrecognized EU VAT, KBO, or IBAN format' });
    }
  }

  const validN = rows.filter((r) => r.valid).length;
  vatCsvOut = toCsv([
    ['input', 'kind', 'normalized', 'valid', 'peppol_endpoint', 'note'],
    ...rows.map((r) => [r.input, r.kind, r.normalized, r.valid ? 'TRUE' : 'FALSE', r.peppolId, r.note]),
  ]);
  $('#vat-export').disabled = false;

  out.classList.remove('hidden');
  out.innerHTML = `
    <div class="kpi-row">
      <div class="kpi"><span>Checked</span><b>${rows.length}</b></div>
      <div class="kpi ok"><span>Passed</span><b>${validN}</b></div>
      <div class="kpi ${rows.length - validN ? 'bad' : 'ok'}"><span>Failed</span><b>${rows.length - validN}</b></div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Input</th><th>Type</th><th>Normalized</th><th>Status</th><th>Peppol Endpoint</th><th>Note</th></tr></thead>
      <tbody>${rows.map((r) => `
        <tr>
          <td><code>${esc(r.input)}</code></td>
          <td>${esc(r.kind)}</td>
          <td><code>${esc(r.normalized)}</code></td>
          <td><span class="pill ${r.valid ? 'ok' : 'bad'}">${r.valid ? 'PASSED' : 'FAILED'}</span></td>
          <td><code>${esc(r.peppolId)}</code></td>
          <td>${esc(r.note)}</td>
        </tr>`).join('')}
      </tbody>
    </table></div>
  `;
  $('#vat-status').textContent = `Checked ${rows.length} entries (${validN} passed).`;
}

on('#vat-run', 'click', runVatBatch);
on('#vat-export', 'click', () => {
  if (vatCsvOut) downloadFile('eu-vat-kbo-iban-validated.csv', vatCsvOut, 'text/csv;charset=utf-8');
});

/* ---------------------------------------------------------------- TOOL 4: LLMS.TXT & ROBOTS.TXT */

on('#llms-sample', 'click', () => {
  $('#llms-brand').value = 'NovaBuild Studio';
  $('#llms-url').value = 'https://ixhysp-b1.myshopify.com';
  $('#llms-desc').value = 'Fixed-price Shopify product catalog audits, CSV cleanups, and EU e-commerce automation tools.';
  $('#llms-pages').value = [
    'Shopify Product Check (€79) | https://ixhysp-b1.myshopify.com/products/shopify-product-check | Full audit and clean CSV up to 1,000 rows, no store login needed',
    'Free Public Store Check | https://ixhysp-b1.myshopify.com/pages/free-product-check | Instant free scan of public Shopify product catalogs',
  ].join('\n');
  runLlmsGenerator();
});

function runLlmsGenerator() {
  const brand = ($('#llms-brand').value || 'Your Brand').trim();
  const rawUrl = ($('#llms-url').value || 'https://example.com').trim().replace(/\/+$/, '');
  const desc = ($('#llms-desc').value || 'Concise summary of your products, services, and target customers.').trim();
  const pageLines = $('#llms-pages').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

  const mdLinks = pageLines.map((line) => {
    const parts = line.split('|').map((s) => s.trim());
    const title = parts[0] || 'Page';
    const url = parts[1] || rawUrl;
    const note = parts[2] ? `: ${parts[2]}` : '';
    return `- [${title}](${url})${note}`;
  });

  const llmsTxt = [
    `# ${brand}`,
    '',
    `> ${desc}`,
    '',
    '## Key Pages',
    ...(mdLinks.length ? mdLinks : [`- [Homepage](${rawUrl}): Main overview`]),
    '',
    '## Contact & Metadata',
    `- Canonical URL: ${rawUrl}`,
    `- Updated: ${new Date().toISOString().slice(0, 10)}`,
  ].join('\n');

  const botRules = $$('.bot-chk').map((chk) => {
    const rule = chk.checked ? 'Allow: /' : 'Disallow: /';
    return `User-agent: ${chk.value}\n${rule}`;
  });

  const robotsTxt = [
    '# Standard crawlers',
    'User-agent: *',
    'Allow: /',
    '',
    '# AI Search & LLM Crawlers',
    ...botRules,
    '',
    `Sitemap: ${rawUrl}/sitemap.xml`,
  ].join('\n');

  $('#out-llms').textContent = llmsTxt;
  $('#out-robots').textContent = robotsTxt;
  $('#llms-results').classList.remove('hidden');
}

on('#llms-run', 'click', runLlmsGenerator);
on('#copy-llms', 'click', () => navigator.clipboard?.writeText($('#out-llms').textContent));
on('#copy-robots', 'click', () => navigator.clipboard?.writeText($('#out-robots').textContent));
on('#dl-llms', 'click', () => downloadFile('llms.txt', $('#out-llms').textContent));
on('#dl-robots', 'click', () => downloadFile('robots.txt', $('#out-robots').textContent));

/* ---------------------------------------------------------------- TOOL 5: SPF & DMARC DNS GENERATOR */

on('#dns-sample', 'click', () => {
  $('#dns-domain').value = 'yourcompany.eu';
  $('#dns-rua').value = 'dmarc@yourcompany.eu';
  $('#dns-spf-mode').value = '~all';
  $('#dns-dmarc-policy').value = 'quarantine';
  $('#dns-custom').value = '';
  $$('.spf-chk').forEach((c) => {
    c.checked = ['_spf.google.com', 'shops.shopify.com'].includes(c.value);
  });
  runDnsGenerator();
});

function runDnsGenerator() {
  const domain = ($('#dns-domain').value || 'example.com')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '');
  const rua = ($('#dns-rua').value || '').trim();
  const spfMode = $('#dns-spf-mode').value || '~all';
  const dmarcPolicy = $('#dns-dmarc-policy').value || 'quarantine';

  const includes = [];
  let estLookups = 0;

  $$('.spf-chk').forEach((chk) => {
    if (chk.checked) {
      includes.push(`include:${chk.value}`);
      estLookups += Number(chk.dataset.lookups || 1);
    }
  });

  const customRaw = ($('#dns-custom').value || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  customRaw.forEach((inc) => {
    const clean = inc.replace(/^include:/i, '');
    if (clean && !includes.includes(`include:${clean}`)) {
      includes.push(`include:${clean}`);
      estLookups += 1;
    }
  });

  const spfRecord = `v=spf1 ${includes.join(' ')} ${spfMode}`.replace(/\s+/g, ' ').trim();
  const dmarcParts = ['v=DMARC1', `p=${dmarcPolicy}`, 'adkim=r', 'aspf=r', 'pct=100'];
  if (rua && rua.includes('@')) dmarcParts.push(`rua=mailto:${rua}`);
  const dmarcRecord = dmarcParts.join('; ');

  $('#out-spf').textContent = `Host / Name: @ (or ${domain})\nType: TXT\nValue:\n${spfRecord}`;
  $('#out-dmarc').textContent = `Host / Name: _dmarc.${domain}\nType: TXT\nValue:\n${dmarcRecord}`;
  $('#dns-results').classList.remove('hidden');

  const warn = estLookups > 10
    ? `WARNING: ~${estLookups} estimated DNS lookups (exceeds RFC 7208 max of 10 — remove unused senders!).`
    : `Estimated SPF DNS lookups: ~${estLookups}/10 (within RFC 7208 limit).`;
  $('#dns-status').textContent = warn;
}

on('#dns-run', 'click', runDnsGenerator);
on('#copy-spf', 'click', () => navigator.clipboard?.writeText($('#out-spf').textContent));
on('#copy-dmarc', 'click', () => navigator.clipboard?.writeText($('#out-dmarc').textContent));
on('#dl-dns', 'click', () => {
  const txt = `${$('#out-spf').textContent}\n\n---\n\n${$('#out-dmarc').textContent}\n`;
  downloadFile('spf-dmarc-dns-records.txt', txt);
});
