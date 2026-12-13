// Nhận form "Đăng ký giữ chỗ" trên trang La bàn 2027 và chuyển sang Solo2OS Leads.
// Khóa chiến dịch nằm trong biến môi trường SOLO2OS_LEADS_KEY trên Vercel, không nằm trong mã nguồn.
const UPSTREAM = 'https://leads.solo2os.com/api/v1/leads';
const LIMIT = 16384;
const MAX = { name: 120, phone: 30, email: 160, note: 1500, ngay_sinh: 20, gio_sinh: 20, noi_sinh: 80 };
const MUC = { 'early-bird': 'Early bird 1.800.000đ', 'gia-thuong': 'Giá thường 2.500.000đ' };

const back = (origin, state) =>
  new Response(null, { status: 303, headers: { Location: `${origin}/?dang-ky=${state}#${state === 'ok' ? 'cam-on' : 'de-lai-thong-tin'}`, 'Cache-Control': 'no-store' } });

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = url.origin;
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    if (request.headers.get('origin') && request.headers.get('origin') !== origin) return new Response('Forbidden', { status: 403 });
    const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/x-www-form-urlencoded') return new Response('Unsupported', { status: 415 });
    if (Number(request.headers.get('content-length')) > LIMIT) return back(origin, 'loi');

    let form;
    try {
      const text = await request.text();
      if (text.length > LIMIT) return back(origin, 'loi');
      form = new URLSearchParams(text);
    } catch { return back(origin, 'loi'); }

    // Ô bẫy chống spam: người thật không thấy ô này.
    if ((form.get('website') || '').trim()) return back(origin, 'ok');

    const clean = k => (form.get(k) || '').trim().slice(0, MAX[k]);
    const data = { name: clean('name'), phone: clean('phone'), email: clean('email') };
    if (!data.name || !data.phone || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return back(origin, 'thieu');

    // Solo2OS Leads chỉ có ô ghi chú, nên mức học phí và dữ liệu ngày sinh được gom vào đó.
    // Ngày, giờ, nơi sinh đến từ các ô chọn; vẫn nhận ô gõ tay cũ nếu có.
    const pick = (k, re) => { const v = (form.get(k) || '').trim(); return re.test(v) ? v : ''; };
    const pad = v => v.padStart(2, '0');
    const d = pick('ns_ngay', /^([1-9]|[12]\d|3[01])$/), m = pick('ns_thang', /^([1-9]|1[0-2])$/), y = pick('ns_nam', /^(19|20)\d\d$/);
    const ngay = d || m || y ? `${d ? pad(d) : '??'}/${m ? pad(m) : '??'}/${y || '????'}` : clean('ngay_sinh');
    const gh = pick('ns_gio', /^(\d|1\d|2[0-3])$/), gm = pick('ns_phut', /^([0-5]?\d)$/);
    const gio = gh ? `${pad(gh)}:${pad(gm || '0')}${gm ? '' : ' (chưa chọn phút)'}` : form.get('ns_gio') === 'khong-ro' ? 'Không rõ' : clean('gio_sinh');
    const chon = (form.get('ns_noi') || '').trim().slice(0, 80);
    const noi = chon === 'khac' ? (form.get('ns_noi_khac') || '').trim().slice(0, 80) || 'Nước ngoài / Khác' : chon || clean('noi_sinh');
    // Ngày sinh đủ ngày, tháng, năm và nơi sinh là bắt buộc, vì mỗi người được hứa một trang La bàn mang về.
    if (!(d && m && y) && !clean('ngay_sinh')) return back(origin, 'thieu');
    if (!noi) return back(origin, 'thieu');
    const lines = [
      ['Mức học phí', MUC[form.get('muc')] || 'Chưa chọn'],
      ['Ngày sinh', ngay],
      ['Giờ sinh', gio],
      ['Nơi sinh', noi],
      ['Lời nhắn', clean('note')],
    ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
    data.note = ['La bàn 2027 · Đăng ký giữ chỗ', ...lines].join('\n').slice(0, 2000);

    const key = (process.env.SOLO2OS_LEADS_KEY || '').trim().replace(/^["']+|["']+$/g, '').trim();
    if (!key) { console.warn('solo2os-leads thieu SOLO2OS_LEADS_KEY'); return back(origin, 'loi'); }

    const okUrl = `${origin}/?dang-ky=ok#cam-on`;
    const body = new URLSearchParams({ _key: key, _redirect: okUrl, ...data });
    try {
      const res = await fetch(UPSTREAM, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });
      const loc = res.headers.get('location') || '';
      const ok = (res.status >= 200 && res.status < 300) || (res.status >= 300 && res.status < 400 && loc.startsWith(okUrl));
      if (!ok) {
        // Ghi lại để tìm lỗi: chỉ mã trạng thái, địa chỉ chuyển hướng không kèm tham số, và đầu câu trả lời. Không ghi khóa hay dữ liệu khách.
        let where = '';
        try { const u = new URL(loc, UPSTREAM); where = u.origin + u.pathname; } catch {}
        const text = process.env.VERCEL_ENV !== 'preview' || (res.status >= 300 && res.status < 400) ? '' : (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
        console.warn('solo2os-leads khong nhan', JSON.stringify({ status: res.status, where, text }));
      }
      return back(origin, ok ? 'ok' : 'loi');
    } catch (err) {
      console.warn('solo2os-leads loi ket noi', err && err.name);
      return back(origin, 'loi');
    }
  },
};
