'use strict';
/**
 * Subscription plans — Saudi VAT Advisor
 * Free first period: every new account starts on `trial` (30 days by default,
 * override with TRIAL_DAYS env). After trial ends the account falls back to
 * the limited `free` plan until a paid plan (pro/business) is activated
 * via payment gateway (future) or an admin activation code.
 */
const PLANS = {
  free: {
    key: 'free', name: 'المجانية الأساسية', tagline: 'للبدء والتعرف على النظام',
    monthlySAR: 0, yearlySAR: 0,
    limits: { companies: 1, invoiceAuditsPerMonth: 10, lettersPerMonth: 3, returnsPerMonth: 2 },
    features: ['حاسبات الضريبة والاحتساب العكسي والخصم النسبي', 'شركة واحدة', 'حفظ محلي على المتصفح', 'أدلة وغرامات ومواعيد'],
  },
  trial: {
    key: 'trial', name: 'التجريبية المجانية', tagline: 'مجاني 30 يوماً من إنشاء الحساب — كل الأدوات',
    monthlySAR: 0, yearlySAR: 0,
    limits: { companies: 1, invoiceAuditsPerMonth: 100, lettersPerMonth: 50, returnsPerMonth: 20 },
    features: ['كل أدوات الإقرار والتدقيق والخطابات والأدوات', 'شركة واحدة محفوظة سحابياً', 'فريق بأدوار وصلاحيات', 'مزامنة بين أجهزتك'],
  },
  pro: {
    key: 'pro', name: 'الاحترافية Pro', tagline: 'للمنشآت الصغيرة والمتوسطة النشطة',
    monthlySAR: 99, yearlySAR: 990,
    limits: { companies: 3, invoiceAuditsPerMonth: 1000, lettersPerMonth: 500, returnsPerMonth: 200 },
    features: ['حتى 3 شركات', 'أولوية الحفظ والمزامنة السحابية الكاملة', 'سجل كامل للإقرارات والفواتير المدققة والخطابات', 'تنبيهات المواعيد والغرامات'],
  },
  business: {
    key: 'business', name: 'الأعمال Business', tagline: 'للشركات الكبيرة والمكاتب المحاسبية',
    monthlySAR: 249, yearlySAR: 2490,
    limits: { companies: 999, invoiceAuditsPerMonth: 99999, lettersPerMonth: 99999, returnsPerMonth: 99999 },
    features: ['شركات غير محدودة', 'تقارير مجمعة وتصدير', 'فريق بأدوار وصلاحيات', 'دعم أولوية'],
  },
};

function effectivePlan(user, now = Date.now()) {
  if (!user) return PLANS.free;
  if ((user.plan === 'pro' || user.plan === 'business') && user.planExpiresAt && user.planExpiresAt > now) {
    return PLANS[user.plan];
  }
  if (user.trialEndsAt && user.trialEndsAt > now) return PLANS.trial;
  return PLANS.free;
}

module.exports = { PLANS, effectivePlan };
