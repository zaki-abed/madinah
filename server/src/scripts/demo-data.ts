// البيانات التجريبية لقاعدة التطوير فقط (npm run db:seed-demo). ليست جزءاً من الـ migrations.
// الحسابات هي حسابات لوحة «الحسابات والخزائن» في التصميم، بقيم وهمية واضحة أنها تجريبية.

import type { FormValues } from '../shared/accountTemplates.js';

export const DEMO_NOTE = 'بيانات تجريبية';

export const DEMO_MEMBERS = [
  { username: 'ahmad', name: 'أحمد' },
  { username: 'heba', name: 'هبة' },
  { username: 'zaki', name: 'زكي' },
];

/** الجهات الأساسية (تُعاد إن حُذفت)، بعملاتها بعد قرار 01/12/2026 (migration 0017). البنك العربي ليس منها: لا حساب للمكتب فيه. */
export const BUILTIN_PROVIDERS: [name: string, type: string, template: string, currencies: string[]][] = [
  ['بنك فلسطين', 'BANK', 'bank', ['ILS', 'USD', 'JOD']],
  ['PayPal', 'PAYPAL', 'paypal', ['USD', 'EUR']],
  ['KAST', 'CARD_APP', 'cardapp', []],
  ['nsave', 'CARD_APP', 'cardapp', []],
  ['Binance', 'USDT_PLATFORM', 'crypto', ['USDT']],
  ['Bybit', 'USDT_PLATFORM', 'crypto', ['USDT']],
  ['Kraken', 'USDT_PLATFORM', 'crypto', ['USDT']],
  ['Cash Plus', 'USDT_PLATFORM', 'crypto', ['USDT']],
  ['Vodafone Cash', 'EG_WALLET', 'vf', ['EGP']],
  ['InstaPay', 'EG_WALLET', 'ip', ['EGP']],
  ['JAWWAL Pay', 'PS_WALLET', 'plw', ['ILS']],
  ['PalPay', 'PS_WALLET', 'plw', ['ILS', 'USD', 'JOD']],
  ['Maalchat', 'PS_WALLET', 'plw', ['ILS', 'USD', 'JOD']],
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
  // ── منصات الدفع والتحويل
  { key: 'pp.office', provider: 'PayPal', name: 'حساب المكتب', responsible: 'ahmad', currencies: [['USD', '2500']], details: { email: 'demo.office@example.com', ppName: 'Demo Office', ppType: 'Business', country: 'فلسطين' }, documents: [{ type: 'جواز سفر', holder: 'أحمد', expiresInDays: 400, note: 'وثيقة تجريبية' }, { type: 'إثبات عنوان', holder: 'أحمد' }], note: 'ملاحظة تجريبية: حساب استقبال حوالات المكاتب.' },
  { key: 'pp.zaki', provider: 'PayPal', name: 'حساب زكي', responsible: 'heba', currencies: [['USD', '4180'], ['EUR', '300']], details: { email: 'demo.zaki@example.com', ppName: 'Demo Zaki', ppType: 'Personal', country: 'فلسطين' }, documents: [{ type: 'هوية', holder: 'زكي', expiresInDays: -30, note: 'وثيقة تجريبية منتهية' }] },
  { key: 'payoneer.office', provider: 'Payoneer', name: 'حساب المكتب', responsible: 'ahmad', currencies: [['USD', '750']], details: { email: 'demo.payoneer@example.com', holder: 'Demo Office' } },
  // ── تطبيقات البطاقات (بلا عملات ولا أرصدة)
  { key: 'kast.zaki', provider: 'KAST', name: 'حساب زكي', responsible: 'heba', currencies: [], details: { email: 'demo.kast1@example.com', holder: 'Demo Zaki', country: 'فلسطين' }, documents: [{ type: 'هوية', holder: 'زكي' }] },
  { key: 'kast.office', provider: 'KAST', name: 'حساب المكتب', responsible: 'ahmad', currencies: [], details: { email: 'demo.kast2@example.com', holder: 'Demo Office' } },
  { key: 'nsave.ahmad', provider: 'nsave', name: 'حساب أحمد', responsible: 'ahmad', currencies: [], details: { email: 'demo.nsave@example.com', holder: 'Demo Ahmad' } },
  // ── منصات USDT
  { key: 'bin.main', provider: 'Binance', name: 'الحساب الرئيسي', responsible: 'ahmad', currencies: [['USDT', '6000']], details: crypto(1), documents: [{ type: 'جواز سفر', holder: 'أحمد', expiresInDays: 40, note: 'وثيقة تجريبية تنتهي قريباً' }, { type: 'صورة سيلفي', holder: 'أحمد' }] },
  { key: 'bin.extra', provider: 'Binance', name: 'حساب إضافي', responsible: 'ahmad', currencies: [['USDT', '0']], status: 'CLOSED', details: crypto(2), note: 'ملاحظة تجريبية: حساب مغلق.' },
  { key: 'bybit', provider: 'Bybit', name: 'حساب Bybit', responsible: 'heba', currencies: [['USDT', '3000']], details: crypto(3) },
  { key: 'cp.wallet', provider: 'Cash Plus', name: 'محفظة Cash Plus', responsible: 'heba', currencies: [['USDT', '2000']], details: crypto(5) },
  { key: 'kraken', provider: 'Kraken', name: 'حساب Kraken', responsible: 'heba', currencies: [['USDT', '1500']], details: crypto(4) },
  // ── المحافظ المصرية
  { key: 'vf.ahmad', provider: 'Vodafone Cash', name: 'محفظة أحمد', responsible: 'ahmad', currencies: [['EGP', '30000']], details: { no: '01000000001', line: 'أحمد (تجريبي)' } },
  { key: 'vf.extra', provider: 'Vodafone Cash', name: 'محفظة إضافية', responsible: 'ahmad', currencies: [['EGP', '25000']], status: 'RESTRICTED', details: { no: '01000000002', line: 'اسم تجريبي' }, note: 'ملاحظة تجريبية: حساب مقيّد.' },
  { key: 'ip.one', provider: 'InstaPay', name: 'إنستاباي 1', responsible: 'heba', currencies: [['EGP', '30000']], details: { ipa: 'demo1@instapay', phone: '01000000003', ibBank_1: 'بنك تجريبي', ibHolder_1: 'اسم تجريبي', ibAcc_1: '0000000001', ibIban_1: egIban(1) } },
  // ── المحافظ الفلسطينية
  { key: 'jw.ahmad', provider: 'JAWWAL Pay', name: 'محفظة أحمد', responsible: 'ahmad', currencies: [['ILS', '8000']], details: wallet(1, 'أحمد') },
  { key: 'jw.karam', provider: 'JAWWAL Pay', name: 'محفظة كرم', responsible: 'heba', currencies: [['ILS', '5000']], details: wallet(2, 'كرم') },
  { key: 'palpay.ahmad', provider: 'PalPay', name: 'محفظة أحمد', responsible: 'ahmad', currencies: [['ILS', '6500'], ['USD', '1000']], status: 'FROZEN', details: wallet(3, 'أحمد'), note: 'ملاحظة تجريبية: حساب مجمّد.' },
  { key: 'maal.heba', provider: 'Maalchat', name: 'محفظة هبة', responsible: 'heba', currencies: [['ILS', '3000'], ['USD', '400'], ['JOD', '500']], details: wallet(4, 'هبة') },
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
/** نقل داخلي: المصدر والوجهة بنفس العملة، وعلى مسار مسموح بين الجهتين. */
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
  { daysAgo: 44, hour: 14, in: ['cp.wallet.USDT', '700', C(10)], out: ['bop.karam.USD', '690', C(10)], profit: ['10', 'USDT'] },
  { daysAgo: 43, hour: 11, in: ['maal.heba.ILS', '900', C(11)], out: ['ip.one.EGP', '11000', C(11)] },
  { daysAgo: 41, hour: 10, in: ['pp.office.USD', '2000', C(12)], out: ['bop.office.USD', '1900', C(12)], profit: ['100', 'USD'] },
  { daysAgo: 40, hour: 12, in: ['bop.heba.USD', '450', C(13)], out: ['jw.karam.ILS', '1650', C(13)], profit: ['4', 'USD'] },
  { daysAgo: 38, hour: 15, in: ['bybit.USDT', '1500', C(14)], out: ['kraken.USDT', '1470', C(14)], profit: ['30', 'USDT'] },
  { daysAgo: 36, hour: 9, in: ['bop.ahmad.ILS', '5500', C(15)] },
  { daysAgo: 35, hour: 13, out: ['bop.ahmad.ILS', '2400', C(16)] },
  { daysAgo: 33, hour: 11, in: ['pp.zaki.EUR', '150', C(17)], out: ['bop.heba.USD', '155', C(17)] },
  { daysAgo: 31, hour: 10, in: ['bop.karam.USD', '1000', C(18)], out: ['bin.main.USDT', '990', C(18)], profit: ['10', 'USDT'] },
  { daysAgo: 29, hour: 14, in: ['maal.heba.USD', '250', C(19)], out: ['vf.ahmad.EGP', '12000', C(19)], cancel: 'المستلم طلب الإلغاء' },
  { daysAgo: 27, hour: 12, in: ['bop.heba.ILS', '2200', C(20)], out: ['bop.heba.USD', '580', C(20)], profit: ['3', 'USD'] },
  { daysAgo: 25, hour: 9, in: ['pp.office.USD', '650', C(21)], out: ['bop.ahmad.USD', '615', C(21)], profit: ['35', 'USD'] },
  { daysAgo: 23, hour: 16, in: ['bin.main.USDT', '2000', C(22)], out: ['bop.karam.ILS', '7300', C(22)], profit: ['25', 'USDT'] },
  { daysAgo: 21, hour: 10, in: ['bop.office.USD', '900', C(23)], out: ['bop.office.USD', '880', C(24)], profit: ['20', 'USD'] },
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
  { daysAgo: 56, hour: 14, from: 'bop.karam.USD', to: 'bop.office.USD', amount: '1000' },
  { daysAgo: 51, hour: 10, from: 'bop.karam.ILS', to: 'bop.heba.ILS', amount: '5000' },
  { daysAgo: 45, hour: 12, from: 'bin.main.USDT', to: 'bybit.USDT', amount: '800', discount: '1' },
  { daysAgo: 39, hour: 9, from: 'maal.heba.ILS', to: 'jw.karam.ILS', amount: '1500', discount: '15' },
  { daysAgo: 30, hour: 15, from: 'bop.ahmad.ILS', to: 'jw.ahmad.ILS', amount: '2000' },
  { daysAgo: 24, hour: 11, from: 'bop.heba.USD', to: 'bop.karam.USD', amount: '700', cancel: 'حساب الوجهة خاطئ' },
  { daysAgo: 18, hour: 13, from: 'ip.one.EGP', to: 'vf.ahmad.EGP', amount: '3000', discount: '15' },
  { daysAgo: 10, hour: 10, from: 'cp.wallet.USDT', to: 'bin.main.USDT', amount: '1200', discount: '2' },
  { daysAgo: 4, hour: 12, from: 'kraken.USDT', to: 'bin.main.USDT', amount: '500', discount: '1' },
];

