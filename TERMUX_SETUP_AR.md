# تشغيل VELORA على Termux (Android)

## 1) تثبيت Node.js

```bash
pkg update && pkg upgrade
pkg install nodejs-lts
node -v
npm -v
```

يحتاج الخادم Node.js 22.5 أو أحدث بسبب استخدام `node:sqlite` المدمج. إذا كانت نسخة Node أقل من ذلك، حدّث حزمة Termux قبل المتابعة.

## 2) تجهيز الإعدادات

```bash
cd ~/VELORA/server
cp .env.example .env
```

افتح `.env` وعدّل القيم. على Termux المحلي غيّر هذه القيم تحديداً:

```env
NODE_ENV=development
DB_PATH=./data/velora.sqlite
DATA_DIR=./data
```

وعند النشر السحابي اترك مسارات `/var/data` كما في إعداد Render. لتوليد الأسرار محلياً:

```bash
node -e "const c=require('crypto'); console.log('SESSION_SECRET='+c.randomBytes(48).toString('base64url')); console.log('INVENTORY_ENCRYPTION_KEY='+c.randomBytes(32).toString('hex'))"
```

انسخ القيم إلى `.env` ولا ترسلها لأحد. احتفظ بنسخة آمنة من `INVENTORY_ENCRYPTION_KEY`؛ فقدان هذا المفتاح يمنع فك تشفير الأكواد الرقمية المخزنة.

## 3) تثبيت وتشغيل Backend

```bash
npm install
npm run check
npm test
npm start
```

اختبر الخادم من جلسة Termux أخرى:

```bash
curl http://127.0.0.1:3000/health
```

قاعدة البيانات تنشأ تلقائياً في `server/data/velora.sqlite` إذا استخدمت مسارات `.env.example` المحلية.

## 4) ربط تطبيق Android

1. انشر Backend على عنوان HTTPS عام.
2. أضف `https://appassets.androidplatform.net` إلى `CORS_ORIGIN`.
3. افتح تطبيق VELORA واضغط «إعداد رابط الخادم».
4. أدخل عنوان HTTPS الأساسي، مثال `https://your-api-host.example` دون `/` في النهاية.
5. سجّل الدخول عبر Discord.

التطبيق يمنع HTTP غير المشفر. تشغيل API محلياً على `http://127.0.0.1:3000` مفيد للاختبار من Termux، لكنه لا يكفي لربط WebView في النسخة الحالية. استخدم استضافة HTTPS أو نفق HTTPS موثوقاً للاختبار من التطبيق.

## 5) إعداد Discord

- أنشئ تطبيقاً في Discord Developer Portal.
- أضف رابط `DISCORD_REDIRECT_URI` حرفياً في OAuth2 Redirects.
- الصلاحيات المطلوبة في الكود: `identify` و `guilds.members.read`.
- أدخل `DISCORD_GUILD_ID` و `DISCORD_OWNER_ID` و `DISCORD_ADMIN_ROLE_IDS` في `.env`.
- لا تضع Discord Client Secret أو مفاتيح الخادم داخل Android APK.

## 6) Android APK

ملف Gradle Wrapper غير موجود في الأرشيف الأصلي، كما أن بيئة التسليم الحالية لا تحتوي Android SDK أو Gradle؛ لذلك لم يتم إنشاء APK جديد. لبناء التطبيق افتح مجلد المشروع في Android Studio مع Android SDK 35 وJDK 17، ثم نفّذ Build APK. راجع `local.properties` إذا كان مسار SDK مختلفاً عن مسار Termux المسجل فيه.

المسار المتوقع بعد نجاح البناء:

`app/build/outputs/apk/debug/app-debug.apk`

هذا المسار غير موجود في حزمة التسليم الحالية لأن ملف APK القديم كان مبنياً قبل التعديلات ولا ينبغي تقديمه كنسخة محدثة.
