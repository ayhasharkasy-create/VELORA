VELORA — DIGITAL MARKETPLACE
=============================

المشروع يحتوي على تطبيق Android (WebView) وواجهة متجر عربية/إنجليزية وBackend Node.js/SQLite.

البدء السريع:
1. افتح server/.env.example وانسخه إلى server/.env ثم أدخل إعدادات Discord والاستضافة والتحويل.
2. أنشئ SESSION_SECRET ومفتاح INVENTORY_ENCRYPTION_KEY (64 خانة hex).
3. شغّل Backend من مجلد server: npm install ثم npm run check ثم npm start.
4. انشر Backend على HTTPS.
5. في تطبيق Android اضغط «إعداد رابط الخادم» وأدخل عنوان HTTPS المنشور.
6. أضف CORS origin: https://appassets.androidplatform.net في إعدادات الخادم.
7. سجّل الدخول عبر Discord، ثم أضف مخزون الأكواد من لوحة Owner قبل فتح بيع المنتجات الرقمية.

ملاحظات مهمة:
- الأسعار الابتدائية مبدئية ويجب مراجعتها وتحديثها من Owner.
- عملة المتجر الافتراضية LYD.
- الدفع تحويل يدوي يتطلب مراجعة بشرية؛ لا يوجد ربط مصرفي تلقائي.
- لا تضع أسرار Discord أو مفاتيح الخادم داخل APK.
- احفظ نسخة احتياطية من قاعدة البيانات ومفتاح التشفير معاً.
- راجع server/README_SERVER.md لتفاصيل API والنشر.
