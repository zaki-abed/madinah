import type { ReactNode } from 'react';

/**
 * مبلغ بعملته: «2,945.14 USD» يُعرض الرقم كما هو ورمز العملة بعده أصغر وبلون هادئ (نمط الحضور).
 * النص الذي لا ينتهي برمز عملة (عدد، نسبة، «—») يُعرض كما هو. لا يغيّر المبلغ ولا تنسيقه.
 */
export function Cur({ children }: { children: ReactNode }) {
  if (typeof children !== 'string') return <>{children}</>;
  const match = /^(.*\d)\s+([A-Z][A-Z0-9]{1,4})$/.exec(children);
  if (!match) return <>{children}</>;
  return (
    <>
      {match[1]}
      <span className="amt-cur">{match[2]}</span>
    </>
  );
}
