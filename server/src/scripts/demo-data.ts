// البيانات التجريبية لقاعدة التطوير فقط (npm run db:seed-demo). ليست جزءاً من الـ migrations.
// الحسابات هي حسابات لوحة «الحسابات والخزائن» في التصميم، بقيم وهمية واضحة أنها تجريبية.

import type { FormValues } from '../shared/accountTemplates.js';

export const DEMO_NOTE = 'بيانات تجريبية';

export const DEMO_MEMBERS = [
  { username: 'ahmad', name: 'أحمد' },
  { username: 'heba', name: 'هبة' },
  { username: 'zaki', name: 'زكي' },
];

/** الجهات الأربع عشرة الأساسية (تُعاد إن حُذفت)، كما في migration 0010. */
export const BUILTIN_PROVIDERS: [name: string, type: string, template: string, currencies: string[]][] = [
  ['بنك فلسطين', 'BANK', 'bank', ['ILS', 'USD', 'JOD']],
  ['البنك العربي', 'BANK', 'bank', ['ILS', 'USD', 'JOD']],
  ['PayPal', 'PAYPAL', 'paypal', ['USD', 'EUR']],
  ['Cash Plus', 'PAYMENT_PLATFORM', 'emi', ['USD', 'JOD', 'EUR']],
  ['KAST', 'CARD_APP', 'cardapp', []],
  ['nsave', 'CARD_APP', 'cardapp', []],
  ['Binance', 'USDT_PLATFORM', 'crypto', ['USDT']],
  ['Bybit', 'USDT_PLATFORM', 'crypto', ['USDT']],
  ['Kraken', 'USDT_PLATFORM', 'crypto', ['USDT']],
  ['Vodafone Cash', 'EG_WALLET', 'vf', ['EGP']],
  ['InstaPay', 'EG_WALLET', 'ip', ['EGP']],
  ['JAWWAL Pay', 'PS_WALLET', 'plw', ['ILS', 'USD']],
  ['PalPay', 'PS_WALLET', 'plw', ['ILS', 'USD']],
  ['Maalchat', 'PS_WALLET', 'plw', ['ILS', 'USD']],
];

/** جهات إضافية: اثنتان بلا حسابات (لتجربة الحذف)، وواحدة تُوقَف وعليها حساب. */
export const EXTRA_PROVIDERS: { name: string; type: string; template: string; currencies: string[]; stopped?: boolean }[] = [
  { name: 'بنك القدس', type: 'BANK', template: 'bank', currencies: ['ILS', 'USD'] },
  { name: 'Wise', type: 'PAYMENT_PLATFORM', template: 'emi', currencies: ['USD', 'EUR'] },
  { name: 'Payoneer', type: 'PAYMENT_PLATFORM', template: 'emi', currencies: ['USD', 'EUR'], stopped: true },
];

export interface DemoAccount {
  /** مفتاح داخلي تشير إليه الحركات: «key.USD». */
  key: string;
  provider: string;
  name: string;
  /** اسم الدخول للمسؤول عنه: أحمد أو هبة. */
  responsible: 'ahmad' | 'heba';
  currencies: [currency: string, initialBalance: string][];
  status?: 'RESTRICTED' | 'FROZEN' | 'CLOSED';
  details: FormValues;
  documents?: { type: string; holder: string; expiresInDays?: number; note?: string }[];
  note?: string;
}

const iban = (n: number) => `PS00DEMO${String(n).padStart(21, '0')}`;
const egIban = (n: number) => `EG${String(n).padStart(27, '0')}`;
const tron = (n: number) => `TDEMo${'x'.repeat(28)}${n}`; // T + 33 خانة: صيغة TRC20 صحيحة وقيمة وهمية
const bank = (n: number, holder: string, currencies: string[]): FormValues => ({
  branch: 'فرع تجريبي',
  acctType: 'جاري',
  holder: `${holder} (تجريبي)`,
  accNo: String(n).padStart(7, '0'),
  swift: 'DEMOPS22',
  ...Object.fromEntries(currencies.map((c, i) => [`iban_${c}`, iban(n * 10 + i)])),
});
const wallet = (n: number, holder: string): FormValues => ({ no: `059${String(n).padStart(7, '0')}`, holder: `${holder} (تجريبي)` });
const crypto = (n: number): FormValues => ({
  uid: String(n).padStart(9, '0'),
  email: `demo.crypto${n}@example.com`,
  nets: ['TRC20'],
  addr_TRC20: tron(n),
});

