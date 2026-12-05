import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { requireAuth } from './auth.js';
import type { Pool } from './db.js';
import { formatAmount } from './money.js';
import { TEMPLATES, linkedIds, type Field, type FormValues, type TemplateKey } from './shared/accountTemplates.js';

// «سجل التعديلات» في صفحة الحساب (القرار 30 في 05/12/2026): كل تعديل بعد إضافة الحساب، بتاريخه،
// وما عُدِّل، والقيمة السابقة ← الجديدة، ومن عدّل. يُركَّب وقت العرض من سجل التدقيق (audit_logs)
// الذي تملؤه القاعدة نفسها، فلا جدول جديد ولا شيء يُحذف منه.

const STATUS_LABEL: Record<string, string> = { ACTIVE: 'نشط', RESTRICTED: 'مقيّد', FROZEN: 'مجمّد', CLOSED: 'مغلق' };
const FEATURES: [column: string, name: string][] = [
  ['supports_documents', 'الوثائق'],
  ['supports_limits', 'الليميت'],
  ['supports_cards', 'البطاقات والربط'],
];

const fail = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });

/** تسمية حقل من «بيانات الحساب» كما تظهر في صفحة الحساب (تختلف قليلاً عن نموذج الإضافة). */
export function detailLabel(field: Field, suffix = ''): string {
  if (field.k === 'iban_JOD') return 'IBAN الدينار';
  if (field.k.startsWith('addr_')) return `عنوان الإيداع USDT · ${field.k.slice(5)}`;
  return field.label + suffix;
}

/** تسميات مفاتيح بيانات الحساب حسب قالب جهته. */
function labelsOf(template: TemplateKey, details: FormValues, currencies: string[]): Map<string, string> {
  const labels = new Map<string, string>();
  const linked = template === 'ip' ? linkedIds(details) : [];
  for (const group of TEMPLATES[template].ident(details, currencies, linked)) {
    const index = group.title ? /(\d+)$/.exec(group.title)?.[1] : undefined;
    const suffix = index && linked.length > 1 ? ` ${index}` : '';
    for (const field of group.fields) labels.set(field.k, detailLabel(field, suffix));
  }
  return labels;
}

