# دليل النشر على الإنترنت — Saudi VAT Advisor

التطبيق خادم Node واحد بصفر تبعيات (`npm install` غير مطلوب) + ملفات ثابتة. أي منصة تشغّل Node ≥ 18 تكفي.

---

## 1. المتطلبات

- Node.js 18 أو أحدث (مُختبر على 22).
- **قرص دائم** لحفظ `db.json` (معظم المنصات المجانية تمسح القرص عند إعادة التشغيل).
- نطاق (Domain) + HTTPS. **مهم:** مسح QR بالكاميرا (`getUserMedia`) يتطلب HTTPS خارج `localhost`.
- متغيرات البيئة التالية:

| المتغير | القيمة المقترحة للإنتاج | الوصف |
|---|---|---|
| `NODE_ENV` | `production` | يفعّل كوكي `Secure` وترويسة HSTS |
| `PORT` | يوفره مزود الاستضافة عادة (أو `3000`) | منفذ الاستماع |
| `HOST` | `0.0.0.0` (أو `127.0.0.1` خلف Nginx) | عنوان الربط |
| `VAT_DATA_DIR` | `/data` (Docker/Render) أو `/var/lib/saudi-vat-advisor` | مجلد `db.json` الدائم |
| `TRUST_PROXY` | `1` خلف أي وكيل عكسي | لقراءة IP الحقيقي من `X-Forwarded-For` (حدود المعدل) |
| `ADMIN_TOKEN` | سلسلة عشوائية ≥ 24 حرفاً | يفعّل `/api/admin/*` (أكواد التفعيل والإحصاءات) |
| `TRIAL_DAYS` | `90` | مدة التجربة المجانية |
| `LOG_REQUESTS` | `1` عند الحاجة | سجل وصول مختصر لكل طلب |

توليد رمز إدارة قوي:
```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

---

## 2. الخيار (أ) — Render عبر Blueprint (الأسهل)

الملف `render.yaml` جاهز في جذر المشروع ويشمل الخدمة والقرص الدائم و`ADMIN_TOKEN` مولّد تلقائياً.

1. ارفع المشروع إلى مستودع GitHub/GitLab.
2. من لوحة Render: **New → Blueprint** واختر المستودع.
3. راجع الخطة (الخطة المجانية قرصها مؤقت — استخدم `starter` أو أعلى لبيانات حقيقية) ثم **Apply**.
4. بعد اكتمال النشر انسخ رابط الخدمة `https://<name>.onrender.com`، وانسخ قيمة `ADMIN_TOKEN` من تبويب **Environment**.
5. تحقق: `GET https://<name>.onrender.com/api/health` يعيد `ok: true`.

> لتخصيص النطاق: Render → Settings → Custom Domains ثم أضف سجل CNAME لدى مزود النطاق.

---

## 3. الخيار (ب) — Docker (أي VPS أو منصة حاويات)

```bash
# بناء الصورة
docker build -t saudi-vat-advisor .

# تشغيل مع قرص دائم ومتغيرات البيئة
docker run -d --name vat --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v vat-data:/data \
  -e ADMIN_TOKEN="ضع-الرمز-هنا" \
  -e TRUST_PROXY=1 \
  -e NODE_ENV=production \
  saudi-vat-advisor
```

- الصورة تعمل بمستخدم غير جذري (`node`) وتحوي فحص صحة على `/api/health`.
- الصورة تنسخ `server/` و`views/` و`assets/` وملفات الجذر — لا تحذف `views/` وإلا تعطّلت كل الصفحات.
- ضع Nginx/Caddy أو Cloudflare أمام المنفذ 3000 لإنهاء HTTPS (انظر القسم 5).
- نسخ احتياطي من الحاوية:
  ```bash
  docker run --rm -v vat-data:/data -v "$PWD/backups:/backups" alpine \
    sh -c 'cp /data/db.json /backups/db-$(date +%Y%m%d-%H%M%S).json'
  ```

