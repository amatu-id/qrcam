/* What is inside a code: link, product number, Wi-Fi, QRIS, contact… and what can be done with it.
   Pure functions (also run by the tests in node). */
(function (root) {
  'use strict';
  const RETAIL = /^(EAN|UPC|ISBN|DataBar)/i;
  const TLD = /\.(com|id|net|org|io|me|ly|co|app|dev|page|shop|store|info|biz|gg|to|link|site|online|xyz|ai|edu|gov|my|sg|uk|de|jp|cn|tv|cc)$/i;

  // Only http(s) ever becomes a link. A bare address ("www.contoh.com", "contoh.co.id/menu") gets https://.
  function asUrl(raw) {
    let s = String(raw).trim();
    const m = /^(?:url:|urlto:)(.+)$/i.exec(s); if (m) s = m[1].trim();
    if (/\s/.test(s)) return null;
    if (!/^https?:\/\//i.test(s)) {
      if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) || s.includes('@')) return null;
      const host = s.split(/[/?#:]/)[0];
      if (!/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(host)) return null;
      if (!/^www\./i.test(host) && !TLD.test(host)) return null;
      s = 'https://' + s;
    }
    try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname ? u : null; } catch { return null; }
  }

  // "WIFI:T:WPA;S:nama;P:sandi;;" / "MECARD:N:…;TEL:…;;", with \ as the escape character
  function fields(s) {
    const out = {}; let k = '', v = '', key = true;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\\' && i + 1 < s.length) { if (key) k += s[++i]; else v += s[++i]; }
      else if (key && c === ':') key = false;
      else if (c === ';') { if (k && !key) (out[k.toUpperCase()] = out[k.toUpperCase()] || []).push(v); k = v = ''; key = true; }
      else if (key) k += c; else v += c;
    }
    if (k && !key) (out[k.toUpperCase()] = out[k.toUpperCase()] || []).push(v);
    return out;
  }
  const f1 = (o, k) => (o[k] && o[k][0]) || '';

  // EMVCo payment code (QRIS): tag(2) length(2) value…
  function tlv(s) {
    const o = {}; let i = 0;
    while (i + 4 <= s.length) {
      const t = s.slice(i, i + 2), n = +s.slice(i + 2, i + 4);
      if (!/^\d\d$/.test(t) || !/^\d\d$/.test(s.slice(i + 2, i + 4)) || i + 4 + n > s.length) return null;
      o[t] = s.slice(i + 4, i + 4 + n); i += 4 + n;
    }
    return i === s.length ? o : null;
  }
  const vline = (s, k) => { const m = new RegExp('^(?:item\\d+\\.)?' + k + '(?:;[^:\\r\\n]*)?:(.*)$', 'im').exec(s); return m ? m[1].trim().replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ') : ''; };
  const tel = s => String(s).replace(/[^\d+*#]/g, '');

  /* → { kind, name, title, sub, rows: [[label, value]], act: { text, href, out } | null, copy: text, copyName }
     act.out = opens in a new tab */
  function parse(text, fmt) {
    const s = String(text), t = s.trim(), up = t.toUpperCase();
    const r = (kind, name, title, more) => Object.assign({ kind, name, title, sub: '', rows: [], act: null, copy: s, copyName: 'Salin' }, more);

    if (RETAIL.test(fmt || '')) {
      const gtin = /^\(01\)(\d{14})/.exec(t);   // DataBar: the product number is the (01) part
      const digits = t.replace(/\D/g, ''), book = /^97[89]\d{10}$/.test(digits);
      const isbn = /^ISBN/i.test(fmt) || book;
      const q = isbn ? 'ISBN ' + t.replace(/^ISBN[\s:]*/i, '') : gtin ? gtin[1].replace(/^0/, '') : t;
      return r(isbn ? 'book' : 'product', isbn ? 'Buku' : 'Produk', t, { act: { text: isbn ? 'Cari buku' : 'Cari produk', href: 'https://www.google.com/search?q=' + encodeURIComponent(q), out: true }, copyName: 'Salin nomor' });
    }
    const u = asUrl(t);
    if (u) {
      let full = t.replace(/^(url:|urlto:)/i, '');
      return r('link', 'Link', u.hostname.replace(/^www\./, ''), { sub: full, act: { text: 'Buka situs', href: u.href, out: true }, copy: /^https?:/i.test(full) ? full : u.href, copyName: 'Salin link' });
    }
    if (up.startsWith('WIFI:')) {
      const o = fields(t.slice(5)), p = f1(o, 'P'), rows = [['Nama jaringan', f1(o, 'S')]];
      if (p) rows.push(['Kata sandi', p]);
      rows.push(['Keamanan', /nopass/i.test(f1(o, 'T')) || !p ? 'Tanpa kata sandi' : f1(o, 'T') || 'WPA']);
      return r('wifi', 'Wi-Fi', f1(o, 'S') || 'Wi-Fi', { rows, copy: p || f1(o, 'S'), copyName: p ? 'Salin kata sandi' : 'Salin nama' });
    }
    if (/^000201/.test(t)) {
      const o = tlv(t);
      if (o && o['59']) {
        const rows = [['Penerima', o['59']]];
        if (o['60']) rows.push(['Kota', o['60']]);
        if (o['54']) rows.push(['Nominal', (o['53'] === '360' ? 'Rp ' : '') + Number(o['54']).toLocaleString('id-ID')]);
        return r('pay', /ID\.CO\.QRIS/i.test(t) ? 'QRIS' : 'Pembayaran', o['59'], { sub: 'Bayar lewat aplikasi bank atau e-wallet', rows, copyName: 'Salin isi kode' });
      }
    }
    if (up.startsWith('MAILTO:') || up.startsWith('MATMSG:') || /^[^\s@:]+@[^\s@:]+\.[a-z]{2,}$/i.test(t)) {
      let to = t, href;
      if (up.startsWith('MATMSG:')) { const o = fields(t.slice(7)); to = f1(o, 'TO'); href = 'mailto:' + to + '?subject=' + encodeURIComponent(f1(o, 'SUB')) + '&body=' + encodeURIComponent(f1(o, 'BODY')); }
      else if (up.startsWith('MAILTO:')) { href = 'mailto:' + t.slice(7); to = t.slice(7).split('?')[0]; try { to = decodeURIComponent(to); } catch { } }
      else href = 'mailto:' + t;
      return r('mail', 'Email', to, { act: { text: 'Tulis email', href }, copy: to, copyName: 'Salin alamat' });
    }
    if (/^tel:/i.test(t)) return r('phone', 'Telepon', t.slice(4), { act: { text: 'Telepon', href: 'tel:' + tel(t.slice(4)) }, copy: t.slice(4), copyName: 'Salin nomor' });
    if (/^sms(to)?:/i.test(t)) {
      const [, n, b] = /^sms(?:to)?:([^:?]*)(?:[:?](?:body=)?([\s\S]*))?$/i.exec(t) || [, '', ''];
      return r('phone', 'SMS', n, { sub: b || '', act: { text: 'Tulis SMS', href: 'sms:' + tel(n) }, copy: n, copyName: 'Salin nomor' });
    }
    if (/^geo:/i.test(t)) {
      const m = /^geo:(-?[\d.]+),(-?[\d.]+)/i.exec(t);
      if (m) return r('geo', 'Lokasi', m[1] + ', ' + m[2], { act: { text: 'Buka peta', href: 'https://www.google.com/maps/search/?api=1&query=' + m[1] + ',' + m[2], out: true }, copy: m[1] + ',' + m[2], copyName: 'Salin koordinat' });
    }
    if (up.startsWith('BEGIN:VCARD') || up.startsWith('MECARD:')) {
      let n, p, e, org;
      if (up.startsWith('MECARD:')) { const o = fields(t.slice(7)); n = f1(o, 'N').split(',').reverse().join(' ').trim(); p = f1(o, 'TEL'); e = f1(o, 'EMAIL'); org = f1(o, 'ORG'); }
      else { n = vline(t, 'FN') || vline(t, 'N').split(';').filter(Boolean).reverse().join(' '); p = vline(t, 'TEL').replace(/^tel:/i, ''); e = vline(t, 'EMAIL'); org = vline(t, 'ORG').replace(/;+$/, ''); }
      const rows = [['Nama', n], ['Telepon', p], ['Email', e], ['Perusahaan', org]].filter(x => x[1]);
      return r('contact', 'Kontak', n || p || 'Kontak', { rows, act: p ? { text: 'Telepon', href: 'tel:' + tel(p) } : null, copy: rows.map(x => x[0] + ': ' + x[1]).join('\n'), copyName: 'Salin kontak' });
    }
    if (up.includes('BEGIN:VEVENT')) {
      const d = vline(t, 'DTSTART'), m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d))?/.exec(d);
      const rows = [['Acara', vline(t, 'SUMMARY')], ['Mulai', m ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' ' + m[4] + '.' + m[5] : '') : d], ['Tempat', vline(t, 'LOCATION')]].filter(x => x[1]);
      return r('event', 'Acara', rows[0] ? rows[0][1] : 'Acara', { rows, copy: rows.map(x => x[0] + ': ' + x[1]).join('\n') });
    }
    // a link somewhere in a longer text
    const inl = /https?:\/\/[^\s<>"']+/i.exec(t), iu = inl && asUrl(inl[0]);
    if (iu) return r('text', 'Teks', t, { act: { text: 'Buka ' + iu.hostname.replace(/^www\./, ''), href: iu.href, out: true } });
    return /^[\d\s-]+$/.test(t) ? r('number', 'Nomor', t, { copyName: 'Salin nomor' }) : r('text', 'Teks', t);
  }

  // ---------- history: the copies of two devices become one ----------
  // u = last touched, t = last scanned, n = times scanned; removed codes leave a tombstone { id: time }
  const idOf = (text, sym) => sym + '|' + text;
  function mergeDel(a, b, now) {
    const o = Object.assign({}, a);
    for (const k in b) if (!(o[k] >= b[k])) o[k] = b[k];
    for (const k in o) if (o[k] < (now || Date.now()) - 90 * 864e5) delete o[k];
    return o;
  }
  function mergeHist(a, b, del, max) {
    const M = new Map();
    for (const h of [].concat(a || [], b || [])) {
      if (!h || typeof h.x !== 'string') continue;
      const id = idOf(h.x, h.s), y = M.get(id);
      M.set(id, y ? Object.assign({}, y, h, { t: Math.max(y.t, h.t), u: Math.max(y.u, h.u), n: Math.max(y.n, h.n) }) : h);
    }
    return [...M].filter(([id, h]) => !(del[id] >= h.u)).map(e => e[1]).sort((x, y) => y.t - x.t).slice(0, max || 1000);
  }
  const pad = n => String(n).padStart(2, '0');
  function csv(list) {
    // long numbers and leading zeros must survive Excel; text that looks like a formula must stay text
    const q = v => { v = String(v); return '"' + (/^\d{6,}$|^0\d+$/.test(v) ? '="' + v + '"' : /^[=+\-@\t\r]/.test(v) ? "'" + v : v).replace(/"/g, '""') + '"'; };
    return '\ufeff' + [['Waktu', 'Jenis', 'Format', 'Isi', 'Jumlah scan']].concat(list.map(h => {
      const d = new Date(h.t);
      return [d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()), parse(h.x, h.f).name, h.f, h.x, h.n];
    })).map(l => l.map(q).join(',')).join('\r\n');
  }
  const api = { parse, asUrl, idOf, mergeDel, mergeHist, csv };
  if (typeof module !== 'undefined') module.exports = api; else root.QR = api;
})(this);