// ───────────── الزبائن وديونهم (المرحلة الرابعة) ─────────────
/** زبون تجريبي بديونه الافتتاحية: [العملة، المبلغ، قبل كم يوم]. */
export interface DemoCustomer {
  name: string;
  phone: string;
  work?: string;
  address?: string;
  notes?: string;
  /** الديون القديمة (ما قبل النظام، القاعدة 48): بالدولار أو الشيكل أو الدينار فقط. */
  legacy?: [currency: string, amount: string, daysAgo: number, note?: string][];
}

export const DEMO_CUSTOMERS: DemoCustomer[] = [
  { name: 'علاء منصور', phone: '+970 599 000 101', work: 'تجارة ملابس', address: 'غزة – الرمال', notes: 'زبون تجريبي، يسدّد على دفعات شهرية.', legacy: [['USD', '3200', 60], ['ILS', '2000', 40], ['JOD', '1000', 35]] },
  { name: 'سامر خليل', phone: '+970 597 000 102', work: 'مقاولات', address: 'خانيونس', legacy: [['USD', '700', 50]] },
  { name: 'ياسر أبو شعبان', phone: '+970 592 000 103', work: 'سوبرماركت', address: 'دير البلح', legacy: [['ILS', '8000', 20]] },
  { name: 'منى الحلو', phone: '+20 100 000 0104', work: 'تصميم أزياء', address: 'القاهرة – مدينة نصر' },
  { name: 'أبو محمد السقا', phone: '+970 599 000 105', work: 'مواد بناء', address: 'غزة – الشجاعية', legacy: [['USD', '10000', 120], ['JOD', '1000', 45]] },
  { name: 'خالد درويش', phone: '+970 599 000 106', work: 'محل أدوات منزلية', address: 'غزة – النصر', legacy: [['USD', '2500', 400]] },
  { name: 'هيثم الأغا', phone: '+970 595 000 107', work: 'نقل وشحن', address: 'خانيونس' },
];