---

## 4. الخيار (ج) — VPS مباشر (Ubuntu + systemd + Nginx + Let's Encrypt)

```bash
# 1) تثبيت Node 22 (مثال عبر NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs nginx certbot python3-certbot-nginx

# 2) مستخدم ومجلدات
sudo useradd --system --create-home --shell /usr/sbin/nologin vat
sudo mkdir -p /srv/saudi-vat-advisor /var/lib/saudi-vat-advisor
# انسخ ملفات المشروع إلى /srv/saudi-vat-advisor (بدون server/data)
sudo chown -R vat:vat /srv/saudi-vat-advisor /var/lib/saudi-vat-advisor
```

`/etc/saudi-vat-advisor.env` (صلاحيات 600):
```ini
NODE_ENV=production
PORT=3000
HOST=127.0.0.1
TRUST_PROXY=1
VAT_DATA_DIR=/var/lib/saudi-vat-advisor
ADMIN_TOKEN=ضع-الرمز-العشوائي-هنا
TRIAL_DAYS=30
```

`/etc/systemd/system/saudi-vat-advisor.service`:
```ini
[Unit]
Description=Saudi VAT Advisor
After=network.target

[Service]
Type=simple
User=vat
Group=vat
WorkingDirectory=/srv/saudi-vat-advisor
EnvironmentFile=/etc/saudi-vat-advisor.env
ExecStart=/usr/bin/node server/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=/var/lib/saudi-vat-advisor

[Install]
WantedBy=multi-user.target
```

```bash
sudo chmod 600 /etc/saudi-vat-advisor.env
sudo systemctl daemon-reload
sudo systemctl enable --now saudi-vat-advisor
curl -fsS http://127.0.0.1:3000/api/health
```

`/etc/nginx/sites-available/saudi-vat-advisor`:
```nginx
server {
    listen 80;
    server_name vat.example.sa;

    client_max_body_size 1m;
    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/saudi-vat-advisor /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d vat.example.sa          # HTTPS تلقائي + تجديد مجدول
```

---

## 5. Railway / Heroku / منصات مشابهة

- ملف `Procfile` جاهز: `web: node server/server.js`.
- أمر البدء: `npm start`. المنصة توفر `PORT` تلقائياً.
- اضبط `NODE_ENV=production`، `TRUST_PROXY=1`، `ADMIN_TOKEN`، `TRUST_PROXY`، `VAT_DATA_DIR` على مسار قرص دائم (Volume).
- **تحذير:** بدون قرص دائم تُفقد قاعدة البيانات عند كل إعادة نشر.

---

## 6. بعد النشر — قائمة تحقق

1. `GET /api/health` → `200` و`ok: true`.
2. الصفحات: `/` و`/pricing` و`/app/profile` تعيد `200`؛ `/app/account` بدون جلسة تحوّل `302` إلى `/login?next=%2Fapp%2Faccount`؛ `/index.html` تحوّل `301` إلى `/`.
3. الترويسات: `curl -sI https://<domain>/ | grep -i -E 'content-security-policy|strict-transport|x-frame'`.
4. أنشئ حساباً تجريبياً وتأكد من ظهور «التجريبية المجانية — متبقي 30 يوم».
5. أنشئ كود تفعيل وجرّبه:
   ```bash
   curl -X POST https://<domain>/api/admin/codes \
     -H "x-admin-token: $ADMIN_TOKEN" -H "Content-Type: application/json" \
     -d '{"plan":"pro","months":12,"count":1}'
   ```
6. افتح الموقع من الهاتف وتأكد من عمل الكاميرا في «قارئ QR» (يتطلب HTTPS).
7. فعّل نسخاً احتياطياً يومياً.

### النسخ الاحتياطي الدوري