const shown = (value: unknown): string => {
  const text = Array.isArray(value) ? value.join('، ') : String(value ?? '').trim();
  return text || '—';
};
const dateOnly = (value: unknown): string => {
  const iso = String(value ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : '—';
};
const arrow = (before: string, after: string) => `${before} ← ${after}`;

export interface AccountChange {
  /** DD/MM/YYYY بتوقيت القدس. */
  date: string;
  time: string;
  what: string;
  detail: string;
  by: string;
}

type Json = Record<string, unknown>;

export async function accountChanges(pool: Pool, id: string): Promise<AccountChange[] | null> {
  const account = await pool.query<{ created_at: Date; template: TemplateKey }>(
    'SELECT a.created_at, p.template FROM accounts a JOIN providers p ON p.id = a.provider_id WHERE a.id = $1',
    [id],
  );
  if (!account.rows[0]) return null;
  const createdAt = account.rows[0].created_at.getTime();
  const template = account.rows[0].template;

  const [audits, users, providers, currencies] = await Promise.all([
    // تعديلات النظام نفسه (بلا مستخدم، مثل دمج الملاحظات في 0032) ليست تعديلاً من أحد فلا تظهر
    pool.query<{ date: string; time: string; at: Date; by: string; action: string; entity: string; before: Json | null; after: Json | null }>(
      `SELECT to_char(g.created_at AT TIME ZONE 'Asia/Jerusalem', 'DD/MM/YYYY') AS date,
              to_char(g.created_at AT TIME ZONE 'Asia/Jerusalem', 'HH24:MI') AS time,
              g.created_at AS at, u.full_name AS by, g.action, g.entity, g.before, g.after
       FROM audit_logs g JOIN users u ON u.id = g.user_id
       WHERE (g.entity = 'accounts' AND g.entity_id = $1 AND g.action = 'UPDATE')
          OR (g.entity IN ('account_currencies', 'account_documents', 'account_notes')
              AND COALESCE(g.after, g.before) ->> 'account_id' = $1)
       ORDER BY g.id`,
      [id],
    ),
    pool.query<{ id: string; name: string }>('SELECT id, full_name AS name FROM users'),
    pool.query<{ id: string; name: string }>('SELECT id, name FROM providers'),
    pool.query<{ currency: string }>('SELECT currency FROM account_currencies WHERE account_id = $1', [id]),
  ]);
  const userName = new Map(users.rows.map((u) => [u.id, u.name]));
  const providerName = new Map(providers.rows.map((p) => [p.id, p.name]));
  const codes = currencies.rows.map((c) => c.currency);

  const changes: AccountChange[] = [];
  for (const row of audits.rows) {
    const push = (what: string, detail: string) => changes.push({ date: row.date, time: row.time, what, detail, by: row.by });
    const before = row.before ?? {};
    const after = row.after ?? {};
    // ما أُضيف مع الحساب نفسه (عملات، وثائق، ملاحظة) جزء من إنشائه وليس تعديلاً
    const withCreation = row.action === 'CREATE' && row.at.getTime() === createdAt;

    if (row.entity === 'accounts') {
      if (before.name !== after.name) push('تعديل «اسم الحساب»', arrow(shown(before.name), shown(after.name)));
      if (before.status !== after.status) {
        push('تعديل «الحالة»', arrow(STATUS_LABEL[String(before.status)] ?? '—', STATUS_LABEL[String(after.status)] ?? '—'));
      }
      if (before.provider_id !== after.provider_id) {
        push('تعديل «الجهة»', arrow(providerName.get(String(before.provider_id)) ?? '—', providerName.get(String(after.provider_id)) ?? '—'));
      }
      if (before.responsible_id !== after.responsible_id) {
        push('تعديل «المسؤول عنه في المكتب»', arrow(userName.get(String(before.responsible_id)) ?? '—', userName.get(String(after.responsible_id)) ?? '—'));
      }
      const was = (before.details ?? {}) as FormValues;
      const now = (after.details ?? {}) as FormValues;
      const labels = new Map([...labelsOf(template, was, codes), ...labelsOf(template, now, codes)]);
      for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
        if (shown(was[key]) !== shown(now[key])) push(`تعديل «${labels.get(key) ?? key}»`, arrow(shown(was[key]), shown(now[key])));
      }
      for (const [column, name] of FEATURES) {
        // الأعمدة أُضيفت في 0032: السجلات الأقدم لا تحملها
        if (typeof before[column] === 'boolean' && before[column] !== after[column]) {
          push(`خصائص الحساب: ${name}`, arrow(before[column] ? 'يدعم' : 'لا يدعم', after[column] ? 'يدعم' : 'لا يدعم'));
        }
      }
    } else if (row.entity === 'account_currencies') {
      if (row.action === 'CREATE' && !withCreation) {
        push('إضافة عملة', `${after.currency} · رصيد افتتاحي ${formatAmount(String(after.initial_balance ?? '0'))}`);
      }
    } else if (row.entity === 'account_documents') {
      const doc = `${shown(after.doc_type ?? before.doc_type)} ${shown(after.holder_name ?? before.holder_name)}`;
      if (row.action === 'CREATE') {
        if (!withCreation) push('إضافة وثيقة', doc);
      } else if (row.action === 'UPDATE') {
        const parts = [
          before.doc_type !== after.doc_type ? `النوع: ${arrow(shown(before.doc_type), shown(after.doc_type))}` : '',
          before.holder_name !== after.holder_name ? `صاحبها: ${arrow(shown(before.holder_name), shown(after.holder_name))}` : '',
          before.expiry_date !== after.expiry_date ? `تاريخ الانتهاء: ${arrow(dateOnly(before.expiry_date), dateOnly(after.expiry_date))}` : '',
          (before.note ?? '') !== (after.note ?? '') ? `الملاحظة: ${arrow(shown(before.note), shown(after.note))}` : '',
        ].filter(Boolean);
        push('تعديل وثيقة', [doc, ...parts].join(' · '));
      }
    } else if (row.entity === 'account_notes') {
      if (row.action === 'DELETE') push('تعديل «الملاحظات»', 'حُذفت الملاحظة');
      else if (!withCreation) push('تعديل «الملاحظات»', 'نص جديد');
    }
  }
  // الأحدث أولاً
  return changes.reverse();
}

export function registerAccountChanges(app: FastifyInstance, pool: Pool): void {
  app.get<{ Params: { id: string } }>('/api/accounts/:id/changes', { preHandler: requireAuth }, async (request, reply) => {
    if (!z.string().uuid().safeParse(request.params.id).success) return fail(reply, 400, 'INVALID_INPUT', 'البيانات المدخلة غير صالحة.');
    const changes = await accountChanges(pool, request.params.id);
    if (!changes) return fail(reply, 404, 'NOT_FOUND', 'الحساب غير موجود.');
    return { changes };
  });
}
