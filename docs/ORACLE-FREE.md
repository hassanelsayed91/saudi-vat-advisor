# استضافة مجانية مستقرة — Oracle Cloud Always Free (VPS)

الخيار المجاني الدائم الوحيد الذي يناسب هذا التطبيق: خادم VPS حقيقي بقرص دائم،
لأن التطبيق خادم Node يكتب قاعدة `db.json` على القرص (Render المجاني يمسح الملفات
عند كل إيقاف، وVercel/Cloudflare Workers بلا تخزين دائم).

## المواصفات المجانية (Always Free — مدى الحياة داخل حدود الاستخدام)
- **Ampere A1 (ARM)**: حتى 2 OCPU + 12GB RAM شهرياً (1,500 OCPU-hour / 9,000 GB-hour)
- أو **AMD Micro**: حتى نسختين × 1GB RAM (تطبيقنا خفيف صفر تبعيات ويعمل على 1GB)
- **200GB** تخزين (يشمل قرص الإقلاع)، 10TB نقل بيانات شهرياً
- إنشاء النسخة في **المنطقة الرئيسية (Home Region)** فقط — اخترها بعناية عند التسجيل
- التسجيل يتطلب بطاقة للتحقق من الهوية (حجز مؤقت يُلغى؛ لا خصم ما دمت داخل الحدود المجانية)
- قد تظهر رسالة «Out of host capacity» عند إنشاء ARM — جرّب أوقاتاً مختلفة أو منطقة توافر أخرى، أو ابدأ بـ AMD Micro

> تنبيهات الاستقرار: أوراكل قد تستعيد النسخ «الخاملة» بعد 7 أيام من انعدام الاستخدام،
> والحسابات الخاملة 30 يوماً قد تُعلّق. حافظ على نشاط دوري (ping لفحص الصحة) وسجّل دخولك شهرياً.

## خطوات النشر
1. أنشئ حساباً في https://www.oracle.com/cloud/free/ واختر Home Region قريبة (مثلاً جدة/دبي إن توفرت السعة).
2. أنشئ Instance: الشكل `VM.Standard.A1.Flex` ‏(2 OCPU / 12GB) بصورة Ubuntu، أو `VM.Standard.E2.1.Micro`.
3. في Networking افتح المنفذين 80 و443 (قواعد الأمان VCN + جدار نظام التشغيل).
4. عبر SSH:
   ```bash
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
   git clone https://github.com/hassanelsayed91/saudi-vat-advisor.git app
   cd app
   cp .env.example .env   # ضع ADMIN_TOKEN طويلاً عشوائياً
   # عدّل Caddyfile: استبدل vat.example.com بنطاقك (DNS من نوع A إلى IP الخادم)
   docker compose up -d --build
   ```
5. بدون نطاق بعد؟ استخدم **Cloudflare Tunnel** بدل Caddy: انقل النطاق إلى Cloudflare (مجاني) ثم
   `cloudflared tunnel run` إلى `localhost:3000` — تحصل على HTTPS مجاني دون فتح منافذ.
6. انسخ احتياطياً دورياً: `node scripts/backup.js` (يُفضّل بجدولة cron أسبوعية).

## بدائل إذا لم تتوفر سعة Oracle
- **Hetzner CX22** (~€4.5/شهر): الأرخص موثوقية كاملة بنفس Docker Compose.
- **Render Starter** (~$7/شهر + قرص): أسرع نشر (Blueprint جاهز) لكنه مدفوع.
- Render المجاني **غير مناسب للإنتاج**: نوم بعد 15 دقيقة + فقدان `db.json` عند كل إعادة تشغيل.