/**
 * حوالة بدين أو سداد دين على زبون تجريبي. الدين بعملة ما سلّمناه (قرار 02/12/2026).
 *  - lend:  «لم نستلم شيئاً» (بلا paid) أو «استلمنا جزءاً» (مع paid بنفس العملة). total = المبلغ الكلي.
 *  - repay: سداد بنفس عملة الدين، بلا تسليم، على الدين القديم (legacy) أو المؤقت (temp، الافتراضي).
 */
export type DemoDebtOp = { daysAgo: number; hour: number; customer: string; cancel?: string } & (
  | { kind: 'lend'; out: [account: string, amount: string, party: string]; total: string; paid?: [account: string, amount: string]; rate?: string }
  | { kind: 'repay'; in: [account: string, amount: string]; debt?: 'temp' | 'legacy' }
);

export const DEMO_DEBT_OPS: DemoDebtOp[] = [
  { daysAgo: 30, hour: 11, customer: 'خالد درويش', kind: 'repay', in: ['bop.ahmad.USD', '200'], debt: 'legacy' },
  { daysAgo: 15, hour: 10, customer: 'أبو محمد السقا', kind: 'repay', in: ['bop.office.USD', '1000'], debt: 'legacy' },
  { daysAgo: 12, hour: 12, customer: 'علاء منصور', kind: 'lend', out: ['bop.karam.USD', '800', 'مستلم تجريبي 1'], total: '800' },
  { daysAgo: 10, hour: 14, customer: 'سامر خليل', kind: 'lend', out: ['bop.karam.USD', '500', 'مستلم تجريبي 2'], total: '500', paid: ['bop.heba.USD', '400'] },
  { daysAgo: 9, hour: 15, customer: 'منى الحلو', kind: 'lend', out: ['vf.ahmad.EGP', '5000', 'مستلم تجريبي 3'], total: '5000', rate: '50' },
  { daysAgo: 8, hour: 9, customer: 'علاء منصور', kind: 'repay', in: ['bop.ahmad.USD', '300'], debt: 'legacy' },
  { daysAgo: 6, hour: 13, customer: 'ياسر أبو شعبان', kind: 'repay', in: ['bop.ahmad.ILS', '500'], debt: 'legacy' },
  { daysAgo: 5, hour: 16, customer: 'علاء منصور', kind: 'repay', in: ['bop.ahmad.USD', '500'], cancel: 'سُجّلت على الزبون الخطأ' },
  { daysAgo: 4, hour: 10, customer: 'سامر خليل', kind: 'repay', in: ['bop.ahmad.USD', '100'] },
  { daysAgo: 6, hour: 12, customer: 'خالد درويش', kind: 'lend', out: ['bop.karam.USD', '300', 'مستلم تجريبي 4'], total: '300' },
  { daysAgo: 2, hour: 11, customer: 'ياسر أبو شعبان', kind: 'lend', out: ['bop.karam.USD', '250', 'مستلم تجريبي 5'], total: '250', paid: ['bop.heba.USD', '50'] },
];

