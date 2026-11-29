// Settings › Ev › Reklam engelleyici: blocks ads and trackers for every device at home (phones,
// TV, computers), with AdGuard Home on the Pi (backends/live.js adblockStatus / setUpAdblock).
// One switch turns it on and off; the modem must send the home's DNS to the Pi, which this card
// explains with the Pi's address.

import { store } from '../store.js';
import { h, toast } from '../util.js';
import { icon } from '../icons.js';
import { card, toggle } from '../components.js';

export function adblockCard(cleanup) {
  const body = h('div', { class: 'adblock-body' }, h('p', { class: 'muted small' }, 'Yükleniyor…'));
  const b = () => store.backend;
  let alive = true;
  let stopWatch = () => {};
  cleanup.push(() => { alive = false; stopWatch(); });

  async function draw() {
    if (!b() || b().mode !== 'live') { body.replaceChildren(h('p', { class: 'muted small' }, 'Örnek evde çalışmaz; gerçek evinize bağlanınca açılır.')); return; }
    if (store.status.state !== 'connected') { body.replaceChildren(h('p', { class: 'muted small' }, 'Uygulama Ana Sisteme bağlanınca görünür.')); return; }
    let st;
    try { st = await b().adblockStatus(); } catch (e) { body.replaceChildren(h('p', { class: 'muted small' }, `Okunamadı (yönetici hesabı gerekir): ${e.message}`)); return; }
    if (!alive) return;
    if (!st.supervisor) { body.replaceChildren(h('p', { class: 'muted small' }, 'Bu yalnızca Ana Sistemde (Home Assistant OS) çalışır.')); return; }
    if (!st.entry || !st.protection) { offerSetup(st); return; }
    drawOn(st);
  }

  function offerSetup(st) {
    const btn = h('button', { class: 'btn primary', type: 'button' }, icon('shield', 16), st.installed ? 'Reklam engelleyiciyi bağla' : 'Reklam engelleyiciyi kur');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Kuruluyor… (birkaç dakika sürebilir)';
      try { await b().setUpAdblock(); toast('Reklam engelleyici kuruldu'); draw(); } catch (e) {
        toast(`Kurulamadı: ${e.message}`, 'error');
        btn.disabled = false;
        btn.replaceChildren(icon('shield', 16), 'Tekrar dene');
      }
    });
    body.replaceChildren(
      h('p', { class: 'muted small' }, 'Ana Sisteme AdGuard Home kurulur. Evdeki bütün cihazlarda (telefon, televizyon, bilgisayar) reklamlar ve takip kodları açılmadan engellenir; uygulama kurmaya gerek kalmaz.'),
      h('div', { class: 'btn-row' }, btn));
  }

  function drawOn(st) {
    const sw = toggle('Reklam engelleyici', async (on) => {
      try { await store.call('switch', on ? 'turn_on' : 'turn_off', st.protection); toast(on ? 'Reklamlar engelleniyor' : 'Reklam engelleyici kapalı'); } catch (e) { toast(`Olmadı: ${e.message}`, 'error'); }
    });
    const stats = h('p', { class: 'muted small adblock-stats' });
    stopWatch();
    stopWatch = store.watch([st.protection, st.blocked, st.ratio, st.queries].filter(Boolean), () => {
      const on = store.get(st.protection)?.state === 'on';
      sw.set(on, false);
      const val = (id) => { const s = id && store.get(id); const n = s ? parseFloat(s.state) : NaN; return Number.isFinite(n) ? n : null; };
      const blocked = val(st.blocked), ratio = val(st.ratio), queries = val(st.queries);
      stats.textContent = [
        blocked != null ? `Bugün ${Math.round(blocked).toLocaleString('tr-TR')} istek engellendi` : null,
        ratio != null ? `(%${ratio.toLocaleString('tr-TR', { maximumFractionDigits: 1 })})` : null,
        queries != null ? `· toplam ${Math.round(queries).toLocaleString('tr-TR')} istek` : null,
      ].filter(Boolean).join(' ');
    });
    body.replaceChildren(
      h('div', { class: 'setting-row' }, h('div', { class: 'setting-text' }, h('strong', null, 'Reklamları ve takipçileri engelle'),
        h('small', null, 'Bir site düzgün açılmazsa kısa süre kapatıp deneyin.')), sw),
      stats,
      h('details', { class: 'adblock-help' },
        h('summary', null, 'Evdeki cihazlarda çalışması için (bir kez)'),
        h('ol', null,
          h('li', null, 'Modemin yönetim sayfasını açın (çoğunlukla 192.168.1.1).'),
          h('li', null, 'DHCP ya da LAN ayarlarında "DNS sunucusu" alanına Ana Sistemin adresini yazın: ', h('strong', null, st.ip || 'Ana Sistemin adresi')),
          h('li', null, 'Kaydedin; telefonlar ve televizyon Wi-Fi’a yeniden bağlanınca reklamlar gider.')),
        h('p', { class: 'muted small' }, 'Modeme erişiminiz yoksa Destek sekmesinden bize yazın; kurulumda biz yaparız. Ana Sistem kapalıyken internetin çalışmaya devam etmesi için modemde ikinci DNS olarak 1.1.1.1 yazabilirsiniz.')));
  }

  draw();
  let last = null;
  const off = store.onStatus((s) => { if (alive && s.state !== last) { last = s.state; draw(); } });
  cleanup.push(off);
  return card({ title: 'Reklam engelleyici', iconName: 'shield', className: 'adblock-card' }, body);
}