export const DEMO_ACCOUNTS: DemoAccount[] = [
  // ── البنوك
  { key: 'bop.ahmad', provider: 'بنك فلسطين', name: 'حساب أحمد', responsible: 'ahmad', currencies: [['USD', '10000'], ['ILS', '40000']], details: bank(1, 'أحمد', ['USD', 'ILS']), note: 'ملاحظة تجريبية: الحساب الرئيسي لحوالات الشيكل.' },
  { key: 'bop.karam', provider: 'بنك فلسطين', name: 'حساب كرم', responsible: 'heba', currencies: [['ILS', '30000'], ['USD', '8500']], details: bank(2, 'كرم', ['ILS', 'USD']) },
  { key: 'bop.heba', provider: 'بنك فلسطين', name: 'حساب هبة', responsible: 'heba', currencies: [['ILS', '30000'], ['USD', '6000']], details: bank(3, 'هبة', ['ILS', 'USD']) },
  { key: 'bop.office', provider: 'بنك فلسطين', name: 'حساب المكتب', responsible: 'ahmad', currencies: [['USD', '3200']], details: bank(4, 'مكتب المدينة', ['USD']), documents: [{ type: 'سجل تجاري', holder: 'مكتب المدينة', note: 'وثيقة تجريبية' }] },
  { key: 'arab.office', provider: 'البنك العربي', name: 'حساب المكتب', responsible: 'ahmad', currencies: [['USD', '2000']], details: bank(5, 'مكتب المدينة', ['USD']) },
  // ── منصات الدفع والتحويل
  { key: 'pp.office', provider: 'PayPal', name: 'حساب المكتب', responsible: 'ahmad', currencies: [['USD', '2500']], details: { email: 'demo.office@example.com', ppName: 'Demo Office', ppType: 'Business', country: 'فلسطين' }, documents: [{ type: 'جواز سفر', holder: 'أحمد', expiresInDays: 400, note: 'وثيقة تجريبية' }, { type: 'إثبات عنوان', holder: 'أحمد' }], note: 'ملاحظة تجريبية: حساب استقبال حوالات المكاتب.' },
  { key: 'pp.zaki', provider: 'PayPal', name: 'حساب زكي', responsible: 'heba', currencies: [['USD', '4180'], ['EUR', '300']], details: { email: 'demo.zaki@example.com', ppName: 'Demo Zaki', ppType: 'Personal', country: 'فلسطين' }, documents: [{ type: 'هوية', holder: 'زكي', expiresInDays: -30, note: 'وثيقة تجريبية منتهية' }] },
  { key: 'cp.wallet', provider: 'Cash Plus', name: 'محفظة Cash Plus', responsible: 'heba', currencies: [['USD', '0'], ['JOD', '2000']], details: { email: 'demo.cashplus@example.com', holder: 'Demo Office' } },
  { key: 'payoneer.office', provider: 'Payoneer', name: 'حساب المكتب', responsible: 'ahmad', currencies: [['USD', '750']], details: { email: 'demo.payoneer@example.com', holder: 'Demo Office' } },
  // ── تطبيقات البطاقات (بلا عملات ولا أرصدة)
  { key: 'kast.zaki', provider: 'KAST', name: 'حساب زكي', responsible: 'heba', currencies: [], details: { email: 'demo.kast1@example.com', holder: 'Demo Zaki', country: 'فلسطين' }, documents: [{ type: 'هوية', holder: 'زكي' }] },
  { key: 'kast.office', provider: 'KAST', name: 'حساب المكتب', responsible: 'ahmad', currencies: [], details: { email: 'demo.kast2@example.com', holder: 'Demo Office' } },
  { key: 'nsave.ahmad', provider: 'nsave', name: 'حساب أحمد', responsible: 'ahmad', currencies: [], details: { email: 'demo.nsave@example.com', holder: 'Demo Ahmad' } },
  // ── منصات USDT
  { key: 'bin.main', provider: 'Binance', name: 'الحساب الرئيسي', responsible: 'ahmad', currencies: [['USDT', '6000']], details: crypto(1), documents: [{ type: 'جواز سفر', holder: 'أحمد', expiresInDays: 40, note: 'وثيقة تجريبية تنتهي قريباً' }, { type: 'صورة سيلفي', holder: 'أحمد' }] },
  { key: 'bin.extra', provider: 'Binance', name: 'حساب إضافي', responsible: 'ahmad', currencies: [['USDT', '0']], status: 'CLOSED', details: crypto(2), note: 'ملاحظة تجريبية: حساب مغلق.' },
  { key: 'bybit', provider: 'Bybit', name: 'حساب Bybit', responsible: 'heba', currencies: [['USDT', '3000']], details: crypto(3) },
  { key: 'kraken', provider: 'Kraken', name: 'حساب Kraken', responsible: 'heba', currencies: [['USDT', '1500']], details: crypto(4) },
  // ── المحافظ المصرية
  { key: 'vf.ahmad', provider: 'Vodafone Cash', name: 'محفظة أحمد', responsible: 'ahmad', currencies: [['EGP', '30000']], details: { no: '01000000001', line: 'أحمد (تجريبي)' } },
  { key: 'vf.extra', provider: 'Vodafone Cash', name: 'محفظة إضافية', responsible: 'ahmad', currencies: [['EGP', '25000']], status: 'RESTRICTED', details: { no: '01000000002', line: 'اسم تجريبي' }, note: 'ملاحظة تجريبية: حساب مقيّد.' },
  { key: 'ip.one', provider: 'InstaPay', name: 'إنستاباي 1', responsible: 'heba', currencies: [['EGP', '15000']], details: { ipa: 'demo1@instapay', phone: '01000000003', ibBank_1: 'بنك تجريبي', ibHolder_1: 'اسم تجريبي', ibAcc_1: '0000000001', ibIban_1: egIban(1) } },
  // ── المحافظ الفلسطينية
  { key: 'jw.ahmad', provider: 'JAWWAL Pay', name: 'محفظة أحمد', responsible: 'ahmad', currencies: [['ILS', '8000'], ['USD', '1500']], details: wallet(1, 'أحمد') },
  { key: 'jw.karam', provider: 'JAWWAL Pay', name: 'محفظة كرم', responsible: 'heba', currencies: [['ILS', '5000'], ['USD', '600']], details: wallet(2, 'كرم') },
  { key: 'palpay.ahmad', provider: 'PalPay', name: 'محفظة أحمد', responsible: 'ahmad', currencies: [['ILS', '6500'], ['USD', '1000']], status: 'FROZEN', details: wallet(3, 'أحمد'), note: 'ملاحظة تجريبية: حساب مجمّد.' },
  { key: 'maal.heba', provider: 'Maalchat', name: 'محفظة هبة', responsible: 'heba', currencies: [['ILS', '3000'], ['USD', '400']], details: wallet(4, 'هبة') },
];