// ───────────── المكاتب ─────────────
/** مكتب تجريبي: الرصيد الافتتاحي موجب = له، سالب = عليه. اسم المكتب الأول بقرار 02/12/2026. */
export const DEMO_OFFICES: { name: string; phone: string; currency: string; pct: string; opening: string; openingDaysAgo: number }[] = [
  { name: 'محمد أبو حامدة', phone: '+970 599 000 201', currency: 'USD', pct: '7', opening: '1485', openingDaysAgo: 45 },
  { name: 'أبو كريم – مكتب القاسم', phone: '+970 592 000 202', currency: 'USD', pct: '0', opening: '-200', openingDaysAgo: 45 },
  { name: 'مكتب الأمل', phone: '+970 595 000 203', currency: 'USD', pct: '3', opening: '0', openingDaysAgo: 12 },
];

/**
 * حوالة مكتب تجريبية (4د-2)، كما يسجّلها نموذج الحوالة:
 *  - in فقط:   «حوّل لنا مبلغاً» وكله يُضاف لرصيده (العمولة عبر PayPal فقط).
 *  - in و out: حوّل لنا وسلّمنا منه. المستلم null = المكتب نفسه.
 *  - out فقط:  خصم من رصيده لدينا.
 *  - rate:     سعر الصرف عند التسليم بغير عملة المكتب (الدولار)، و inRate عند الاستلام بغيرها.
 */
