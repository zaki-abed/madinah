/** خطأ من الخادم برسالة عربية جاهزة للعرض. */
export class ApiError extends Error {
  /** كل رسائل الخطأ إن أعاد الخادم أكثر من واحدة. */
  errors?: string[];
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

let clockOffset = 0;
/** الوقت الآن بساعة الخادم (ملّي ثانية): ساعة الجهاز مصحَّحة بفرقها عن آخر رد من الخادم. */
export const serverNow = () => Date.now() + clockOffset;

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('تعذّر الاتصال بالخادم. تُعاد المحاولة بعد قليل.', 0, 'NETWORK');
  }

  const stamp = Date.parse(response.headers.get('date') ?? '');
  if (!Number.isNaN(stamp)) clockOffset = stamp - Date.now();

  if (response.status === 204) return undefined as T;

  // رد ليس JSON = الطلب لم يصل إلى الخادم (خادم التطوير لا يحوّل /api، أو الخادم متوقف).
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) {
    throw new ApiError('تعذّر الوصول إلى الخادم. يُتحقق من أن الخادم يعمل ثم تُعاد المحاولة.', response.status, 'NETWORK');
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string; errors?: string[] } } | null)?.error;
    const failure = new ApiError(
      error?.message ?? 'حدث خطأ غير متوقع. تُعاد المحاولة لاحقاً.',
      response.status,
      error?.code ?? 'UNKNOWN',
    );
    // بعض المسارات تعيد كل الأخطاء معاً (نموذج الحوالة، النقل الداخلي)
    if (Array.isArray(error?.errors)) failure.errors = error.errors;
    throw failure;
  }
  return data as T;
}