/** حوالة: [قبل كم يوم، الساعة، دخول؟، خروج؟، ربح؟، سبب الإلغاء؟]. الحساب «key.CUR». */
export interface DemoTransfer {
  daysAgo: number;
  hour: number;
  in?: [account: string, amount: string, party: string];
  out?: [account: string, amount: string, party: string];
  profit?: [amount: string, currency: 'USD' | 'USDT'];
  cancel?: string;
}
/** نقل داخلي: المصدر والوجهة بنفس العملة. */
export interface DemoInternal {
  daysAgo: number;
  hour: number;
  from: string;
  to: string;
  amount: string;
  discount?: string;
  cancel?: string;
}

const C = (n: number) => `عميل تجريبي ${n}`;

export const DEMO_TRANSFERS: DemoTransfer[] = [
  { daysAgo: 58, hour: 10, in: ['bop.ahmad.USD', '500', C(1)], out: ['bop.ahmad.ILS', '1850', C(1)], profit: ['5', 'USD'] },
  { daysAgo: 57, hour: 12, in: ['pp.office.USD', '1200', C(2)], out: ['bop.karam.USD', '1140', C(2)], profit: ['60', 'USD'] },
  { daysAgo: 55, hour: 9, in: ['bin.main.USDT', '1000', C(3)], out: ['bybit.USDT', '950', C(3)], profit: ['50', 'USDT'] },
  { daysAgo: 54, hour: 15, in: ['bop.heba.ILS', '3600', C(4)], out: ['bop.heba.USD', '950', C(4)] },
  { daysAgo: 52, hour: 11, in: ['jw.ahmad.ILS', '1200', C(5)], out: ['vf.ahmad.EGP', '15000', C(5)], profit: ['8', 'USD'] },
  { daysAgo: 50, hour: 13, in: ['pp.zaki.USD', '800', C(6)], out: ['bop.office.USD', '760', C(6)], profit: ['40', 'USD'] },
  { daysAgo: 49, hour: 10, in: ['bop.karam.ILS', '7400', C(7)], out: ['bin.main.USDT', '1950', C(7)], profit: ['20', 'USDT'] },
  { daysAgo: 47, hour: 16, in: ['bop.ahmad.USD', '300', C(8)], out: ['bop.ahmad.ILS', '1100', C(8)], cancel: 'أُدخلت مرتين بالخطأ' },
  { daysAgo: 46, hour: 9, in: ['kraken.USDT', '600', C(9)], out: ['bop.ahmad.USD', '590', C(9)], profit: ['10', 'USDT'] },
  { daysAgo: 44, hour: 14, in: ['cp.wallet.JOD', '500', C(10)], out: ['bop.karam.USD', '690', C(10)] },
  { daysAgo: 43, hour: 11, in: ['maal.heba.ILS', '900', C(11)], out: ['ip.one.EGP', '11000', C(11)] },
  { daysAgo: 41, hour: 10, in: ['pp.office.USD', '2000', C(12)], out: ['bop.office.USD', '1900', C(12)], profit: ['100', 'USD'] },
  { daysAgo: 40, hour: 12, in: ['bop.heba.USD', '450', C(13)], out: ['jw.karam.ILS', '1650', C(13)], profit: ['4', 'USD'] },
  { daysAgo: 38, hour: 15, in: ['bybit.USDT', '1500', C(14)], out: ['kraken.USDT', '1470', C(14)], profit: ['30', 'USDT'] },
  { daysAgo: 36, hour: 9, in: ['bop.ahmad.ILS', '5500', C(15)] },
  { daysAgo: 35, hour: 13, out: ['bop.ahmad.ILS', '2400', C(16)] },
  { daysAgo: 33, hour: 11, in: ['pp.zaki.EUR', '150', C(17)], out: ['bop.heba.USD', '155', C(17)] },
  { daysAgo: 31, hour: 10, in: ['bop.karam.USD', '1000', C(18)], out: ['bin.main.USDT', '990', C(18)], profit: ['10', 'USDT'] },
  { daysAgo: 29, hour: 14, in: ['jw.ahmad.USD', '250', C(19)], out: ['vf.ahmad.EGP', '12000', C(19)], cancel: 'المستلم طلب الإلغاء' },
  { daysAgo: 27, hour: 12, in: ['bop.heba.ILS', '2200', C(20)], out: ['bop.heba.USD', '580', C(20)], profit: ['3', 'USD'] },
  { daysAgo: 25, hour: 9, in: ['pp.office.USD', '650', C(21)], out: ['bop.ahmad.USD', '615', C(21)], profit: ['35', 'USD'] },
  { daysAgo: 23, hour: 16, in: ['bin.main.USDT', '2000', C(22)], out: ['bop.karam.ILS', '7300', C(22)], profit: ['25', 'USDT'] },
  { daysAgo: 21, hour: 10, in: ['arab.office.USD', '900', C(23)], out: ['arab.office.USD', '880', C(24)], profit: ['20', 'USD'] },
  { daysAgo: 19, hour: 11, in: ['maal.heba.USD', '200', C(25)], out: ['maal.heba.ILS', '730', C(25)] },
  { daysAgo: 16, hour: 13, in: ['bop.ahmad.ILS', '3600', C(26)], out: ['bop.ahmad.USD', '970', C(26)], profit: ['6', 'USD'] },
  { daysAgo: 14, hour: 15, in: ['kraken.USDT', '400', C(27)], out: ['bybit.USDT', '395', C(27)], cancel: 'مبلغ خاطئ' },
  { daysAgo: 12, hour: 10, in: ['pp.zaki.USD', '1100', C(28)], out: ['bop.karam.USD', '1045', C(28)], profit: ['55', 'USD'] },
  { daysAgo: 9, hour: 12, in: ['jw.karam.ILS', '1500', C(29)], out: ['ip.one.EGP', '9000', C(29)], profit: ['7', 'USD'] },
  { daysAgo: 7, hour: 9, in: ['bop.heba.USD', '700', C(30)], out: ['bin.main.USDT', '690', C(30)], profit: ['10', 'USDT'] },
  { daysAgo: 5, hour: 14, in: ['bop.office.USD', '1300', C(31)], out: ['bop.ahmad.ILS', '4750', C(31)], profit: ['12', 'USD'] },
  { daysAgo: 3, hour: 11, in: ['bybit.USDT', '600', C(32)], out: ['bin.main.USDT', '585', C(32)], profit: ['15', 'USDT'] },
  { daysAgo: 2, hour: 16, in: ['pp.office.USD', '500', C(33)], out: ['bop.heba.USD', '475', C(33)], profit: ['25', 'USD'] },
  { daysAgo: 1, hour: 10, in: ['bop.ahmad.ILS', '3600', C(34)], out: ['bop.ahmad.USD', '975', C(34)], profit: ['5', 'USD'] },
  { daysAgo: 1, hour: 13, in: ['bin.main.USDT', '1000', C(35)], out: ['bybit.USDT', '950', C(35)], profit: ['50', 'USDT'] },
];