```bash
# نسخة واحدة (يحتفظ بأحدث 30 في backups/)
VAT_DATA_DIR=/var/lib/saudi-vat-advisor npm run backup

# cron يومي 3 صباحاً
0 3 * * * cd /srv/saudi-vat-advisor && VAT_DATA_DIR=/var/lib/saudi-vat-advisor VAT_BACKUP_DIR=/var/backups/vat npm run backup >> /var/log/vat-backup.log 2>&1
```
الاستعادة: أوقف الخدمة، ضع النسخة مكان `db.json` في `VAT_DATA_DIR`، ثم شغّلها.

### التحديث

```bash
# VPS
sudo rsync -a --exclude server/data --exclude '.env' ./ /srv/saudi-vat-advisor/ && sudo systemctl restart saudi-vat-advisor
# Docker
docker build -t saudi-vat-advisor . && docker rm -f vat && docker run ... (نفس الأمر مع القرص نفسه)
```
القاعدة تُرحَّل تلقائياً عند الإقلاع (`normalizeDB`) ولا تُفقد البيانات.

---

## 7. الأمان قبل الإطلاق

- [ ] `NODE_ENV=production` مفعّل (كوكي `Secure` + HSTS).
- [ ] `ADMIN_TOKEN` عشوائي طويل وغير مذكور في الكود أو المستودع.
- [ ] `TRUST_PROXY=1` مفعّل خلف الوكيل، والمنفذ 3000 غير مكشوف للإنترنت مباشرة (VPS).
- [ ] HTTPS يعمل، وHSTS ظاهر في الترويسات.
- [ ] `server/data` و`.env` و`backups` خارج المستودع (`.gitignore`) وخارج الصور (`.dockerignore`).
- [ ] نسخ احتياطي مجدول ومُختبر بالاستعادة.
- [ ] مراقبة: فحص `/api/health` من خدمة مراقبة، وقراءة السجلات (`journalctl -u saudi-vat-advisor` أو سجلات المنصة).

---

## 8. استكشاف الأخطاء

| العَرَض | السبب المحتمل | الحل |
|---|---|---|
| «تعذر الاتصال» عند الدخول مع أن الصفحة تظهر | فتح الموقع من ملف محلي أو استضافة ثابتة بلا خادم | شغّل `npm start` وافتح رابط الخادم (`http://localhost:3000`) — الصفحات تُولَّد من `views/` |
| كل المستخدمين يتشاركون حد المعدل | `TRUST_PROXY` غير مفعّل خلف الوكيل | اضبط `TRUST_PROXY=1` |
| البيانات تختفي بعد إعادة النشر | لا يوجد قرص دائم | اربط قرصاً واضبط `VAT_DATA_DIR` |
| زر الشراء يعيد «بوابة الدفع ستُفعَّل قريباً» | البوابة غير مربوطة بعد (مقصود) | استخدم أكواد التفعيل |
| الكاميرا لا تعمل في قارئ QR | الموقع على HTTP | انشر على HTTPS |
| `502 Bad Gateway` من Nginx | الخدمة متوقفة أو المنفذ مختلف | `systemctl status saudi-vat-advisor` و`ss -ltnp | grep 3000` |
| «رمز الإدارة غير صحيح» | `ADMIN_TOKEN` مختلف أو مفقود | تحقق من متغير البيئة بعد إعادة التشغيل |

---

## 9. حدود النشر الحالية

- نسخة خادم واحدة والتخزين ملف JSON (لا يعمل على أكثر من replica). عند الحاجة للتوسع تُستبدل طبقة التخزين في `server/server.js` بقاعدة Postgres مع الحفاظ على نفس مسارات API.
- حدود المعدل في الذاكرة (تُصفَّر عند إعادة التشغيل).
- لا إرسال بريد (تحقق/استعادة كلمة مرور) — يتطلب مزود بريد.
- لا إصدار ثابت بلا خادم: الصفحات تُولَّد من `views/` على الخادم.
