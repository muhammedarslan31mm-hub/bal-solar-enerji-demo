/* Bal Solar Enerji: güneş enerjisi hesaplayıcı (17.12.2026).
   Model: ciktilar/hesaplayici-model.md §8. Formül kaydı: ciktilar/hesaplayici-formul.md.
   - hesapla(girdi): saf hesap; DOM'a dokunmaz. Node'dan: require('.../js/hesap.js').hesapla
   - Arayüz yalnız tarayıcıda, section.hesap[data-hesap] bulunursa kurulur.
   - Metinler sayfadaki <script type="application/json" class="hs-metin"> bloğundan gelir (hesaplayici.py).
   Klasik betik olarak yüklenir (type="module" değil): file:// önizlemede de çalışır. */
(function (kok, fabrika) {
  var api = fabrika();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (kok) kok.BalHesap = api;
  if (typeof document !== 'undefined' && document.querySelector) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', api.baslat);
    else api.baslat();
  }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ================= SABİTLER (TEK BLOK) =================
     Tarife: EPDK Kurul Kararı 14461, 4.4.2026'dan beri yürürlükte; 18.12.2026'da hâlâ geçerli.
     Yıllık tüketimi son kaynak (SKTT) limitini aşan abone, tüketiminin tamamına SKTT fiyatı öder.
     SKTT fiyatı her ay piyasaya (PTF + YEKDEM) göre değişir; burada Kasım 2026 değeri var.
     1.1.2027'de yeni tarife gelebilir. Değişirse yalnız bu blok güncellenir; ardından
     ciktilar/hesaplayici-test/test.mjs içindeki bağımsız kopya da güncellenip test çalıştırılır.
     Kaynak ve varsayımların listesi: ciktilar/hesaplayici-formul.md */
  var SABIT = {
    SURUM: 'tarife-2026-04-04+sktt-2026-11',   // forma giden not bu etiketi taşır
    TARIFE_TARIHI: '2026-04-04',
    KONTROL_TARIHI: '2026-12-18',
    // Vergili TL/kWh, AG tek zamanlı. pa = alt kademe, pu = üst kademe, k = 30 günlük kademe sınırı (kWh)
    TARIFE: {
      ev:      { pa: 3.2381, pu: 4.8571, k: 240 },  // mesken: ETV %5 (aktif) + KDV %10
      isletme: { pa: 6.5953, pu: 7.3281, k: 900 },  // ticarethane: ETV %5 + KDV %20
      fabrika: { p: 5.8135 }                        // AG sanayi: ETV %1 (VARSAYIM) + KDV %20
    },
    // SKTT: vergili TL/kWh, tüketimin tamamına. Enerji = (PTF+YEKDEM) × katsayı (mesken 1,05; diğer 1,0938).
    // (PTF+YEKDEM) = 361,3008 / 1,05 = 344,0960 kr (Kasım 2026). Dağıtım bedelleri ulusal tarifeden.
    //   mesken:      (361,3008 × 1,05 + 242,4900) × 1,10 = 684,04 kr
    //   ticarethane: (376,3722 × 1,05 + 247,9368) × 1,20 = 771,75 kr
    //   sanayi AG:   (376,3722 × 1,01 + 182,9503) × 1,20 = 675,70 kr  (ETV %1 VARSAYIM)
    SKTT: { ev: 6.8404, isletme: 7.7175, fabrika: 6.7570 },
    SKTT_LIMIT_YIL: { ev: 3000, isletme: 15000, fabrika: 15000 },  // kWh/yıl; mesken 2027 limiti (2026: 4.000)
    P_FAZLA: { ev: 1.8958, isletme: 2.8731, fabrika: 2.9853 },   // fazla enerji, TL/kWh
    Y: { TAS: 1250, ALT: 1150, UST: 1300 },                        // kWh/kWp/yıl (PVGIS v5.3, 17.12.2026)
    AYLIK: [59, 69, 97, 120, 136, 145, 164, 156, 124, 97, 77, 58],  // kWh/kWp, 20° güney; toplam 1302
    H: { ev: 0.90, isletme: 0.70, fabrika: 0.70 },                 // hedef üretim / tüketim
    A: { ALT: 0.60, UST: 0.80 },                                   // öz tüketim (işletme, fabrika)
    W_PANEL: 590,                                                  // Wp
    ALAN: { EGIMLI: 6, DUZ: 9 },                                   // m²/kWp
    KWP_MIN: 2.0,
    BUYUK_KWP: 50,                                                 // bu güçten büyükse "alan ve bağlantı izni incelenir" notu
    ESIK_KWH: { ev: Infinity, isletme: Infinity, fabrika: Infinity }, // özel hesap ekranı kapalı (Muhammed 18.12: her faturada sonuç gösterilsin)
    EV_AY: 160,                                                    // planlanan elektrikli araç, kWh/ay
    D: { yok: 0, ara: 0.25, sik: 0.50 },                           // akü payı (kesinti cevabına göre)
    MODUL: 5.12, MODUL_KUL: 4.6,                                   // akü modülü, kWh
    MAX_MODUL: { ev: 3, isletme: 4, fabrika: 4 },                  // fabrika = işletme (VARSAYIM)
    SARJ_KW: { ev: [7.4], isletme: [11, 22], fabrika: [11, 22] }, // AC şarj ünitesi (VARSAYIM)
    ALT_PAY: 0.85, TAVAN_ORAN: 0.90
  };
  /* ================= SABİTLER SONU ================= */

  var KULLANIM = ['ev', 'isletme', 'fabrika'];
  var KESINTI = ['yok', 'ara', 'sik'];
  var ARAC = ['yok', 'var', 'plan'];
  var EPS = 1e-9;

  function taban50(x) { return Math.floor(x / 50 + EPS) * 50; }
  function tavan50(x) { return Math.ceil(x / 50 - EPS) * 50; }

  /* "1.600", "1600", "1.600,50", "1,600" (EN), "2 500 TL" → sayı. Okunamazsa NaN. */
  function sayiOku(s, dil) {
    if (typeof s === 'number') return s;
    if (typeof s !== 'string') return NaN;
    var t = s.replace(/[\s  ]|TL|TRY|₺/gi, '');
    if (!t) return NaN;
    if (!/^-?[\d.,]+$/.test(t)) return NaN;
    var nokta = dil === 'en' || dil === 'ar';   // Arapça sayfa: Batı rakamı, İngilizce biçim (1,600.50)
    var bin = nokta ? ',' : '.', ond = nokta ? '.' : ',';
    // Tek tür ayraç ve ardından tam 3 hane: binlik ayracıdır (fatura tutarında 3 ondalık olmaz)
    if (/^-?\d{1,3}([.,]\d{3})+$/.test(t) && !(t.indexOf('.') > -1 && t.indexOf(',') > -1)) t = t.replace(/[.,]/g, '');
    else t = t.split(bin).join('').replace(ond, '.');
    if (!/^-?\d+(\.\d+)?$/.test(t)) return NaN;
    return Number(t);
  }

  function faturaDuz(k, c) {        // düzenlemeye tabi (kademeli) tarife: aylık kWh → vergili TL
    var t = SABIT.TARIFE[k];
    if (k === 'fabrika') return c * t.p;
    return Math.min(c, t.k) * t.pa + Math.max(c - t.k, 0) * t.pu;
  }
  function fatura(k, c, sktt) {     // F(c); SKTT abonesi tüketimin tamamına SKTT fiyatı öder
    return sktt ? c * SABIT.SKTT[k] : faturaDuz(k, c);
  }
  function tuketimDuz(k, B) {       // tersine formül (kademeli tarife): TL → aylık kWh
    var t = SABIT.TARIFE[k];
    if (k === 'fabrika') return B / t.p;
    var fk = t.k * t.pa;
    return B <= fk ? B / t.pa : t.k + (B - fk) / t.pu;
  }
  function tuketimBilgi(k, B) {     // { c: aylık kWh, sktt: SKTT abonesi mi }
    var cD = tuketimDuz(k, B), L = SABIT.SKTT_LIMIT_YIL[k] / 12;
    if (cD <= L + EPS) return { c: cD, sktt: false };
    // Kademeli tarifeyle limit aşılıyorsa abone SKTT'dedir. İki tarife arasındaki boşlukta limit değeri alınır (ihtiyatlı).
    return { c: Math.max(B / SABIT.SKTT[k], L), sktt: true };
  }
  function tuketim(k, B) { return tuketimBilgi(k, B).c; }

  /* girdi: { kullanim: 'ev'|'isletme'|'fabrika', fatura: sayı ya da metin, kesinti: 'yok'|'ara'|'sik',
              arac: 'yok'|'var'|'plan', ustu: true ise "en yüksek dilimin üzeri" (doğrudan ÖZEL HESAP), dil } */
  function hesapla(girdi) {
    var g = girdi || {};
    var k = g.kullanim, kes = g.kesinti == null ? 'yok' : g.kesinti, arac = g.arac == null ? 'yok' : g.arac;
    var r = { ekran: 'hata', hata: null, kullanim: k, kesinti: kes, arac: arac, sabitSurumu: SABIT.SURUM };
    if (KULLANIM.indexOf(k) < 0) { r.hata = 'kullanim'; return r; }
    if (KESINTI.indexOf(kes) < 0) { r.hata = 'kesinti'; return r; }
    if (ARAC.indexOf(arac) < 0) { r.hata = 'arac'; return r; }
    if (g.ustu === true && k !== 'ev') { r.ekran = 'ozel'; r.ustu = true; return r; }
    var B = sayiOku(g.fatura, g.dil);
    if (typeof B !== 'number' || !isFinite(B) || B <= 0) { r.hata = 'fatura'; return r; }   // formül 0
    r.fatura = B;

    var tb = tuketimBilgi(k, B), c0 = tb.c, sktt = tb.sktt;        // 1
    r.sktt = sktt;
    var c = c0 + (arac === 'plan' ? SABIT.EV_AY : 0), cYil = 12 * c; // 2
    r.c0 = c0; r.c = c; r.cYil = cYil;
    if (c > SABIT.ESIK_KWH[k]) { r.ekran = 'ozel'; return r; }    // 3

    var kwpHam = cYil * SABIT.H[k] / SABIT.Y.TAS;                  // 4
    r.kwpHam = kwpHam;
    if (kwpHam < SABIT.KWP_MIN) { r.ekran = 'kucuk'; return r; }

    var W = SABIT.W_PANEL;                                         // 5 (Wp tam sayı: kayan nokta hatası yok)
    var n = Math.floor(kwpHam * 1000 / W + 0.5 + EPS);             // güç tavanı yok
    var wp = n * W, kwp = wp / 1000, tavan = kwp > SABIT.BUYUK_KWP;  // tavan = "büyük sistem" notu
    r.panel = n; r.kwp = kwp; r.tavan = tavan;
    r.alan = [Math.round(wp * SABIT.ALAN.EGIMLI / 1000), Math.round(wp * SABIT.ALAN.DUZ / 1000)];   // 6
    r.uretim = {                                                   // 7 (yuvarlanmaz; ekranda 100'e yuvarlanır)
      alt: wp * SABIT.Y.ALT / 1000,
      tas: wp * SABIT.Y.TAS / 1000,
      ust: wp * SABIT.Y.UST / 1000
    };
    r.karsilamaHam = wp * SABIT.Y.TAS / 1000 / cYil;               // 8
    r.karsilama = Math.round(r.karsilamaHam * 20) * 5;
    r.tamaminaYakin = r.karsilama >= 100;

    var cT = arac === 'plan' ? c0 : c;                             // 10: bugünkü faturayı aşan tasarruf gösterilmez
    var aylikToplam = SABIT.AYLIK.reduce(function (a, b) { return a + b; }, 0);
    function T(Y, a) {
      var top = 0, fC = fatura(k, cT, sktt);
      for (var m = 0; m < 12; m++) {
        var U = wp * Y / 1000 * SABIT.AYLIK[m] / aylikToplam;
        var oz = k === 'ev' ? Math.min(U, cT) : Math.min(a * U, cT);
        top += fC - fatura(k, cT - oz, sktt) + (U - oz) * SABIT.P_FAZLA[k];
      }
      return top / 12;
    }
    r.tasarrufHam = { alt: SABIT.ALT_PAY * T(SABIT.Y.ALT, SABIT.A.ALT), ust: T(SABIT.Y.UST, SABIT.A.UST) };
    var alt = taban50(r.tasarrufHam.alt);                          // 11
    var ust = Math.min(tavan50(r.tasarrufHam.ust), taban50(SABIT.TAVAN_ORAN * B));
    if (alt > ust) alt = ust;
    r.tasarruf = { alt: alt, ust: ust };

    r.aku = null;                                                  // 12
    var D = SABIT.D[kes];
    if (D > 0) {
      var bHam = c0 / 30 * D, mod = Math.max(1, Math.ceil(bHam / SABIT.MODUL_KUL - EPS));
      var muh = mod > SABIT.MAX_MODUL[k];
      r.aku = { ham: bHam, modul: mod, muhendis: muh, kwh: muh ? null : Math.round(mod * SABIT.MODUL * 100) / 100, hibrit: true };
    }
    r.sarj = arac === 'yok' ? null : { kw: SABIT.SARJ_KW[k], plan: arac === 'plan' };   // 13
    r.ekran = 'normal';
    return r;
  }

  /* ---------- biçim ve metin (saf; Node'dan da test edilir) ---------- */
  var YEREL = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE', ar: 'en-GB' };   // ar: Arap-Hint değil Batı rakamları
  function sayiYaz(x, dil, ond) {
    ond = ond || 0;
    return new Intl.NumberFormat(YEREL[dil] || 'tr-TR', { minimumFractionDigits: ond, maximumFractionDigits: ond }).format(x);
  }
  function doldur(s, v) { return String(s).replace(/\{(\w+)\}/g, function (_, a) { return v[a] == null ? '' : v[a]; }); }
  function kacis(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function kwYaz(dizi, dil) { return dizi.map(function (x) { return sayiYaz(x, dil, x % 1 ? 1 : 0); }).join('–'); }

  /* Ekranda gösterilecek değerler: sonuç + dil → metin parçaları */
  function degerler(r, M, dil) {
    var v = {};
    if (r.fatura != null) v.fatura = doldur(M.tl, { x: sayiYaz(r.fatura, dil) });
    if (r.c0 != null) v.tuketim = sayiYaz(Math.round(r.c0), dil);
    if (r.ekran !== 'normal') return v;
    v.kwp = sayiYaz(Math.round(r.kwp * 10) / 10, dil, 1);
    v.kwp2 = sayiYaz(r.kwp, dil, 2);
    v.panel = sayiYaz(r.panel, dil);
    v.alan = sayiYaz(r.alan[0], dil) + '–' + sayiYaz(r.alan[1], dil);
    v.uretim = sayiYaz(Math.round(r.uretim.alt / 100) * 100, dil) + '–' + sayiYaz(Math.round(r.uretim.ust / 100) * 100, dil);
    v.oran = String(r.karsilama);
    v.ek = (M.ek && M.ek[r.karsilama]) || '';
    v.tasarruf = doldur(M.tl, { x: r.tasarruf.alt === r.tasarruf.ust ? sayiYaz(r.tasarruf.ust, dil) : sayiYaz(r.tasarruf.alt, dil) + '–' + sayiYaz(r.tasarruf.ust, dil) });
    if (r.aku && !r.aku.muhendis) { v.aku = sayiYaz(Math.round(r.aku.kwh), dil); v.aku2 = sayiYaz(r.aku.kwh, dil, 2); }
    if (r.sarj) v.sarj = kwYaz(r.sarj.kw, dil);
    return v;
  }

  /* İletişim formunun "not" alanına gidecek özet; en çok 600 karakter. */
  var NOT_SINIR = 600;
  function notMetni(r, M, dil, ilce) {
    var v = degerler(r, M, dil), s = [];
    s.push(doldur(M.not_bas, { surum: r.sabitSurumu || SABIT.SURUM }));
    if (r.kullanim) s.push(doldur(M.not_kullanim, { v: M.kullanim_ad[r.kullanim] || r.kullanim }));
    if (r.ustu) s.push(doldur(M.not_fatura, { v: doldur(M.ustu_kisa, { tl: doldur(M.tl, { x: sayiYaz(M.ustu_tl, dil) }) }) }));
    else if (v.fatura) s.push(doldur(M.not_fatura, { v: v.fatura }));
    if (v.tuketim) s.push(doldur(M.not_tuketim, { v: v.tuketim }));
    s.push(doldur(M.not_kesinti, { v: M.kesinti_ad[r.kesinti] || '' }));
    if (r.arac && r.arac !== 'yok' && M.not_arac && M.arac_ad) s.push(doldur(M.not_arac, { v: M.arac_ad[r.arac] || '' }));
    var il = String(ilce || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (il) s.push(doldur(M.not_ilce, { v: il }));
    if (r.ekran === 'normal') {
      s.push(doldur(M.not_sonuc, v));
      if (r.aku) s.push(r.aku.muhendis ? M.not_aku_muh : doldur(M.not_aku, v));
      if (r.tavan) s.push(M.not_tavan);
    } else if (r.ekran === 'ozel') s.push(M.not_ozel);
    else if (r.ekran === 'kucuk') s.push(M.not_kucuk);
    var metin = s.join('\n');
    return metin.length > NOT_SINIR ? metin.slice(0, NOT_SINIR - 1) + '…' : metin;
  }

  /* Form adresi: ?kullanim=…&not=…#form (iletisim sayfasındaki JS formu bununla doldurur) */
  function formAdresi(taban, r, not, ilce) {
    var q = [];
    if (r.kullanim) q.push('kullanim=' + encodeURIComponent(r.kullanim));
    var yer = String(ilce || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (yer) q.push('yer=' + encodeURIComponent(yer));   // formun "İl / ilçe" alanı
    q.push('not=' + encodeURIComponent(not));
    return taban + (taban.indexOf('?') > -1 ? '&' : '?') + q.join('&') + '#form';
  }

  /* Sonuç alanının HTML'i (saf). Kullanıcı metni (ilçe) buraya girmez; yalnız sayı ve sabit metin. */
  function sonucHtml(r, M, dil, adres) {
    var v = degerler(r, M, dil), h = [];
    var cta = '<div class="hs-cta"><a class="btn btn-k" href="' + kacis(adres.form) + '">' + kacis(M.cta) + '</a>' +
      '<a class="btn hs-ikinci" href="' + kacis(adres.wa) + '" rel="noopener">' + kacis(M.cta_wa) + '</a></div>' +
      '<p class="hs-yeniden"><button type="button" class="hs-degistir">' + kacis(M.degistir) + '</button></p>';
    if (r.ekran === 'hata') {
      return '<p class="hs-hata-genel" role="alert">' + kacis(M.hata[r.hata] || M.hata.fatura) + '</p>' +
        '<p class="hs-yeniden"><button type="button" class="hs-degistir">' + kacis(M.degistir) + '</button></p>';
    }
    if (r.ekran === 'ozel' || r.ekran === 'kucuk') {
      var o = r.ekran === 'ozel' ? M.ozel : M.kucuk;
      return '<div class="hs-ozel"><h3 class="hs-sonuc-bas" tabindex="-1">' + kacis(o.baslik) + '</h3><p>' + kacis(o.metin) + '</p></div>' + cta;
    }
    h.push('<p class="hs-ust">' + kacis(M.sonuc_ust) + '</p>');
    h.push('<h3 class="hs-sonuc-bas" tabindex="-1">' + kacis(M.sistem_on) + ' <b>' + kacis(doldur(M.sistem_deger, v)) + '</b></h3>');
    h.push('<ul class="hs-olcu">');
    h.push('<li><span>' + kacis(M.panel_bas) + '</span><b>' + kacis(doldur(M.panel_deger, v)) + '</b><small>' + kacis(doldur(M.alan, v)) + '</small></li>');
    h.push('<li><span>' + kacis(M.uretim_bas) + '</span><b>' + kacis(doldur(M.uretim_deger, v)) + '</b><small>' +
      kacis(r.tamaminaYakin ? M.karsilama_tam : doldur(M.karsilama, v)) + '</small></li>');
    h.push('<li class="hs-tasarruf"><span>' + kacis(M.tasarruf_bas) + ' <em class="hs-etiket">' + kacis(M.tahmini) + '</em></span><b>' +
      kacis(doldur(M.tasarruf_deger, v)) + '</b><small>' + kacis(M.tasarruf_alt) + '</small></li>');
    h.push('</ul>');
    if (r.tavan) h.push('<p class="hs-not">' + kacis(M.tavan) + '</p>');
    var kart = [];
    if (r.aku) {
      kart.push('<li><b>' + kacis(r.aku.muhendis ? M.aku_muh_bas : doldur(M.aku_bas, v)) + '</b><span>' +
        kacis(r.aku.muhendis ? M.aku_muh : M.aku) + ' ' + kacis(M.hibrit) + '</span></li>');
    }
    if (r.sarj) {
      kart.push('<li><b>' + kacis(doldur(M.sarj_bas, v)) + '</b><span>' + kacis(M.sarj[r.kullanim === 'ev' ? 'ev' : 'isletme']) +
        (r.sarj.plan ? ' ' + kacis(M.sarj_plan) : '') + '</span></li>');
    }
    if (kart.length) h.push('<ul class="hs-kart">' + kart.join('') + '</ul>');
    h.push('<p class="hs-uyari">' + kacis(M.uyari) + '</p>');
    h.push(cta);
    return h.join('');
  }

  /* ---------- arayüz (yalnız tarayıcı) ---------- */
  function kur(bolum) {
    var mBlok = bolum.querySelector('script.hs-metin');
    if (!mBlok || bolum.getAttribute('data-hazir')) return;
    bolum.setAttribute('data-hazir', '1');
    var M = JSON.parse(mBlok.textContent), dil = bolum.getAttribute('data-dil') || 'tr';
    var form = bolum.querySelector('.hs-form'), sonuc = bolum.querySelector('.hs-sonuc');
    var adimlar = [].slice.call(form.querySelectorAll('.hs-adim')), no = 0;
    var ilerleme = bolum.querySelector('.hs-ilerleme span'), cubuk = bolum.querySelector('.hs-cubuk i');
    var giris = form.querySelector('[name=hs-fatura]'), kaydir = form.querySelector('[name=hs-kaydir]'), ustu = form.querySelector('[name=hs-ustu]');

    [].forEach.call(bolum.querySelectorAll('[data-tl]'), function (el) {
      var tl = doldur(M.tl, { x: sayiYaz(+el.getAttribute('data-tl'), dil) }), s = el.getAttribute('data-sablon');
      el.textContent = s ? doldur(M[s], { tl: tl }) : tl;
    });
    function secili(ad) { var x = form.querySelector('input[name=hs-' + ad + ']:checked'); return x ? x.value : null; }
    function kullanimGoster() {
      var k = secili('kullanim');
      [].forEach.call(form.querySelectorAll('[data-sadece]'), function (el) {
        el.hidden = !k || el.getAttribute('data-sadece').split(' ').indexOf(k) < 0;
      });
      if (k === 'ev' && ustu) ustu.checked = false;
      if (giris) giris.disabled = !!(ustu && ustu.checked && k !== 'ev');
      kaydirKur();
    }
    form.addEventListener('change', function (ev) {
      if (ev.target.name === 'hs-kullanim' || ev.target === ustu) kullanimGoster();
      var adim = ev.target.closest('.hs-adim'); if (adim) hataYaz(adim, '');
    });
    form.addEventListener('input', function (ev) { var adim = ev.target.closest('.hs-adim'); if (adim) hataYaz(adim, ''); });
    /* Kaydırıcı logaritmik: 0–1000 konum → KAYDIR_MIN … kullanıma göre üst sınır (TL). Yazılan tutar sınırsızdır. */
    var kMin = kaydir ? +kaydir.getAttribute('data-min') : 0, ucUst = bolum.querySelector('.hs-uc-ust');
    function kMax() { return kaydir ? +(kaydir.getAttribute('data-max-' + (secili('kullanim') || 'ev')) || kaydir.getAttribute('data-max-ev')) : 0; }
    function yuvarla(x) { var a = x < 2000 ? 50 : x < 10000 ? 250 : x < 50000 ? 1000 : x < 200000 ? 5000 : 10000; return Math.round(x / a) * a; }
    function konumdanTL(t) { return yuvarla(kMin * Math.pow(kMax() / kMin, t / 1000)); }
    function tldenKonum(x) { return Math.round(1000 * Math.log(Math.min(Math.max(x, kMin), kMax()) / kMin) / Math.log(kMax() / kMin)); }
    function kaydirYaz(x) { kaydir.value = tldenKonum(x); kaydir.setAttribute('aria-valuetext', doldur(M.tl, { x: sayiYaz(x, dil) })); }
    function kaydirKur() {
      if (!kaydir) return;
      var k = secili('kullanim') || 'ev', mx = kMax();
      if (ucUst) ucUst.textContent = doldur(M.tl, { x: sayiYaz(mx, dil) });
      var x = sayiOku(giris.value, dil);
      kaydirYaz(x > 0 ? x : +kaydir.getAttribute('data-bas-' + k));
    }
    if (kaydir && giris) {
      kaydir.addEventListener('input', function () { var x = konumdanTL(+kaydir.value); giris.value = sayiYaz(x, dil); kaydir.setAttribute('aria-valuetext', doldur(M.tl, { x: giris.value })); hataYaz(kaydir.closest('.hs-adim'), ''); });
      giris.addEventListener('input', function () { var x = sayiOku(giris.value, dil); if (x > 0) kaydirYaz(x); });
    }
    function hataYaz(adim, m) {
      var p = adim.querySelector('.hs-hata'); if (!p) return;
      p.textContent = m; p.hidden = !m;
      var alan = adim.querySelector('input[type=text]');
      if (alan) alan.setAttribute('aria-invalid', m ? 'true' : 'false');
    }
    function gecerli(i) {
      var a = adimlar[i], tur = a.getAttribute('data-sor');
      if (tur === 'fatura') {
        if (ustu && ustu.checked && secili('kullanim') !== 'ev') return true;
        var x = sayiOku(giris.value, dil);
        if (!(x > 0) || !isFinite(x)) { hataYaz(a, M.hata.fatura); giris.focus(); return false; }
        return true;
      }
      if (tur && !secili(tur)) {
        hataYaz(a, M.hata.sec);
        var ilk = a.querySelector('input'); if (ilk) ilk.focus();
        return false;
      }
      return true;
    }
    function git(i, odak) {
      no = i;
      adimlar.forEach(function (a, j) { a.hidden = j !== i; });
      if (ilerleme) ilerleme.textContent = doldur(M.adim, { n: i + 1, top: adimlar.length });
      if (cubuk) cubuk.style.width = ((i + 1) / adimlar.length * 100) + '%';
      if (odak !== false) { var l = adimlar[i].querySelector('legend'); if (l) l.focus(); }
    }
    form.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-geri')) { ev.preventDefault(); git(Math.max(0, no - 1)); }
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!gecerli(no)) return;
      if (no < adimlar.length - 1) { git(no + 1); return; }
      goster();
    });
    /* Sonuç adresin # bölümünde durur: bağlantı yeniden açılınca aynı sonuç gelir. # bölümü sunucuya gönderilmez.
       Elle yazılan ilçe adrese konmaz. */
    function adresYaz(g) {
      try {
        if (!g && location.hash.indexOf('#hesap=') !== 0) return;
        var ek = g ? '#' + new URLSearchParams({ hesap: [g.kullanim, g.kesinti, g.arac, g.ustu ? 1 : 0].join('.'), fatura: g.fatura }) : '';
        history.replaceState(history.state, '', location.pathname + location.search + ek);
      } catch (_) {}
    }
    function geriYukle() {
      var s; try { s = new URLSearchParams(location.hash.slice(1)); } catch (_) { return; }
      var d = (s.get('hesap') || '').split('.');
      if (!d[0]) return;
      ['kullanim', 'kesinti', 'arac'].forEach(function (ad, i) {
        [].forEach.call(form.querySelectorAll('input[name=hs-' + ad + ']'), function (x) { if (x.value === d[i]) x.checked = true; });
      });
      if (ustu) ustu.checked = d[3] === '1';
      if (giris) giris.value = (s.get('fatura') || '').slice(0, 20);
      kullanimGoster();
      for (var i = 0; i < adimlar.length; i++) if (!gecerli(i)) { git(i); return; }
      goster(true);
    }
    function goster(sessiz) {
      var g = { kullanim: secili('kullanim'), fatura: giris.value, kesinti: secili('kesinti'), arac: secili('arac'), ustu: !!(ustu && ustu.checked), dil: dil };
      var r = hesapla(g), ilceAlan = form.querySelector('[name=hs-ilce]');
      var not = notMetni(r, M, dil, ilceAlan ? ilceAlan.value : '');
      var adres = { form: formAdresi(bolum.getAttribute('data-form'), r, not, ilceAlan ? ilceAlan.value : ''), wa: bolum.getAttribute('data-wa') + '?text=' + encodeURIComponent(M.wa_on + '\n' + not) };
      form.hidden = true;
      sonuc.innerHTML = sonucHtml(r, M, dil, adres);
      adresYaz(g);
      var bas = sonuc.querySelector('.hs-sonuc-bas, .hs-hata-genel'); if (bas) { bas.setAttribute('tabindex', '-1'); bas.focus(); }
      if (sessiz !== true) try { bolum.dispatchEvent(new CustomEvent('hesap:tamam', { bubbles: true, detail: { ekran: r.ekran, kullanim: r.kullanim, surum: r.sabitSurumu } })); } catch (_) {}
    }
    sonuc.addEventListener('click', function (ev) {
      var b = ev.target.closest('.hs-degistir'); if (!b) return;
      sonuc.innerHTML = ''; form.hidden = false; adresYaz(null); git(0);
    });
    kullanimGoster();
    git(0, false);
    geriYukle();
  }
  function baslat() {
    if (typeof document === 'undefined') return;
    [].forEach.call(document.querySelectorAll('section.hesap[data-hesap]'), kur);
  }

  return {
    SABIT: SABIT, hesapla: hesapla, sayiOku: sayiOku, fatura: fatura, tuketim: tuketim,
    notMetni: notMetni, formAdresi: formAdresi, sonucHtml: sonucHtml, sayiYaz: sayiYaz, NOT_SINIR: NOT_SINIR, baslat: baslat
  };
});