export interface DemoOfficeOp {
  daysAgo: number;
  hour: number;
  office: string;
  in?: [account: string, amount: string];
  out?: [account: string, amount: string, party: string | null];
  rate?: string;
  inRate?: string;
  cancel?: string;
}

export const DEMO_OFFICE_OPS: DemoOfficeOp[] = [
  { daysAgo: 20, hour: 11, office: 'محمد أبو حامدة', in: ['pp.zaki.USD', '1898'] },
  { daysAgo: 14, hour: 12, office: 'محمد أبو حامدة', out: ['bop.ahmad.USD', '1000', null] },
  { daysAgo: 6, hour: 10, office: 'محمد أبو حامدة', in: ['pp.zaki.USD', '1500'], out: ['bop.karam.USD', '600', 'يوسف النجار'] },
  { daysAgo: 3, hour: 15, office: 'محمد أبو حامدة', in: ['pp.office.USD', '400'], cancel: 'حوالة مكررة' },
  { daysAgo: 2, hour: 13, office: 'محمد أبو حامدة', out: ['vf.ahmad.EGP', '5000', 'مستلم في القاهرة'], rate: '50' },
  { daysAgo: 18, hour: 10, office: 'أبو كريم – مكتب القاسم', out: ['bin.main.USDT', '2000', null], rate: '1' },
  { daysAgo: 9, hour: 11, office: 'أبو كريم – مكتب القاسم', in: ['kraken.USDT', '1500'], inRate: '1' },
  { daysAgo: 2, hour: 9, office: 'أبو كريم – مكتب القاسم', in: ['bin.main.USDT', '400'], inRate: '1.002' },
  { daysAgo: 8, hour: 10, office: 'مكتب الأمل', in: ['pp.office.USD', '650'] },
  { daysAgo: 4, hour: 12, office: 'مكتب الأمل', out: ['bop.karam.ILS', '2000', null], rate: '3.25' },
];