export const DEMO_INTERNALS: DemoInternal[] = [
  { daysAgo: 56, hour: 14, from: 'pp.office.USD', to: 'bop.office.USD', amount: '1000', discount: '20' },
  { daysAgo: 51, hour: 10, from: 'bop.karam.ILS', to: 'bop.heba.ILS', amount: '5000' },
  { daysAgo: 45, hour: 12, from: 'bin.main.USDT', to: 'bybit.USDT', amount: '800', discount: '1' },
  { daysAgo: 39, hour: 9, from: 'pp.zaki.USD', to: 'bop.ahmad.USD', amount: '1500', discount: '30' },
  { daysAgo: 30, hour: 15, from: 'bop.ahmad.ILS', to: 'jw.ahmad.ILS', amount: '2000' },
  { daysAgo: 24, hour: 11, from: 'bop.heba.USD', to: 'bop.karam.USD', amount: '700', cancel: 'حساب الوجهة خاطئ' },
  { daysAgo: 18, hour: 13, from: 'vf.ahmad.EGP', to: 'ip.one.EGP', amount: '8000', discount: '15' },
  { daysAgo: 10, hour: 10, from: 'pp.office.USD', to: 'bop.office.USD', amount: '1200', discount: '24' },
  { daysAgo: 4, hour: 12, from: 'kraken.USDT', to: 'bin.main.USDT', amount: '500', discount: '1' },
];
